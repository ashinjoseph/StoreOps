// One schedule per Worker (card K3): the Worker has ONE cron expression, firing at the four UTC hours that can be
// 03:00 or 09:00 in Toronto, every day; the handler decides what a firing is from its scheduled time alone, on the
// Toronto wall clock (src/schedule.ts jobAt), never from the cron string Cloudflare hands it.
//
// Why: the Workers Free plan allows 5 cron triggers per ACCOUNT, and four per Worker would not leave room for the
// production Worker next to staging; and a string compared "character-for-character" with the host's is one more
// thing only the host can prove (on Dec 10 the weekday written `1` turned out to mean Sunday there).
//
// What is pinned here: the decision, walked over every firing of every day of 2026 and 2027; that the handler
// never branches on `controller.cron` (it reads it once, for the guard's log line); what each kind of firing
// sends to the database (the environment guard's one statement, then the job's own, nothing more); that a
// failed copy never throws and a failed run always does; and one invented week through the real handler.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_HOUR, MANIFEST_NAME, runBackup } from "../src/backup/nightly";
import { memoryBackupBucket, type BackupBucketLike } from "../src/backup/storage";
import { RUN_DAY, RUN_HOUR, runWeeklyCommissions } from "../src/cron";
import { connect } from "../src/db/client";
import { KEEP_AWAKE_SQL } from "../src/db/keep-awake";
import { READ_MARK_SQL } from "../src/environment";
import worker from "../src/index";
import { wallClock } from "../src/lib/dates";
import { isCommissionRunTime, isNightlyCopyTime, jobAt, SCHEDULE, SCHEDULE_UTC_HOURS, type ScheduledJob } from "../src/schedule";
import { nightlyDeps, owner } from "./helpers/backup";
import { createTestDb, type TestDb } from "./helpers/db";

// Every connection the Worker opens goes through db/client's connect: wrapped here (vi.mock is hoisted above the
// imports, so the Worker and every job see the wrapped one) so a test can count what a firing sends, and make one
// statement fail.
const wire = vi.hoisted(() => ({ statements: [] as string[], opened: 0, failOn: null as RegExp | null }));
vi.mock("../src/db/client", async (orig) => {
  const real = await orig<typeof import("../src/db/client")>();
  return {
    ...real,
    connect: async (url: string) => {
      const c = await real.connect(url);
      wire.opened++;
      const send = <R>(t: string, go: () => Promise<R>): Promise<R> => {
        wire.statements.push(t.trim());
        return wire.failOn?.test(t) ? Promise.reject(new Error("the statement failed (test)")) : go();
      };
      return {
        query: (t: string, p?: unknown[]) => send(t, () => c.query(t, p as never)),
        one: (t: string, p?: unknown[]) => send(t, () => c.one(t, p as never)),
        maybeOne: (t: string, p?: unknown[]) => send(t, () => c.maybeOne(t, p as never)),
        close: c.close,
      };
    },
  };
});

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  await owner(db, "insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (true, 'production', now(), 'unknown', 'owner')");
  await owner(db, "insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S_ASH', 'Ashin Quill', true, 'employee', 'cstore,vape')");
  await owner(
    db,
    `insert into ops.commission_rules (rule_id, name, applies_to, staff_id, company, threshold, percentage, active, effective_from, rule_type, fixed_amount)
     values ('CR_001', 'Fee', 'specific_staff', 'S_ASH', 'cstore', 0, 0, true, '2026-01-01', 'fixed', 120)`,
  );
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(async () => {
  wire.statements = [];
  wire.opened = 0;
  wire.failOn = null;
  for (const t of ["audit_log", "bonuses", "commission_runs", "config"]) await owner(db, `delete from ops.${t}`);
});

const HOUR = 3_600_000;
const DAY = 86_400_000;
type Controller = { scheduledTime: number; cron?: string };
const envWith = (bucket: BackupBucketLike | undefined, over: Record<string, unknown> = {}) => ({ OPS_DB_APP_URL: db.appUrl, OPS_ENVIRONMENT: "production", ...(bucket ? { BACKUPS: bucket } : {}), ...over });
/** One firing through the real handler, with the console quiet; what it sent, and what it logged. */
async function fire(c: Controller, env: Record<string, unknown>): Promise<{ statements: string[]; opened: number; logs: string[] }> {
  wire.statements = [];
  wire.opened = 0;
  const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    await worker.scheduled(c, env as never);
    return { statements: [...wire.statements], opened: wire.opened, logs: spy.mock.calls.map((x) => JSON.stringify(x[0])) };
  } finally {
    spy.mockRestore();
  }
}
const audits = async (like: string) => (await owner<{ action: string }>(db, "select action from ops.audit_log where action like $1 order by seq", [like])).map((r) => r.action);

