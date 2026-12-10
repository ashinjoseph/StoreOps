/// <reference types="node" />
/**
 * Which environment a database is (card K2, ADR-0045): the workflows' environment check and migration, and the
 * owner's deliberate change of the mark. The logic of what is refused is in src/db/environment-owner.ts; tests in
 * ops/test/environment-marker.test.ts.
 *
 * From the repository's root, in the workflows (never with a value on the command line; the connection comes from
 * OPS_DB_OWNER_URL and OPS_DB_CA_CERT in the step's env, whatever GitHub secret fills them):
 *
 *   node --import ./ops/tools/ts-resolve.mjs --experimental-strip-types ops/tools/environment.ts check staging|production
 *       stops (exit 1, one plain sentence naming the secret) when the database is not this workflow's; touches nothing
 *   node --import ./ops/tools/ts-resolve.mjs --experimental-strip-types ops/tools/environment.ts migrate staging|production
 *       the same check again, then the migrations as ops_owner, then marks an UNMARKED database as this
 *       workflow's environment and says so in the run's summary in one line; a marked database is never re-marked
 *
 * By the owner, on purpose (reads OPS_DB_OWNER_URL and OPS_DB_CA_CERT from ops/.env or the environment):
 *
 *   npm --prefix ops run environment:set -- --from <staging|production|local|unmarked> --to <staging|production|local>
 *       refuses unless --from is what the database says now and --to is different; writes the mark and one audit
 *       row (environment.changed) in one transaction. The audit row means the Sheet import (which needs an empty
 *       audit log) refuses afterwards: change the mark AFTER the import, never before it.
 *
 * Exit code: 0 done, 1 refused or failed (in words), 2 usage. Never prints the connection string or a password.
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { fromClient } from "../src/db/client";
import { commitOf, holdsFictionalStore, markIfUnmarked, ownerReadMark, workflowRefusal } from "../src/db/environment-owner";
import { migrate } from "../src/db/migrate";
import { describeConnectFailure, migrationClientConfig, TlsSettingError } from "../src/db/tls";
import { isEnvironment, type DbMark, type Environment } from "../src/environment";
import * as audit from "../src/lib/audit";

type Env = Readonly<Record<string, string | undefined>>;
type Target = "staging" | "production";

/** The GitHub secret each workflow fills OPS_DB_OWNER_URL from: the name its refusals give. */
export const OWNER_SECRET: Readonly<Record<Target, string>> = { staging: "OPS_DB_OWNER_URL", production: "OPS_PROD_DB_OWNER_URL" };
export const SET_ACTOR = "tool:environment-set";
export const CHANGED_ACTION = "environment.changed";

export interface ToolDeps {
  env: Env;
  print: (line: string) => void;
  now?: () => Date;
  /** The migrations folder (tests use a copy). */
  migrationsDir?: string;
}

const error = (t: string): string => `::error::${t}`;
const present = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== "";

function summary(env: Env, line: string): void {
  const f = env["GITHUB_STEP_SUMMARY"];
  if (present(f)) appendFileSync(f, `\n${line}\n`);
}

async function open(env: Env, secret: string): Promise<pg.Client | string> {
  const url = env["OPS_DB_OWNER_URL"];
  if (!present(url)) return `the GitHub secret ${secret} is missing or empty (docs/guides/hosted-deploy.md).`;
  let client: pg.Client;
  try {
    client = new pg.Client(migrationClientConfig(url.trim(), { caCert: present(env["OPS_DB_CA_CERT"]) ? env["OPS_DB_CA_CERT"] : undefined }));
    client.on("error", () => undefined);
    await client.connect();
  } catch (e) {
    return `could not connect to the database ${secret} points at: ${e instanceof TlsSettingError ? e.message : describeConnectFailure(e)}.`;
  }
  return client;
}

/** The check both workflow commands make first. Null when the workflow may go on, else the refusal printed. */
async function check(client: pg.Client, target: Target): Promise<{ mark: DbMark; refusal: string | null }> {
  const mark = await ownerReadMark(client);
  const fictional = target === "production" ? await holdsFictionalStore(client) : false;
  return { mark, refusal: workflowRefusal(target, mark, fictional, OWNER_SECRET[target]) };
}

