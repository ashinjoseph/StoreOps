// The keep-awake (card P2-10): one trivial read, so that a free hosted database project sees a query every
// day and is not paused for being idle (Supabase pauses a free project after about a week of too little
// database activity). The nightly copy's scheduled firings call it on the firing that makes no copy
// (backup/nightly.ts, runNightlyFiring); the firing that makes one queries the database anyway.
//
// now() on purpose: Hyperdrive never answers a query with a STABLE or VOLATILE function from its cache, so
// this read reaches the database even if the link's query caching were (wrongly) left on.
//
// It never throws: a database that is down or paused is logged, and the scheduled handler carries on.
import type { Db } from "./client";

export const KEEP_AWAKE_SQL = "select now() as at";

/** True when the database answered. */
export async function keepDatabaseAwake(openDb: () => Promise<Db & { close(): Promise<void> }>, log: (entry: object) => void): Promise<boolean> {
  let conn: (Db & { close(): Promise<void> }) | undefined;
  try {
    conn = await openDb();
    await conn.query(KEEP_AWAKE_SQL);
    return true;
  } catch (err) {
    try {
      log({ event: "keep_awake.failed", errorClass: err instanceof Error ? err.name : typeof err });
    } catch {
      // A failing logger must not stop the scheduled handler.
    }
    return false;
  } finally {
    await conn?.close().catch(() => undefined);
  }
}
