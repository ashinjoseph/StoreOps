// The repo's fictional fixture, from the old server to the new database.
//
//   const loaded = await loadFixture(db);   // db from createTestDb()
//   loaded.api      the old server's functions (Util, rpc*, every module)
//   loaded.tabs     every tab's header and rows exactly as the Sheet holds them
//   loaded.counts   per table: read, inserted, skipped, rejected, left out
//
// The parity harness calls this: the same rows are in the old runtime's
// in-memory spreadsheet and in Postgres, so old and new answers can be compared.
import pg from "pg";
import { loadTabs, readContract, type LoadResult } from "../../src/import/load";
import { bootFixture, type BootedFixture } from "../../src/staging/fictional-store";
import type { TestDb } from "./db";

// The booting moved to src/staging/fictional-store.ts (card P2-10b: the staging seed loads the same store).
export { bootFixture, type BootedFixture };
export type FixtureLoad = BootedFixture & LoadResult;

/** Translate the fixture's tabs and load them into `db` (as ops_app, in one transaction). */
export async function loadFixture(db: TestDb, from: BootedFixture = bootFixture()): Promise<FixtureLoad> {
  const client = new pg.Client({ connectionString: db.appUrl });
  await client.connect();
  try {
    const result = await loadTabs(client, from.tabs, { contract: readContract() });
    return { ...from, ...result };
  } finally {
    await client.end();
  }
}