export async function runCheck(target: Target, deps: ToolDeps): Promise<number> {
  const client = await open(deps.env, OWNER_SECRET[target]);
  if (typeof client === "string") {
    deps.print(error(client));
    return 1;
  }
  try {
    const { mark, refusal } = await check(client, target);
    if (refusal !== null) {
      deps.print(error(refusal));
      summary(deps.env, `Environment check: STOPPED. ${refusal}`);
      return 1;
    }
    deps.print(mark === "unmarked" ? `environment: the database is not marked yet; the migrate step marks it ${target}.` : `environment: the database says ${mark}, as this workflow expects.`);
    return 0;
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function runMigrate(target: Target, deps: ToolDeps): Promise<number> {
  const secret = OWNER_SECRET[target];
  const first = await open(deps.env, secret);
  if (typeof first === "string") {
    deps.print(error(first));
    return 1;
  }
  try {
    const { refusal } = await check(first, target);
    if (refusal !== null) {
      deps.print(error(refusal));
      summary(deps.env, `Environment check: STOPPED. ${refusal}`);
      return 1;
    }
  } finally {
    await first.end().catch(() => undefined);
  }
  try {
    const { applied } = await migrate((deps.env["OPS_DB_OWNER_URL"] as string).trim(), {
      log: (l) => deps.print(l),
      caCert: present(deps.env["OPS_DB_CA_CERT"]) ? deps.env["OPS_DB_CA_CERT"] : undefined,
      ...(deps.migrationsDir !== undefined ? { dir: deps.migrationsDir } : {}),
    });
    deps.print(applied.length === 0 ? "nothing to apply: database is up to date" : `applied ${applied.length} migration(s)`);
  } catch (e) {
    deps.print(error(e instanceof Error && /^Migration /.test(e.message) ? e.message : describeConnectFailure(e)));
    return 1;
  }
  const client = await open(deps.env, secret);
  if (typeof client === "string") {
    deps.print(error(client));
    return 1;
  }
  try {
    const { before, after } = await markIfUnmarked(client, target, commitOf(deps.env["GITHUB_SHA"]), "workflow", (deps.now ?? (() => new Date()))());
    if (after !== target) {
      const line = `The database now says it is ${after}, not ${target}: it was marked by something else while this ran. Nothing was deployed; see docs/guides/hosted-deploy.md.`;
      deps.print(error(line));
      summary(deps.env, `Environment: STOPPED. ${line}`);
      return 1;
    }
    const line = before === "unmarked" ? `Environment: this database was not marked; it is now marked ${target} (commit ${commitOf(deps.env["GITHUB_SHA"]).slice(0, 7)}).` : `Environment: the database says ${target}.`;
    deps.print(line);
    summary(deps.env, line);
    return 0;
  } finally {
    await client.end().catch(() => undefined);
  }
}

// ---- the owner's change ------------------------------------------------------------------------------------

export function parseSet(args: readonly string[]): { from: DbMark; to: Environment } | string {
  const value = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const from = value("--from");
  const to = value("--to");
  if (from === undefined || to === undefined) return "say both what the database is now and what it is to be: --from <staging|production|local|unmarked> --to <staging|production|local>";
  if (from !== "unmarked" && !isEnvironment(from)) return `--from must be staging, production, local or unmarked, not "${from}"`;
  if (!isEnvironment(to)) return `--to must be staging, production or local, not "${to}"`;
  if (from === to) return "--from and --to are the same: nothing to change";
  return { from, to };
}

export async function runSet(args: readonly string[], deps: ToolDeps): Promise<number> {
  const parsed = parseSet(args);
  if (typeof parsed === "string") {
    deps.print(`environment:set refused: ${parsed}. Nothing was changed.`);
    return 2;
  }
  const client = await open(deps.env, "OPS_DB_OWNER_URL");
  if (typeof client === "string") {
    deps.print(`environment:set refused: ${client.replace("the GitHub secret OPS_DB_OWNER_URL", "OPS_DB_OWNER_URL (ops/.env)")} Nothing was changed.`);
    return 1;
  }
  const now = (deps.now ?? (() => new Date()))();
  try {
    await client.query("begin");
    await client.query("lock table ops.environment in exclusive mode");
    const current = await ownerReadMark(client);
    if (current !== parsed.from) {
      await client.query("rollback");
      deps.print(`environment:set refused: the database says ${current}, not ${parsed.from}. Nothing was changed.`);
      return 1;
    }
    await client.query(
      `insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (true, $1, $2, 'unknown', 'owner')
       on conflict (only_row) do update set environment = excluded.environment, marked_at = excluded.marked_at, marked_commit = excluded.marked_commit, marked_by = excluded.marked_by`,
      [parsed.to, now.toISOString()],
    );
    await audit.write(
      fromClient(client),
      { actorId: SET_ACTOR, action: CHANGED_ACTION, targetType: "database", targetId: "ops", before: { environment: parsed.from }, after: { environment: parsed.to }, details: "changed by the owner with npm --prefix ops run environment:set" },
      { now },
    );
    await client.query("commit");
    deps.print(`environment:set: the database said ${parsed.from}; it now says ${parsed.to} (audited as ${CHANGED_ACTION}).`);
    return 0;
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    deps.print(`environment:set failed: ${e instanceof Error ? e.message : "unknown error"}. Nothing was changed.`);
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function main(argv: readonly string[], deps: ToolDeps): Promise<number> {
  const [cmd, target] = argv;
  if ((cmd === "check" || cmd === "migrate") && (target === "staging" || target === "production")) {
    return cmd === "check" ? runCheck(target, deps) : runMigrate(target, deps);
  }
  if (cmd === "set") return runSet(argv.slice(1), deps);
  deps.print("usage: environment.ts check|migrate staging|production  |  environment.ts set --from <now> --to <new>");
  return 2;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, print: (l) => console.log(l) });
}
