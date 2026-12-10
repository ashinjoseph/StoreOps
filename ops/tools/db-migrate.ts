// npm --prefix ops run db:migrate  (reads OPS_DB_OWNER_URL, applies ops/migrations/*.sql)
// OPS_DB_CA_CERT (optional): the database's CA certificate as PEM text. The hosted deploy sets it (card P2-10)
// and the connection then verifies the server's certificate; see src/db/tls.ts. Or OPS_DB_CA_CERT_FILE: a path to
// the certificate file (card K4: Windows Command Prompt cannot hold the text in `set`); both set must agree.
//
// The local migrate command (card K2, ADR-0045). A database ON THIS COMPUTER (127.0.0.1, localhost, ::1) that is
// not marked yet is marked `local` after the migrations, and a line says so; it never marks anything else, and
// never a database elsewhere (that one stays as it is: the workflows mark the hosted ones). The hosted workflows
// do not use this command: they use tools/environment.ts migrate.
import pg from "pg";
import { commitOf, markIfUnmarked } from "../src/db/environment-owner.ts";
import { migrate } from "../src/db/migrate.ts";
import { describeConnectFailure, isLocalHost, migrationClientConfig, readCaCert } from "../src/db/tls.ts";

const url = process.env["OPS_DB_OWNER_URL"];
if (!url) {
  console.error("OPS_DB_OWNER_URL is not set (see ops/.env.example).");
  process.exit(1);
}

/** True for a postgres:// address on this computer. */
export function isLocalDatabase(connectionString: string): boolean {
  try {
    return isLocalHost(new URL(connectionString).hostname);
  } catch {
    return false;
  }
}

try {
  const caCert = readCaCert(process.env);
  const { applied } = await migrate(url, { log: (line) => console.log(line), caCert });
  console.log(applied.length === 0 ? "nothing to apply: database is up to date" : `applied ${applied.length} migration(s)`);
  if (isLocalDatabase(url)) {
    const client = new pg.Client(migrationClientConfig(url, { caCert }));
    await client.connect();
    try {
      const { before, after } = await markIfUnmarked(client, "local", commitOf(undefined), "local-migrate", new Date());
      console.log(before === "unmarked" ? `environment: this database on this computer is now marked ${after}` : `environment: the database says ${after}`);
    } finally {
      await client.end();
    }
  } else {
    console.log("environment: not a database on this computer, so its mark is left as it is (the workflows mark the hosted ones)");
  }
} catch (err) {
  console.error(describeConnectFailure(err));
  process.exit(1);
}
