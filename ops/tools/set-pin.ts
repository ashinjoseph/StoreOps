// npm --prefix ops run pin:set -- <staff_id> <pin> [--environment <staging|production|local>]
//
// Sets a person's PIN. Reads OPS_DB_APP_URL and PIN_PEPPER from the environment (the script loads ops/.dev.vars).
// Prints "PIN set for <staff_id>" and nothing else: never the PIN.
//
// Card K4: the same rule as the Sheet import. A database on this computer (127.0.0.1, localhost) is connected to
// exactly as before. Any other is reached only over TLS with its certificate checked against the CA in
// OPS_DB_CA_CERT_FILE (or OPS_DB_CA_CERT) (src/db/tls.ts toolClientConfig); without one it is refused before
// anything is sent. Once connected it prints "this database says it is: <mark>"; a database that says staging or
// production is written only with --environment naming it, and an unmarked one that is not on this computer is
// refused.
import { pathToFileURL } from "node:url";
import { setPin } from "../src/auth/pin.ts";
import { connect } from "../src/db/client.ts";
import { environmentFlag, markLine, toolWriteRefusal } from "../src/db/environment-owner.ts";
import { describeToolConnectFailure, isLocalAddress, readCaCert, TlsSettingError, toolClientConfig } from "../src/db/tls.ts";
import { withTransaction } from "../src/db/tx.ts";
import { isEnvironment, readMark, type Environment } from "../src/environment.ts";

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

export interface Deps {
  /** Is this host this computer? Tests replace it to reach a TLS server by a name that is not local. */
  isLocal?: (host: string) => boolean;
}

const USAGE = "usage: npm run pin:set -- <staff_id> <pin> [--environment <staging|production|local>]";

/** Returns the process exit code. */
export async function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>>, io: Io, deps: Deps = {}): Promise<number> {
  const args = [...argv];
  let flag: Environment | null = null;
  const at = args.findIndex((a) => a === "--environment" || a.startsWith("--environment="));
  if (at >= 0) {
    const a = args[at] as string;
    const v = environmentFlag(a === "--environment" ? args[at + 1] : a.slice("--environment=".length));
    if (!isEnvironment(v)) {
      io.err(v);
      io.err(USAGE);
      return 2;
    }
    flag = v;
    args.splice(at, a === "--environment" ? 2 : 1);
  }
  const [staffId, pin] = args;
  if (staffId === undefined || pin === undefined || args.length !== 2) {
    io.err(USAGE);
    return 2;
  }
  const url = env["OPS_DB_APP_URL"];
  const pepper = env["PIN_PEPPER"];
  if (!url || !pepper) {
    io.err("OPS_DB_APP_URL and PIN_PEPPER must be set (copy .dev.vars.example to .dev.vars).");
    return 2;
  }
  let config: ReturnType<typeof toolClientConfig>;
  try {
    config = toolClientConfig(url, { caCert: readCaCert(env), ...(deps.isLocal !== undefined ? { isLocal: deps.isLocal } : {}) });
  } catch (err) {
    io.err(`refusing: ${err instanceof TlsSettingError ? err.message : "OPS_DB_APP_URL cannot be used"}. Nothing was written.`);
    return 1;
  }
  let db: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    try {
      db = await connect(config);
    } catch (err) {
      io.err(`${describeToolConnectFailure(err)}. Nothing was written.`);
      return 1;
    }
    const mark = await readMark(db);
    io.out(markLine(mark));
    const refusal = toolWriteRefusal(mark, isLocalAddress(url, deps.isLocal), flag);
    if (refusal !== null) {
      io.err(`refusing: ${refusal}.`);
      return 1;
    }
    // One transaction, so the staff change log names this tool (card R9).
    await withTransaction(db, (tx) => setPin(tx, staffId, pin, pepper, { tool: "tool:pin:set" }));
  } catch (err) {
    io.err(`could not set the PIN: ${err instanceof Error ? err.message : "unknown error"}`);
    return 1;
  } finally {
    await db?.close().catch(() => undefined);
  }
  io.out(`PIN set for ${staffId}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    out: (l) => console.log(l),
    err: (l) => console.error(l),
  });
}
