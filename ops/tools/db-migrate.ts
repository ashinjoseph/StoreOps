// npm --prefix ops run db:migrate  (reads OPS_DB_OWNER_URL, applies ops/migrations/*.sql)
// OPS_DB_CA_CERT (optional): the database's CA certificate as PEM text. The hosted deploy sets it (card P2-10)
// and the connection then verifies the server's certificate; see src/db/tls.ts.
import { migrate } from "../src/db/migrate.ts";
import { describeConnectFailure } from "../src/db/tls.ts";

const url = process.env["OPS_DB_OWNER_URL"];
if (!url) {
  console.error("OPS_DB_OWNER_URL is not set (see ops/.env.example).");
  process.exit(1);
}

try {
  const { applied } = await migrate(url, { log: (line) => console.log(line), caCert: process.env["OPS_DB_CA_CERT"] });
  console.log(applied.length === 0 ? "nothing to apply: database is up to date" : `applied ${applied.length} migration(s)`);
} catch (err) {
  console.error(describeConnectFailure(err));
  process.exit(1);
}