describe("the decision: one function, from the scheduled time on the Toronto clock", () => {
  it("every firing of every day of 2026 and 2027: one copy a night at 03:00, one run a Monday at 09:00, never two jobs in one firing, never a job at a wrong local hour", () => {
    const perYear: Record<number, { copies: number; runs: number; keepAwake: number; mondays: number; days: number }> = {};
    for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2028, 0, 1); day += DAY) {
      const d = new Date(day);
      const year = d.getUTCFullYear();
      const y = (perYear[year] ??= { copies: 0, runs: 0, keepAwake: 0, mondays: 0, days: 0 });
      y.days++;
      // The four UTC firings of this UTC day all fall on the same Toronto date (Toronto is 4 or 5 hours behind).
      const isMonday = d.getUTCDay() === 1;
      if (isMonday) y.mondays++;
      const jobs: ScheduledJob[] = [];
      for (const h of SCHEDULE_UTC_HOURS) {
        const at = new Date(day + h * HOUR);
        const w = wallClock(at);
        const label = at.toISOString();
        expect([w.year, w.month, w.day], label).toEqual([year, d.getUTCMonth() + 1, d.getUTCDate()]);
        expect(isNightlyCopyTime(at) && isCommissionRunTime(at), `${label}: both jobs due`).toBe(false);
        const job = jobAt(at);
        jobs.push(job);
        if (job === "nightly_copy") expect(w.hour, label).toBe(BACKUP_HOUR);
        if (job === "commission_run") expect([w.dow, w.hour], label).toEqual([RUN_DAY, RUN_HOUR]);
        if (job === "keep_awake") expect(w.hour !== BACKUP_HOUR && !(w.dow === RUN_DAY && w.hour === RUN_HOUR), label).toBe(true);
      }
      const label = d.toISOString().slice(0, 10);
      expect(jobs.filter((j) => j === "nightly_copy"), label).toHaveLength(1);
      expect(jobs.filter((j) => j === "commission_run"), label).toHaveLength(isMonday ? 1 : 0);
      y.copies += jobs.filter((j) => j === "nightly_copy").length;
      y.runs += jobs.filter((j) => j === "commission_run").length;
      y.keepAwake += jobs.filter((j) => j === "keep_awake").length;
    }
    expect(perYear).toEqual({
      2026: { days: 365, copies: 365, mondays: 52, runs: 52, keepAwake: 365 * 4 - 365 - 52 },
      2027: { days: 365, copies: 365, mondays: 52, runs: 52, keepAwake: 365 * 4 - 365 - 52 },
    });
  });

  it("the clock-change days: 03:00 is 07:00Z in summer time and 08:00Z in winter time; Monday 09:00 is 13:00Z or 14:00Z", () => {
    const at = (iso: string) => jobAt(new Date(iso));
    // Sunday 8 March 2026, summer time begins at 02:00 (02:00 to 03:00 does not exist): 07:00Z is 03:00 EDT.
    expect([at("2026-03-08T07:00:00Z"), at("2026-03-08T08:00:00Z")]).toEqual(["nightly_copy", "keep_awake"]);
    // Saturday 7 March, the night before: still winter time.
    expect([at("2026-03-07T07:00:00Z"), at("2026-03-07T08:00:00Z")]).toEqual(["keep_awake", "nightly_copy"]);
    // Sunday 1 November 2026, summer time ends at 02:00 (01:00 to 02:00 happens twice): 08:00Z is 03:00 EST.
    expect([at("2026-11-01T07:00:00Z"), at("2026-11-01T08:00:00Z")]).toEqual(["keep_awake", "nightly_copy"]);
    expect([at("2026-10-31T07:00:00Z"), at("2026-10-31T08:00:00Z")]).toEqual(["nightly_copy", "keep_awake"]);
    // The Mondays after: 9 March runs at 13:00Z, 2 November at 14:00Z.
    expect([at("2026-03-09T13:00:00Z"), at("2026-03-09T14:00:00Z")]).toEqual(["commission_run", "keep_awake"]);
    expect([at("2026-11-02T13:00:00Z"), at("2026-11-02T14:00:00Z")]).toEqual(["keep_awake", "commission_run"]);
    // A Tuesday at 09:00 in Toronto is no run.
    expect(at("2026-09-29T13:00:00Z")).toBe("keep_awake");
    // Any minute of the hour counts (the host may start a little late).
    expect(at("2026-09-28T13:47:30Z")).toBe("commission_run");
    expect(at("2026-07-15T07:59:59Z")).toBe("nightly_copy");
  });

  it("the expression is the four hours, every day: no weekday, so no weekday numbering can be misread", () => {
    expect(SCHEDULE).toBe("0 7,8,13,14 * * *");
    expect([...SCHEDULE_UTC_HOURS]).toEqual([7, 8, 13, 14]);
    expect(SCHEDULE).toBe(`0 ${SCHEDULE_UTC_HOURS.join(",")} * * *`);
  });
});

