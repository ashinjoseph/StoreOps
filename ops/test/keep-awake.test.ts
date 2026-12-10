// The keep-awake (card P2-10). A free Supabase project is paused after about a week with too few queries.
// The Worker's scheduled handler fires four times every day (card K3: one expression, 07:00, 08:00, 13:00 and
// 14:00 UTC); the firing that is 03:00 in Toronto makes the copy, the Monday 09:00 one the commission run, and
// every other one the keep-awake read. So every firing makes at least one query to the database, whatever the
// state: the wrong Toronto hour (no copy), no bucket bound, a bucket that fails, or a good copy. A GitHub schedule
// could not do this: a workflow's schedule only runs from the default branch.
//
// "A query" here is counted on the connection the firing opened, and only when the database answered it.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runNightlyFiring } from "../src/backup/nightly";
import { memoryBackupBucket, type BackupBucketLike } from "../src/backup/storage";
import { connect, type Db } from "../src/db/client";
import { KEEP_AWAKE_SQL, keepDatabaseAwake } from "../src/db/keep-awake";
import worker from "../src/index";
import { SCHEDULE } from "../src/schedule";
import { nightlyDeps, owner } from "./helpers/backup";
import { createTestDb, type TestDb } from "./helpers/db";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db?.drop();
});

/** openDb on the test database, counting every statement the database answered. */
function counting(): { openDb: () => Promise<Db & { close(): Promise<void> }>; answered: () => number } {
  let answered = 0;
  const openDb = async () => {
    const conn = await connect(db.appUrl);
    const wrap =
      <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
      async (...a: A): Promise<R> => {
        const r = await f(...a);
        answered++;
        return r;
      };
    return { query: wrap(conn.query), one: wrap(conn.one), maybeOne: wrap(conn.maybeOne), close: conn.close };
  };
  return { openDb, answered: () => answered };
}

const broken: BackupBucketLike = { list: async () => Promise.reject(new Error("down")), put: async () => Promise.reject(new Error("down")) };
const STATES: Array<[string, () => BackupBucketLike | null]> = [
  ["a good bucket", () => memoryBackupBucket()],
  ["no bucket bound", () => null],
  ["a bucket that fails", () => broken],
];

describe("every daily firing makes at least one query to the database", () => {
  for (const [state, bucket] of STATES) {
    for (const day of ["2026-07-15", "2026-12-15"]) {
      it(`${state}, ${day}: every hour of the day`, async () => {
        for (let hour = 0; hour < 24; hour++) {
          const c = counting();
          const at = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
          await runNightlyFiring({ ...nightlyDeps(db, bucket()), openDb: c.openDb, now: () => at });
          expect(c.answered(), at.toISOString()).toBeGreaterThan(0);
        }
        await owner(db, "delete from ops.audit_log where action like 'backup.%'");
      });
    }
  }

  it("the keep-awake read is one that Hyperdrive never answers from its cache (a STABLE function), and it never throws", async () => {
    expect(KEEP_AWAKE_SQL).toMatch(/\bnow\(\)/i);
    const logs: object[] = [];
    await expect(keepDatabaseAwake(async () => Promise.reject(new Error("paused")), (e) => void logs.push(e))).resolves.toBe(false);
    await expect(
      keepDatabaseAwake(async () => ({ query: async () => Promise.reject(new Error("x")), one: async () => Promise.reject(new Error("x")), maybeOne: async () => Promise.reject(new Error("x")), close: async () => undefined }), (e) => void logs.push(e)),
    ).resolves.toBe(false);
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs)).toContain("keep_awake.failed");
    const c = counting();
    await expect(keepDatabaseAwake(c.openDb, () => undefined)).resolves.toBe(true);
    expect(c.answered()).toBe(1);
  });

  it("the Worker's scheduled handler goes through it: a firing at the wrong hour still reaches for the database", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const closed = new URL(db.appUrl);
      closed.port = "1"; // nothing listens: the attempt is seen as a logged failure
      await worker.scheduled({ scheduledTime: new Date("2026-07-15T08:00:00Z").getTime(), cron: SCHEDULE }, { OPS_DB_APP_URL: closed.toString(), OPS_ENVIRONMENT: "production" } as never);
      // Card K2: the firing's first reach for the database is now the environment guard's one read; it failed, so
      // nothing else ran, and it says so in one line.
      expect(JSON.stringify(spy.mock.calls)).toContain("scheduled.skipped_wrong_environment");
      expect(JSON.stringify(spy.mock.calls)).toContain("the database could not be asked which environment it is");
      spy.mockClear();
      // And with the database there (and saying the Worker's environment), nothing fails: the keep-awake read runs.
      await owner(db, "insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (true, 'production', now(), 'unknown', 'owner') on conflict do nothing");
      await worker.scheduled({ scheduledTime: new Date("2026-07-15T08:00:00Z").getTime(), cron: SCHEDULE }, { OPS_DB_APP_URL: db.appUrl, OPS_ENVIRONMENT: "production" } as never);
      expect(JSON.stringify(spy.mock.calls)).not.toContain("keep_awake.failed");
      expect(JSON.stringify(spy.mock.calls)).not.toContain("skipped_wrong_environment");
    } finally {
      spy.mockRestore();
    }
  });
});
