/// <reference types="node" />
/**
 * Restore a nightly copy into an empty database (card P4-06a; docs/guides/restore-a-nightly-copy.md).
 *
 *   npm --prefix ops run restore:nightly -- <folder> [--dry-run] [--environment <staging|production|local>]
 *
 * <folder> is one copy's folder, downloaded whole from the BACKUPS bucket onto this computer (the tool never
 * contacts the bucket). It reads, from the environment only (never from arguments, never printed), the database
 * to load, which must be EMPTY and freshly migrated:
 *
 *   OPS_DB_OWNER_URL       postgres://ops_owner:...@127.0.0.1:port/db   (preferred), or
 *   OPS_DB_SUPERUSER_URL   a superuser's URL for the same database
 *   OPS_DB_CA_CERT_FILE (or OPS_DB_CA_CERT)   the database's CA certificate: for a database not on this computer
 *
 * The owner (or a superuser), not ops_app: a restore must set the identity counters so new rows continue
 * after the restored ones, and turn the staff change log's trigger off while it loads; the app role may do neither.
 *
 * On this computer (the rehearsal) it runs exactly as before. Card K5: a database that is not on this computer (a
 * real recovery into a new hosted database) is loaded under the Sheet import's rules, with the same helpers: TLS
 * with its certificate checked against the CA given (none given: refused before anything is sent), the line
 * "this database says it is: <mark>" before anything is written, --environment required and equal to the mark,
 * an unmarked one refused; and its last lines say that PIN_PEPPER cannot be checked here.
 *
 * Before it writes anything it refuses (exit 1, nothing written) when the folder has no manifest.json, a file
 * is missing, extra, or differs by one byte (length and SHA-256 are checked), the database is not migrated up to
 * the copy's newest migration, holds any row, or is not the one the command names. It then loads every table in
 * one transaction, sets the identity counters, reads every table back out and compares row counts, money
 * sums per month and the SHA-256 of every part with the manifest, and keeps the result only if every table
 * matches. --dry-run does all of it and rolls back.
 *
 * It ends with ONE line: "every table matches ..." or "NOT RESTORED: ...". Nothing it prints is a row's value.
 *
 * Exit code: 0 done (a dry run: would have kept it), 1 refused, failed or a table differs, 2 wrong usage or environment.
 */
import { pathToFileURL } from "node:url";
import { restoreNightly, RestoreRefused } from "../src/backup/restore.ts";
import { environmentFlag } from "../src/db/environment-owner.ts";
import { readCaCert, TlsSettingError } from "../src/db/tls.ts";
import { isEnvironment, type Environment } from "../src/environment.ts";

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

export interface Deps {
  /** Is this host this computer? Tests replace it to reach a TLS server by a name that is not local. */
  isLocal?: (host: string) => boolean;
}

/**
 * The flag that once allowed a database that is not on this computer, with no checked TLS and no check of which
 * database it was. Card K4 refused it; card K5 keeps it refused, and its sentence says what to give instead.
 */
export const REMOTE_FLAG = "--yes-load-into-a-database-that-is-not-on-this-computer";

interface Args {
  dir: string;
  dryRun: boolean;
  allowRemote: boolean;
  environment: Environment | null;
}

const USAGE =
  "usage: npm --prefix ops run restore:nightly -- <folder> [--dry-run] [--environment <staging|production|local>]\n" +
  "environment: OPS_DB_OWNER_URL (or OPS_DB_SUPERUSER_URL): an EMPTY, freshly migrated database; OPS_DB_CA_CERT_FILE or OPS_DB_CA_CERT (a database not on this computer)";

/** The arguments, or the line that says what is wrong. */
export function parseArgs(argv: readonly string[]): Args | string {
  const args: Args = { dir: "", dryRun: false, allowRemote: false, environment: null };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--dry-run") args.dryRun = true;
    else if (a === REMOTE_FLAG) args.allowRemote = true;
    else if (a === "--environment" || a.startsWith("--environment=")) {
      const v = environmentFlag(a === "--environment" ? argv[++i] : a.slice("--environment=".length));
      if (!isEnvironment(v)) return v;
      args.environment = v;
    } else if (a.startsWith("-")) return `unknown option ${a.slice(0, 40)}`;
    else positional.push(a);
  }
  if (positional.length !== 1) return "give exactly one folder: the copy's folder, downloaded whole";
  args.dir = positional[0] as string;
  return args;
}

/** A line about a failure that never quotes a value: a database error is its code and names, not its message. */
export function describeFailure(e: unknown): string {
  if (e instanceof RestoreRefused) return e.saysNothingWritten ? e.message : `${e.message} Nothing was written.`;
  const o = (typeof e === "object" && e !== null ? e : {}) as Record<string, unknown>;
  if (typeof o["code"] === "string" || typeof o["kind"] === "string") {
    const bits = [
      typeof o["table"] === "string" && o["table"] !== "" ? `table ${o["table"]}` : "",
      typeof o["constraint"] === "string" && o["constraint"] !== "" ? `constraint ${o["constraint"]}` : "",
      typeof o["column"] === "string" && o["column"] !== "" ? `column ${o["column"]}` : "",
    ].filter((s) => s !== "");
    return `the database refused a statement (${String(o["code"] ?? o["kind"])}${bits.length > 0 ? `, ${bits.join(", ")}` : ""}). Nothing was kept.`;
  }
  return e instanceof Error ? `${e.message} Nothing was kept.` : "failed. Nothing was kept.";
}

/** Returns the process exit code. */
export async function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>>, io: Io, deps: Deps = {}): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    io.err(`restore-nightly: ${args}`);
    io.err(USAGE);
    return 2;
  }
  if (args.allowRemote) {
    io.err(
      `restore-nightly: ${REMOTE_FLAG} is no longer accepted, and nothing was written. For a database on another computer give instead OPS_DB_CA_CERT_FILE (the database's CA certificate file) and --environment with what the database says it is: see "If the hosted database is lost: a real recovery" in docs/guides/restore-a-nightly-copy.md.`,
    );
    return 1;
  }
  const url = env["OPS_DB_OWNER_URL"] || env["OPS_DB_SUPERUSER_URL"];
  if (!url) {
    io.err("restore-nightly: OPS_DB_OWNER_URL (or OPS_DB_SUPERUSER_URL) is not set: the empty, freshly migrated database to load.");
    io.err(USAGE);
    return 2;
  }
  try {
    let caCert: string | undefined;
    try {
      caCert = readCaCert(env);
    } catch (e) {
      throw e instanceof TlsSettingError ? new RestoreRefused(`${e.message}.`) : e;
    }
    const report = await restoreNightly({
      dir: args.dir,
      databaseUrl: url,
      dryRun: args.dryRun,
      out: (l) => io.out(l),
      caCert,
      environment: args.environment,
      ...(deps.isLocal !== undefined ? { isLocal: deps.isLocal } : {}),
    });
    return report.outcome === "not-restored" ? 1 : 0;
  } catch (e) {
    io.err(`restore-nightly: ${describeFailure(e)}`);
    return 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    out: (l) => console.log(l),
    err: (l) => console.error(l),
  });
}