describe("the handler never decides by controller.cron", () => {
  it("reads controller.cron exactly once, for the environment guard's log line, whatever the firing turns out to be", async () => {
    for (const iso of ["2026-07-15T07:00:00Z", "2026-07-15T08:00:00Z", "2026-09-28T13:00:00Z", "2026-09-28T14:00:00Z"]) {
      let reads = 0;
      const c = {
        scheduledTime: new Date(iso).getTime(),
        get cron() {
          reads++;
          return SCHEDULE;
        },
      };
      await fire(c, envWith(memoryBackupBucket(), { OPS_ENVIRONMENT: "staging" })); // the guard refuses: one read, for its line
      expect(reads, `${iso}, refused`).toBe(1);
      reads = 0;
      await fire(c, envWith(memoryBackupBucket()));
      expect(reads, iso).toBe(1);
    }
  });

  it("the same firing with any cron string, or none, does the same thing", async () => {
    const outcomes: string[] = [];
    for (const cron of [SCHEDULE, undefined, "0 13 * * MON", "0 7 * * *", "nonsense"]) {
      await owner(db, "delete from ops.audit_log");
      await owner(db, "delete from ops.bonuses");
      await owner(db, "delete from ops.commission_runs");
      const bucket = memoryBackupBucket();
      const copy = await fire({ scheduledTime: Date.parse("2026-12-15T08:00:00Z"), ...(cron === undefined ? {} : { cron }) }, envWith(bucket));
      const keep = await fire({ scheduledTime: Date.parse("2026-12-15T07:00:00Z"), ...(cron === undefined ? {} : { cron }) }, envWith(bucket));
      const run = await fire({ scheduledTime: Date.parse("2026-12-14T14:00:00Z"), ...(cron === undefined ? {} : { cron }) }, envWith(bucket));
      outcomes.push(
        JSON.stringify({
          manifests: bucket.keys().filter((k) => k.endsWith(MANIFEST_NAME)),
          audits: await audits("%"),
          keep: keep.statements,
          runs: (await owner(db, "select week_start from ops.commission_runs")).length,
          copyStatements: copy.statements.length,
          runStatements: run.statements.length,
        }),
      );
    }
    expect(new Set(outcomes).size).toBe(1);
    expect(JSON.parse(outcomes[0] as string)).toMatchObject({ manifests: ["nightly/2026-12-15/manifest.json"], keep: [READ_MARK_SQL, KEEP_AWAKE_SQL], runs: 1 });
  });

  it("in the source: inside scheduled, `cron` appears only in the controller's type and as the guard's argument", () => {
    const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    const body = /\n  async scheduled\(([\s\S]*?)\n  \},\n/.exec(src)?.[0];
    expect(body).toBeDefined();
    const code = (body as string)
      .split("\n")
      .map((l) => l.replace(/\/\/.*$/, "").replace(/"[^"]*"/g, '""'))
      .join("\n");
    const uses = [...code.matchAll(/\bcron\b/g)].map((m) => code.slice(Math.max(0, code.lastIndexOf("\n", m.index) + 1), code.indexOf("\n", m.index)).trim());
    expect(uses).toHaveLength(2);
    expect(uses[0]).toMatch(/^async scheduled\(controller: \{ scheduledTime: number; cron\?: string \}/);
    expect(uses[1]).toMatch(/scheduledMayRun\(async \(\) => connect\(connectionString\(env\)\), env, controller\.cron, \(entry\) => console\.error\(entry\)\)/);
    expect(code).toMatch(/jobAt\(new Date\(controller\.scheduledTime\)\)/);
  });
});

describe("what a firing sends: the guard's one statement, then the job's own, nothing more", () => {
  it("a keep-awake firing (any of the three that are not a job): the guard, then the one trivial read; two connections", async () => {
    for (const iso of ["2026-07-15T08:00:00Z", "2026-07-15T13:00:00Z", "2026-07-15T14:00:00Z", "2026-12-14T07:00:00Z", "2026-12-14T13:00:00Z"]) {
      const f = await fire({ scheduledTime: Date.parse(iso) }, envWith(memoryBackupBucket()));
      expect(f.statements, iso).toEqual([READ_MARK_SQL, KEEP_AWAKE_SQL]);
      expect(f.opened).toBe(2);
      expect(f.logs).toEqual([]);
    }
  });

  it("the guard refuses (the Worker says staging, the database production): ONE statement and one line, at every hour, the job's or not", async () => {
    for (const day of ["2026-07-13", "2026-07-15", "2026-12-14"]) {
      for (const h of SCHEDULE_UTC_HOURS) {
        const iso = `${day}T${String(h).padStart(2, "0")}:00:00Z`;
        const bucket = memoryBackupBucket();
        const f = await fire({ scheduledTime: Date.parse(iso) }, envWith(bucket, { OPS_ENVIRONMENT: "staging" }));
        expect(f.statements, iso).toEqual([READ_MARK_SQL]);
        expect(f.opened).toBe(1);
        expect(f.logs).toHaveLength(1);
        expect(f.logs[0]).toContain("scheduled.skipped_wrong_environment");
        expect(bucket.puts()).toBe(0);
      }
    }
    expect(await audits("%")).toEqual([]);
  });

  it("the nightly copy: the guard, then exactly what the copy sends on its own", async () => {
    const alone: string[] = [];
    const direct = await runBackup({ ...nightlyDeps(db, memoryBackupBucket()), now: () => new Date("2026-07-14T07:00:00Z") });
    expect(direct).toMatchObject({ ok: true });
    alone.push(...wire.statements);
    // The same database as the direct copy saw (its audit row removed), so the copy reads the same parts.
    await owner(db, "delete from ops.audit_log");
    const f = await fire({ scheduledTime: Date.parse("2026-07-15T07:00:00Z") }, envWith(memoryBackupBucket()));
    expect(f.statements[0]).toBe(READ_MARK_SQL);
    expect(f.statements.slice(1, 1 + alone.length)).toEqual(alone);
    // Card P5-07: then, on a connection of its own, the 7-day wipe of delivery customers' details (nothing to wipe here: no audit row).
    const wipe = f.statements.slice(1 + alone.length);
    expect(wipe).toHaveLength(4);
    expect([wipe[0], wipe[3]]).toEqual(["begin", "commit"]);
    expect(wipe[1]).toMatch(/^update ops\.delivery_customers c set name = null/);
    expect(wipe[2]).toMatch(/^update ops\.delivery_plans set why = null/); // a plan's line goes after the same 7 days (1.3.0)
    expect(f.opened).toBe(3);
    expect(await audits("backup.%")).toEqual(["backup.nightly"]);
  });

  it("the Monday run: the guard, then exactly what the run sends on its own (fresh, a retry, paused)", async () => {
    const deps = (at: string) => ({ openDb: async () => connect(db.appUrl), now: () => new Date(at), env: {}, fetch, log: () => undefined });
    const count = async (go: () => Promise<unknown>) => {
      wire.statements = [];
      await go();
      return [...wire.statements];
    };
    const fresh = await count(() => runWeeklyCommissions(deps("2026-09-21T13:00:00Z")));
    const retry = await count(() => runWeeklyCommissions(deps("2026-09-21T13:00:00Z")));
    const f1 = await fire({ scheduledTime: Date.parse("2026-09-28T13:00:00Z") }, envWith(undefined));
    const f2 = await fire({ scheduledTime: Date.parse("2026-09-28T13:00:00Z") }, envWith(undefined));
    expect(f1.statements.slice(1)).toEqual(fresh);
    expect(f2.statements.slice(1)).toEqual(retry);
    await owner(db, "insert into ops.config (key, value) values ('commission_run_paused', 'true')");
    const paused = await count(() => runWeeklyCommissions(deps("2026-10-05T13:00:00Z")));
    const f3 = await fire({ scheduledTime: Date.parse("2026-10-12T13:00:00Z") }, envWith(undefined));
    expect(f3.statements.slice(1)).toEqual(paused);
    expect([fresh.length, retry.length, paused.length]).toEqual([14, 5, 4]); // what the run sends today (card K3 measured it at the base: the same)
    for (const f of [f1, f2, f3]) {
      expect(f.statements[0]).toBe(READ_MARK_SQL);
      expect(f.opened).toBe(2);
    }
  });
});

describe("failures stay where they are", () => {
  it("a failed nightly copy is audited and never thrown, and makes no commission run", async () => {
    const broken: BackupBucketLike = { list: async () => Promise.reject(new Error("down")), put: async () => Promise.reject(new Error("down")) };
    await expect(worker.scheduled({ scheduledTime: Date.parse("2026-09-28T07:00:00Z") }, envWith(undefined) as never)).resolves.toBeUndefined();
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(worker.scheduled({ scheduledTime: Date.parse("2026-09-28T07:00:00Z") }, envWith(broken) as never)).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    expect(await audits("%")).toEqual(["backup.failed", "backup.failed"]);
    expect((await owner(db, "select 1 from ops.commission_runs")).length).toBe(0);
  });

  it("a failed Monday run is thrown out of the handler (so the host records it), with its audit row", async () => {
    wire.failOn = /insert into ops\.commission_runs/;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(worker.scheduled({ scheduledTime: Date.parse("2026-09-28T13:00:00Z") }, envWith(undefined) as never)).rejects.toThrow("the statement failed (test)");
      expect(JSON.stringify(spy.mock.calls)).toContain("commissions.cron.failed");
    } finally {
      spy.mockRestore();
    }
    expect(await audits("%")).toEqual(["commission.trigger_error"]);
  });
});

describe("one invented week through the real handler: Thursday 29 October to Wednesday 4 November 2026 (summer time ends on the Sunday)", () => {
  it("28 firings: 7 copies (one per Toronto night, at 03:00), 1 Monday run (2 November, 14:00Z), 20 keep-awake reads", async () => {
    const bucket = memoryBackupBucket();
    const outcome: string[] = [];
    for (let day = Date.UTC(2026, 9, 29); day < Date.UTC(2026, 10, 5); day += DAY) {
      for (const h of SCHEDULE_UTC_HOURS) {
        const at = day + h * HOUR;
        const before = bucket.keys().filter((k) => k.endsWith(MANIFEST_NAME)).length;
        const runsBefore = (await owner(db, "select 1 from ops.commission_runs")).length;
        const f = await fire({ scheduledTime: at, cron: SCHEDULE }, envWith(bucket));
        const copied = bucket.keys().filter((k) => k.endsWith(MANIFEST_NAME)).length - before;
        const ran = (await owner(db, "select 1 from ops.commission_runs")).length - runsBefore;
        expect(f.logs, new Date(at).toISOString()).toEqual([]);
        outcome.push(copied ? "copy" : ran ? "run" : f.statements.length === 2 && f.statements[1] === KEEP_AWAKE_SQL ? "keep-awake" : "?");
      }
    }
    expect(outcome.filter((o) => o === "copy")).toHaveLength(7);
    expect(outcome.filter((o) => o === "run")).toHaveLength(1);
    expect(outcome.filter((o) => o === "keep-awake")).toHaveLength(20);
    // 07:00Z is 03:00 until Saturday 31 October; 08:00Z from Sunday 1 November.
    expect(outcome.filter((_, i) => i % 4 === 0)).toEqual(["copy", "copy", "copy", "keep-awake", "keep-awake", "keep-awake", "keep-awake"]);
    expect(outcome.filter((_, i) => i % 4 === 1)).toEqual(["keep-awake", "keep-awake", "keep-awake", "copy", "copy", "copy", "copy"]);
    expect(outcome.indexOf("run")).toBe(4 * 4 + 3); // Monday 2 November, the 14:00Z firing
    expect(bucket.keys().filter((k) => k.endsWith(MANIFEST_NAME))).toEqual(["29", "30", "31"].map((d) => `nightly/2026-10-${d}/manifest.json`).concat(["01", "02", "03", "04"].map((d) => `nightly/2026-11-${d}/manifest.json`)));
    expect(await owner(db, "select week_start::text, week_end::text, computed_by from ops.commission_runs")).toEqual([{ week_start: "2026-10-26", week_end: "2026-11-01", computed_by: "SYSTEM_TRIGGER" }]);
  });
});
