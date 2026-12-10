// One connection for a tool the owner runs (card K4): the Sheet import and the check. The settings are
// tls.ts toolClientConfig's (the migrations' TLS rule, and a CA required for a database not on this computer);
// a failure to connect is said in describeToolConnectFailure's words. Node only; the Worker never imports this file.
import pg from "pg";
import { describeToolConnectFailure, toolClientConfig, type ToolConnectionOptions } from "./tls";

/** The connection could not be made. Its message is in words and never holds the connection string. */
export class ToolConnectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolConnectError";
  }
}

/** Connected, or throws TlsSettingError (a setting refused before anything is sent) or ToolConnectError. */
export async function openToolClient(connectionString: string, opts: ToolConnectionOptions): Promise<pg.Client> {
  const client = new pg.Client(toolClientConfig(connectionString, opts));
  // An idle connection the server drops would otherwise crash the process on an unhandled 'error'.
  client.on("error", () => undefined);
  try {
    await client.connect();
  } catch (e) {
    await client.end().catch(() => undefined);
    throw new ToolConnectError(describeToolConnectFailure(e));
  }
  return client;
}
