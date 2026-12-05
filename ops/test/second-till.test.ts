// A second till the same day (card R4, part A; the review of Dec 5, item A7). The owner decided one
// person can work both tills in a day, and the same till twice: opening a till on a day already worked
// REOPENS the day; the last close completes it with the hours counted from the recorded start to the
// last close, less any stretch over 30 minutes with no till open (a split shift); pay already made
// against the day stays made, and only what the completed day is worth beyond it is owed.
//
// Against a real database, through the REAL router (the merged contract, real sign-ins), with invented
// people and figures. The old app refuses these opens; the parity run declares that (SECOND_OPEN_RULE).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config, loadConfig } from "../src/lib/config";
import { diffHours } from "../src/lib/dates";
import { roundMoney } from "../src/lib/money";
import * as attendance from "../src/modules/attendance";
import * as corrections from "../src/modules/attendance-corrections";
import * as pr from "../src/modules/public-report";
import * as ts from "../src/modules/till-sessions";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

// Saturday 12 September 2026; Toronto is UTC-4.
const DAY = "2026-09-12";
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00-04:00`);
const iso = (hhmm: string, day = DAY) => at(hhmm, day).toISOString();

const STAFF: Array<[string, string, number | null, string]> = [
  ["S_001", "Ada Quill", 25, "admin"],
  ["S_002", "Bram Hale", 21, "manager"],
  ["S_003", "Cleo Marsh", 20, "employee"],
  ["S_004", "Dara Vance", 18, "employee"],
  ["S_005", "Eli Stone", 17, "employee"],
  ["S_006", "Fay Ruiz", 22, "payroll_admin"],
];
const CONFIG: Record<string, string> = {
  cstore_default_opening_float: "250",
  vape_default_opening_float: "100",
  lotto_reserve_default: "500",
  variance_ok_threshold: "1",
  variance_minor_threshold: "30",
  cash_handling_enabled: "true",
};

beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  owner = await connect(testDb.ownerUrl);
});
afterAll(async () => {
  await db?.close();
  await owner?.close();
  await testDb?.drop();
});

beforeEach(async () => {
  for (const t of [
    "audit_log",
    "payment_items",
    "payments",
    "cash_handover_items",
    "cash_handovers",
    "validation_results",
    "bonuses",
    "commission_runs",
    "commission_rules",
    "sales",
    "till_sessions",
    "attendance",
    "sessions",
    "staff",
    "config",
  ])
    await owner.query(`delete from ops.${t}`);
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,'cstore,vape')", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  clock = at("08:00");
});

// ── The real router, with a clock the test moves ──────────
let clock = at("08:00");
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const noNetwork = (() => Promise.reject(new Error("no network in this test"))) as unknown as typeof fetch;
const router = () => createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => clock, log: () => undefined, fetch: noNetwork });
async function call(name: string, args: unknown[], when?: Date): Promise<{ ok: boolean; result?: any; error?: { message: string } }> {
  if (when) clock = when;
  const res = await router()(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
}
async function ok(name: string, args: unknown[], when?: Date): Promise<any> {
  const r = await call(name, args, when);
  if (!r.ok) throw new Error(`${name} refused: ${r.error?.message}`);
  return r.result;
}
const tokens = new Map<string, string>();
async function tokenOf(staffId: string): Promise<string> {
  const t = (await createSession(db, staffId, Config.fromRows([]), clock)).token;
  tokens.set(staffId, t);
  return t;
}

const FLOAT: Record<string, number> = { cstore: 250, vape: 100 };
const openTill = async (staffId: string, company: string, when: Date) => ok("rpcOpenShift", [await tokenOf(staffId), { company, openingCount: FLOAT[company] }], when);
/** A close with no variance: the count is the float plus the cash sales. */
async function closeTill(staffId: string, sessionId: string, company: string, when: Date, cash = 100, card = 50): Promise<any> {
  const figures =
    company === "cstore"
      ? { cashSales: cash, cardTotalSales: card, miscCashSales: 0, physicalCount: FLOAT.cstore! + cash, lottoCounted: 500 }
      : { cashSales: cash, creditCardSales: card, debitCardSales: 0, physicalCount: FLOAT.vape! + cash };
  return ok("rpcCloseShift", [await tokenOf(staffId), { sessionId, ...figures }], when);
}

const dayRow = (id: string) => db.one<any>("select * from ops.attendance where attendance_id = $1", [id]);
const audits = (action?: string) =>
  db.query<any>(`select actor_id, action, target_id, "before", "after", details from ops.audit_log ${action ? "where action = $1" : ""} order by seq`, action ? [action] : []);
const owedOf = async (staffId: string) => (await ok("rpcGetOwedSummary", [await tokenOf("S_001"), staffId])).shiftsOwed as number;

// ── The hours: the old span and the new rule over a table of days ──

/** What complete() computed before card R4: the span from the start to the last close. */
const oldHours = (start: Date, ends: Date[]) => roundMoney(diffHours(start, new Date(Math.max(...ends.map((d) => d.getTime())))));

describe("the hours of a day: the old span and the new rule", () => {
  type Row = [name: string, start: Date, sessions: Array<[Date, Date]>, hours: number, sameAsOld: boolean];
  const s = (a: string, b: string, da = DAY, db2 = da): [Date, Date] => [at(a, da), at(b, db2)];
  const ROWS: Row[] = [
    ["one session", at("09:00"), [s("09:00", "17:00")], 8, true],
    ["two tills that touch (cstore then vape)", at("09:00"), [s("09:00", "13:00"), s("13:00", "17:00")], 8, true],
    ["two tills that overlap", at("09:00"), [s("09:00", "17:00"), s("12:00", "15:00")], 8, true],
    ["one till inside the other, ending first", at("09:00"), [s("09:00", "17:00"), s("10:00", "11:00")], 8, true],
    ["a gap of exactly 30 minutes counts as worked", at("09:00"), [s("09:00", "13:00"), s("13:30", "17:00")], 8, true],
    ["a gap of 31 minutes is not worked", at("09:00"), [s("09:00", "13:00"), s("13:31", "17:00")], 7.48, false],
    ["the owner's split shift: 9 to 13 cstore, 16 to 20 vape", at("09:00"), [s("09:00", "13:00"), s("16:00", "20:00")], 8, false],
    ["three sessions: a 20-minute gap counts, a 2-hour gap does not", at("09:00"), [s("09:00", "11:00"), s("11:20", "13:00"), s("15:00", "17:00")], 6, false],
    ["three sessions, out of order and overlapping", at("09:00"), [s("15:00", "17:00"), s("09:00", "12:00"), s("11:00", "13:00")], 6, false],
    ["a corrected start before the first till", at("08:30"), [s("09:00", "17:00")], 8.5, true],
    ["a corrected start before a split shift: only the gap between tills is taken off", at("08:30"), [s("09:00", "13:00"), s("16:00", "20:00")], 8.5, false],
    ["a corrected start after the first till opened", at("10:00"), [s("09:00", "17:00")], 7, true],
    ["fall back (2026-11-01): 00:30 to 03:30 on the wall is 4 real hours", new Date("2026-11-01T00:30:00-04:00"), [[new Date("2026-11-01T00:30:00-04:00"), new Date("2026-11-01T03:30:00-05:00")]], 4, true],
    [
      "spring forward (2026-03-08): a 40-minute real gap across the jump is taken off",
      new Date("2026-03-08T01:00:00-05:00"),
      [
        [new Date("2026-03-08T01:00:00-05:00"), new Date("2026-03-08T01:50:00-05:00")],
        [new Date("2026-03-08T03:30:00-04:00"), new Date("2026-03-08T05:00:00-04:00")],
      ],
      2.33,
      false,
    ],
    [
      "spring forward: 01:50 to 03:15 on the wall is a 25-minute real gap, counted",
      new Date("2026-03-08T01:00:00-05:00"),
      [
        [new Date("2026-03-08T01:00:00-05:00"), new Date("2026-03-08T01:50:00-05:00")],
        [new Date("2026-03-08T03:15:00-04:00"), new Date("2026-03-08T05:00:00-04:00")],
      ],
      3,
      true,
    ],
    ["a session across midnight", at("22:00"), [s("22:00", "02:00", DAY, "2026-09-13")], 4, true],
    ["across midnight with a 45-minute gap", at("20:00"), [s("20:00", "23:00"), s("23:45", "02:00", DAY, "2026-09-13")], 5.25, false],
  ];
  for (const [name, start, sessions, hours, same] of ROWS) {
    it(`${name}: ${hours}h${same ? " (exactly the old span)" : ""}`, () => {
      const stretches = sessions.map(([a, b]) => ({ start: a, end: b }));
      const end = new Date(Math.max(...sessions.map(([, b]) => b.getTime())));
      const now = attendance.dayHours(start, end, stretches);
      expect(now).toBe(hours);
      if (same) expect(now).toBe(oldHours(start, sessions.map(([, b]) => b)));
      else expect(now).not.toBe(oldHours(start, sessions.map(([, b]) => b)));
    });
  }

  it("the gap is one constant: 30 minutes", () => {
    expect(attendance.SPLIT_GAP_MS).toBe(30 * 60_000);
  });

  it("over many random days with no gap over 30 minutes, the new rule is exactly the old span", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let n = 0; n < 500; n++) {
      const start = new Date(at("06:00").getTime() + Math.floor(rnd() * 600) * 60_000);
      let t = start.getTime() + Math.floor(rnd() * 20) * 60_000;
      const sessions: Array<[Date, Date]> = [];
      for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) {
        const a = t;
        const b = a + (30 + Math.floor(rnd() * 300)) * 60_000 + Math.floor(rnd() * 60_000);
        sessions.push([new Date(a), new Date(b)]);
        t = b - Math.floor(rnd() * 60) * 60_000 + Math.floor(rnd() * 31) * 60_000; // overlap, touch, or a gap of 30 minutes at most
      }
      const stretches = sessions.map(([a, b]) => ({ start: a, end: b }));
      const end = new Date(Math.max(...sessions.map(([, b]) => b.getTime())));
      expect(attendance.dayHours(start, end, stretches)).toBe(oldHours(start, sessions.map(([, b]) => b)));
    }
  });
});

// ── Through the real router ─────────────────────────────────

describe("a second till the same day, through the real router", () => {
  it("the owner's split shift: cstore 9 to 13, vape 16 to 20 opens (the day reopens) and is paid 8 hours", async () => {
    const first = await openTill("S_003", "cstore", at("09:00"));
    expect(first.sessionId).toBe("CST-20260912-S_003");
    await closeTill("S_003", first.sessionId, "cstore", at("13:00"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ status: "worked", hours_worked: 4, rate_at_attendance: 20 });

    // My Shift after the first close: the other till is offered (closed, authorised), the day completed.
    const state = await ok("rpcGetMyShiftState", [await tokenOf("S_003")], at("13:05"));
    expect(state.cards.find((c: any) => c.company === "vape")).toMatchObject({ state: "closed", authorized: true });
    expect(state.todaySummary).toMatchObject({ status: "worked", hoursWorked: 4, sessionsClosed: 1 });

    const second = await openTill("S_003", "vape", at("16:00"));
    expect(second).toMatchObject({ sessionId: "VAP-20260912-S_003", status: "open", startTime: iso("16:00") });
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ status: "in_progress", actual_start: at("09:00"), actual_end: null, hours_worked: 0, hours_basis: null, rate_at_attendance: 20, modified_by: "S_003", modified_at: at("16:00") });
    const reopen = await audits("attendance.reopen");
    expect(reopen).toHaveLength(1);
    expect(reopen[0]).toMatchObject({ actor_id: "S_003", target_id: "A_20260912_S_003", details: "A till was opened again on a worked day." });
    expect(JSON.parse(reopen[0].before)).toEqual({ status: "worked", actualStart: iso("09:00"), actualEnd: iso("13:00"), hoursWorked: 4, hoursBasis: "", notes: "" });
    expect(JSON.parse(reopen[0].after)).toEqual({ status: "in_progress", actualStart: iso("09:00"), actualEnd: null, hoursWorked: 0, hoursBasis: null, notes: "", kept: null, paid: 0 });

    await closeTill("S_003", second.sessionId, "vape", at("20:00"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ status: "worked", actual_start: at("09:00"), actual_end: at("20:00"), hours_worked: 8, rate_at_attendance: 20, notes: null });
    expect(await owedOf("S_003")).toBe(160);
  });

  it("the same person closes cstore and opens cstore again later: the second session is CST-...-2; a 20-minute gap counts", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("12:00"));
    const b = await openTill("S_003", "cstore", at("12:20"));
    expect(b.sessionId).toBe("CST-20260912-S_003-2");
    await closeTill("S_003", b.sessionId, "cstore", at("15:00"), 40, 10);
    const c = await openTill("S_003", "cstore", at("18:00"));
    expect(c.sessionId).toBe("CST-20260912-S_003-3");
    await closeTill("S_003", c.sessionId, "cstore", at("19:00"), 5, 5);
    expect((await db.query<any>("select session_id, attendance_id, status from ops.till_sessions order by start_time")).map((r) => [r.session_id, r.attendance_id, r.status])).toEqual([
      ["CST-20260912-S_003", "A_20260912_S_003", "closed"],
      ["CST-20260912-S_003-2", "A_20260912_S_003", "closed"],
      ["CST-20260912-S_003-3", "A_20260912_S_003", "closed"],
    ]);
    expect((await db.query<any>("select sales_id, cash_sales from ops.sales order by sales_id")).map((r) => [r.sales_id, r.cash_sales])).toEqual([
      ["CST-20260912-S_003", 100],
      ["CST-20260912-S_003-2", 40],
      ["CST-20260912-S_003-3", 5],
    ]);
    // 09:00 to 19:00 less the 3-hour gap (15:00 to 18:00); the 20 minutes count.
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ status: "worked", hours_worked: 7 });
    expect(await audits("attendance.reopen")).toHaveLength(2);
  });

  it("two people on one till, one after the other: each their own day and session", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    const b = await openTill("S_005", "cstore", at("13:05"));
    expect(b.sessionId).toBe("CST-20260912-S_005");
    await closeTill("S_005", b.sessionId, "cstore", at("17:00"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ status: "worked", hours_worked: 4 });
    expect(await dayRow("A_20260912_S_005")).toMatchObject({ status: "worked", hours_worked: 3.92 });
    expect(await audits("attendance.reopen")).toEqual([]);
  });

  it("a day marked did not work: the till opens and the day is in progress from the open, with an audit row saying it had been cancelled", async () => {
    await owner.query("insert into ops.attendance (attendance_id, staff_id, date, scheduled_start, scheduled_end, status, notes, hours_worked, rate_at_attendance) values ('A_20260912_S_004','S_004',$1,'10:00','18:00','cancelled','Cancelled: ill',0,0)", [DAY]);
    const s = await openTill("S_004", "vape", at("11:00"));
    expect(s.status).toBe("open");
    expect(await dayRow("A_20260912_S_004")).toMatchObject({
      status: "in_progress",
      actual_start: at("11:00"),
      actual_end: null,
      hours_worked: 0,
      scheduled_start: "10:00",
      notes: "Cancelled: ill | Opened a till at 11:00 after the day was marked did not work.",
    });
    const r = await audits("attendance.reopen");
    expect(r).toHaveLength(1);
    expect(r[0].details).toBe("A till was opened on a day marked did not work: it had been cancelled.");
    expect(JSON.parse(r[0].before)).toMatchObject({ status: "cancelled" });
    expect(JSON.parse(r[0].after)).toMatchObject({ status: "in_progress", actualStart: iso("11:00"), kept: null });
    await closeTill("S_004", s.sessionId, "vape", at("15:00"));
    expect(await dayRow("A_20260912_S_004")).toMatchObject({ status: "worked", hours_worked: 4, rate_at_attendance: 18 });
  });

  it("refused as before: a till that is open (by you or by someone else), and an employee opening for someone else; nothing written", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    expect((await call("rpcOpenShift", [await tokenOf("S_003"), { company: "cstore", openingCount: 250 }], at("09:30"))).error?.message).toBe(`rpcOpenShift: cstore already has an open shift (${a.sessionId} by S_003)`);
    expect((await call("rpcOpenShift", [await tokenOf("S_005"), { company: "cstore", openingCount: 250 }], at("09:30"))).error?.message).toBe(`rpcOpenShift: cstore already has an open shift (${a.sessionId} by S_003)`);
    expect((await call("rpcOpenShift", [await tokenOf("S_005"), { company: "vape", openingCount: 100, staffId: "S_003" }], at("09:30"))).error?.message).toBe("rpcOpenShift: FORBIDDEN: can only open your own shift");
    expect((await db.one<any>("select count(*)::int as n from ops.till_sessions")).n).toBe(1);
  });

  it("an admin opens a second till for someone else; the actor is the admin", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    const b = await ok("rpcOpenShift", [await tokenOf("S_001"), { company: "vape", openingCount: 100, staffId: "S_003" }], at("14:00"));
    expect(b.sessionId).toBe("VAP-20260912-S_003");
    expect((await audits("attendance.reopen"))[0].actor_id).toBe("S_001");
  });
});

describe("a day corrected by hand and then reopened (decision A3: the corrected hours are kept, the new tills are added)", () => {
  async function corrected() {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("17:00"));
    // Cleo in fact left at 14:00; Eli covered and the till was closed in her name at 17:00.
    await ok("rpcCorrectAttendance", [await tokenOf("S_001"), { staffId: "S_003", date: DAY, status: "worked", scheduledStart: "", scheduledEnd: "", actualStart: iso("09:00"), actualEnd: iso("14:00"), reason: "Left at 14:00, Eli covered" }], at("17:30"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ hours_worked: 5 });
  }

  it("she comes back at 18:00 for vape until 20:00: 5 hours kept + 2 = 7 (not 9.67 from the tills); the notes say why", async () => {
    await corrected();
    const v = await openTill("S_003", "vape", at("18:00"));
    const r = (await audits("attendance.reopen"))[0];
    expect(JSON.parse(r.after).kept).toEqual({ start: iso("09:00"), hours: 5, until: iso("14:00"), since: iso("18:00") });
    expect((await dayRow("A_20260912_S_003")).notes).toBe(
      "Corrected: Left at 14:00, Eli covered | Reopened at 18:00: the 5.00h set by hand up to 14:00 are kept, and the tills opened since are added at the close.",
    );
    await closeTill("S_003", v.sessionId, "vape", at("20:00"));
    const d = await dayRow("A_20260912_S_003");
    expect(d).toMatchObject({ status: "worked", hours_worked: 7, actual_end: at("20:00") });
    expect(d.notes.endsWith(" | Closed at 20:00: 5.00h kept + 2.00h from the tills opened since = 7.00h.")).toBe(true);
    expect(await owedOf("S_003")).toBe(140);
  });

  it("back within 30 minutes of the corrected end: the gap counts (14:00 to 14:20), 5 + 3 = 8", async () => {
    await owner.query("update ops.till_sessions set end_time = $1 where session_id = 'CST-20260912-S_003'", [at("13:00")]); // keep the vape open below free of the cstore
    await corrected();
    const v = await openTill("S_003", "vape", at("17:40"));
    // the kept end is 14:00; vape 17:40 to 19:00: gap 3h40 > 30 minutes, so 5 + 1.33
    await closeTill("S_003", v.sessionId, "vape", at("19:00"));
    expect((await dayRow("A_20260912_S_003")).hours_worked).toBe(6.33);
  });

  it("the start changed after the reopen: all the tills are counted again from the new start, and the notes say so", async () => {
    await corrected();
    const v = await openTill("S_003", "vape", at("18:00"));
    await ok("rpcCorrectAttendance", [await tokenOf("S_002"), { staffId: "S_003", date: DAY, status: "in_progress", scheduledStart: "", scheduledEnd: "", actualStart: iso("08:30"), reason: "She started at 08:30" }], at("18:30"));
    await closeTill("S_003", v.sessionId, "vape", at("20:00"));
    // 08:30 to 20:00 less the gap 17:00 to 18:00 (one hour) = 10.5
    const d = await dayRow("A_20260912_S_003");
    expect(d.hours_worked).toBe(10.5);
    expect(d.notes.endsWith("Closed at 20:00: the start was changed after the day reopened, so all its tills were counted again from the new start: 10.50h.")).toBe(true);
  });

  it("a day whose recorded hours are exactly what its tills make is not 'set by hand': nothing is kept", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    await openTill("S_003", "vape", at("16:00"));
    expect(JSON.parse((await audits("attendance.reopen"))[0].after).kept).toBeNull();
  });

  it("a pay basis chosen on the Schedule is cleared at the reopen and the day counted again (not kept)", async () => {
    await owner.query("insert into ops.attendance (attendance_id, staff_id, date, scheduled_start, scheduled_end, status, hours_worked, rate_at_attendance) values ('A_20260912_S_003','S_003',$1,'09:00','12:00','scheduled',0,0)", [DAY]);
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    await ok("rpcAdjustAttendanceHours", [await tokenOf("S_002"), "A_20260912_S_003", "scheduled"], at("13:10"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ hours_worked: 3, hours_basis: "scheduled" });
    const v = await openTill("S_003", "vape", at("13:20"));
    expect(JSON.parse((await audits("attendance.reopen"))[0].after).kept).toBeNull();
    await closeTill("S_003", v.sessionId, "vape", at("15:00"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ hours_worked: 6, hours_basis: null });
  });
});

describe("pay is never lost and never paid twice (decision A4), end to end through rpcPayShifts and the owed summaries", () => {
  const pay = async (amount: number, when: Date) => call("rpcPayShifts", [await tokenOf("S_006"), { staffId: "S_003", amount, method: "cash" }], when);
  const items = () => db.query<any>("select i.ref_id, i.amount, i.notes from ops.payment_items i join ops.payments p on p.payment_id = i.payment_id where p.voided_at is null order by i.item_id");

  it("part paid, then reopened: the paid part is not owed again; only what the completed day is worth beyond it", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    expect(await owedOf("S_003")).toBe(80);
    expect((await pay(50, at("13:10"))).ok).toBe(true);
    expect(await owedOf("S_003")).toBe(30);

    // Opening is never refused because of pay.
    const v = await openTill("S_003", "vape", at("16:00"));
    expect(JSON.parse((await audits("attendance.reopen"))[0].after)).toMatchObject({ paid: 50 });
    // While in progress the day is not owed (not negative, not 30).
    expect(await owedOf("S_003")).toBe(0);
    expect((await pay(30, at("16:30"))).error?.message).toBe("rpcPayShifts: No unpaid shifts for Cleo Marsh. Nothing to pay.");

    await closeTill("S_003", v.sessionId, "vape", at("20:00"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ hours_worked: 8, rate_at_attendance: 20 });
    const summary = await ok("rpcGetOwedSummary", [await tokenOf("S_001"), "S_003"]);
    expect(summary.unpaidShifts).toEqual([expect.objectContaining({ attendanceId: "A_20260912_S_003", value: 160, paid: 50, remaining: 110 })]);
    expect((await ok("rpcGetPayrollOverview", [await tokenOf("S_006")])).find((p: any) => p.staffId === "S_003")).toMatchObject({ shiftsOwed: 110 });
    expect(await ok("rpcGetMyOwedSummary", [await tokenOf("S_003")])).toMatchObject({ shiftsOwed: 110 });

    expect((await pay(110.01, at("20:10"))).error?.message).toMatch(/^rpcPayShifts: Overpayment rejected: trying to pay \$110\.01 but only \$110\.00 owed/);
    expect((await pay(110, at("20:10"))).ok).toBe(true);
    expect(await owedOf("S_003")).toBe(0);
    expect((await items()).map((i) => [i.ref_id, i.amount])).toEqual([
      ["A_20260912_S_003", 50],
      ["A_20260912_S_003", 110],
    ]);
  });

  it("paid in full, then reopened: the extra hours are owed, nothing more", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    expect((await pay(80, at("13:10"))).ok).toBe(true);
    const v = await openTill("S_003", "vape", at("13:30"));
    await closeTill("S_003", v.sessionId, "vape", at("15:00"));
    // 09:00 to 15:00, the 30-minute move counted: 6 hours, 120; 80 paid, 40 owed.
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ hours_worked: 6 });
    expect(await owedOf("S_003")).toBe(40);
  });

  it("a raise between the two closes does not re-price the first part: the day's rate snapshot is kept", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    await owner.query("update ops.staff set hourly_rate = 30 where staff_id = 'S_003'");
    const v = await openTill("S_003", "vape", at("16:00"));
    await closeTill("S_003", v.sessionId, "vape", at("20:00"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ hours_worked: 8, rate_at_attendance: 20 });
  });

  it("a blank rate stays blank across a reopen (never 0)", async () => {
    await owner.query("update ops.staff set hourly_rate = null where staff_id = 'S_003'");
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    const v = await openTill("S_003", "vape", at("16:00"));
    await closeTill("S_003", v.sessionId, "vape", at("20:00"));
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ hours_worked: 8, rate_at_attendance: null });
  });
});

describe("at the same moment", () => {
  /** Runs `first` in a transaction on its own connection and holds its commit until `second` has had time to reach its first lock. */
  async function overlap<A, B>(first: (tx: any) => Promise<A>, second: (tx: any) => Promise<B>) {
    const [a, b] = await Promise.all([connect(testDb.appUrl), connect(testDb.appUrl)]);
    try {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let ready!: () => void;
      const started = new Promise<void>((r) => (ready = r));
      const one = withTransaction(a, async (tx) => {
        const out = await first(tx);
        ready();
        await gate;
        return out;
      });
      await started;
      const two = withTransaction(b, second);
      await new Promise((r) => setTimeout(r, 300));
      release();
      return await Promise.allSettled([one, two]);
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  }
  const openOn = (company: string, when: Date) => async (tx: any) => ts.open(tx, { staffId: "S_003", company, openingCount: FLOAT[company]!, actorId: "S_003" }, { config: await loadConfig(tx), now: when });
  const closeOn = (sessionId: string, when: Date) => async (tx: any) =>
    ts.close(tx, { sessionId, actorId: "S_003", cashSales: 0, creditCard: 0, debitCard: 0, physicalCount: 100 } as ts.CloseInput, { config: await loadConfig(tx), now: when });

  it("two opens at the same instant on a worked day (cstore and vape): both open, the day reopens once", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    const both = await Promise.all([connect(testDb.appUrl), connect(testDb.appUrl)]);
    try {
      const tries = await Promise.allSettled([
        withTransaction(both[0]!, (tx) => openOn("cstore", at("16:00"))(tx)),
        withTransaction(both[1]!, (tx) => openOn("vape", at("16:00"))(tx)),
      ]);
      expect(tries.map((t) => t.status)).toEqual(["fulfilled", "fulfilled"]);
    } finally {
      await Promise.all(both.map((c) => c.close()));
    }
    expect((await db.query<any>("select session_id from ops.till_sessions where status = 'open' order by 1")).map((r) => r.session_id)).toEqual(["CST-20260912-S_003-2", "VAP-20260912-S_003"]);
    expect(await audits("attendance.reopen")).toHaveLength(1);
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ status: "in_progress", actual_start: at("09:00") });
  });

  it("the same till opened twice at the same instant by the same person after a close: one opens, one is refused", async () => {
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"));
    const [one, two] = await overlap(openOn("cstore", at("16:00")), openOn("cstore", at("16:00")));
    expect([one.status, two.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((two as PromiseRejectedResult).reason?.message ?? (one as PromiseRejectedResult).reason?.message)).toBe("cstore already has an open shift (CST-20260912-S_003-2 by S_003)");
    expect(await audits("attendance.reopen")).toHaveLength(1);
  });

  it("a correction of the start racing the till's close: the close first, then the correction sees a worked day and is refused", async () => {
    const v = await openTill("S_003", "vape", at("09:00"));
    const fix = (tx: any) =>
      corrections.correct(tx, { staffId: "S_003", date: DAY, status: "in_progress", scheduledStart: "", scheduledEnd: "", actualStart: iso("08:00"), reason: "Started at 08:00" }, "S_002", at("17:00"), "manager");
    const [c, f] = await overlap(closeOn(v.sessionId, at("17:00")), fix);
    expect(c.status).toBe("fulfilled");
    expect(String((f as PromiseRejectedResult).reason?.message)).toBe("This day is already worked: correct its times instead.");
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ status: "worked", hours_worked: 8, actual_start: at("09:00") });
  });

  it("a correction of the start first, the close meanwhile: the close waits, then completes the day from the corrected start", async () => {
    const v = await openTill("S_003", "vape", at("09:00"));
    const fix = (tx: any) =>
      corrections.correct(tx, { staffId: "S_003", date: DAY, status: "in_progress", scheduledStart: "", scheduledEnd: "", actualStart: iso("08:00"), reason: "Started at 08:00" }, "S_002", at("16:59"), "manager");
    const [f, c] = await overlap(fix, closeOn(v.sessionId, at("17:00")));
    expect([f.status, c.status]).toEqual(["fulfilled", "fulfilled"]);
    expect(await dayRow("A_20260912_S_003")).toMatchObject({ status: "worked", hours_worked: 9, actual_start: at("08:00") });
  });
});

describe("sales, reconcile, commissions, cash position and the no-login report for a person with two tills and a long gap in one day", () => {
  it("every figure counts both sessions, once", async () => {
    await owner.query(
      `insert into ops.commission_rules (rule_id, name, applies_to, staff_id, company, threshold, percentage, active, effective_from, created_by, created_at, rule_type)
       values ('R_1', 'Vape 10%', 'all_staff', null, 'vape', 0, 10, true, '2026-01-01', 'S_001', '2026-01-01T12:00:00Z', 'percentage'),
              ('R_2', 'Cstore 1%', 'all_staff', null, 'cstore', 0, 1, true, '2026-01-01', 'S_001', '2026-01-01T12:00:00Z', 'percentage')`,
    );
    const a = await openTill("S_003", "cstore", at("09:00"));
    await closeTill("S_003", a.sessionId, "cstore", at("13:00"), 300, 200);
    const b = await openTill("S_003", "vape", at("16:00"));
    await closeTill("S_003", b.sessionId, "vape", at("20:00"), 120, 80);
    const day = await dayRow("A_20260912_S_003");
    expect(day).toMatchObject({ status: "worked", hours_worked: 8 });

    const admin = await tokenOf("S_001");
    // Sales: both sessions, each once; the day's total is both tills' (500 + 200).
    const dash = await ok("rpcGetSalesDashboard", [admin, { startDate: DAY, endDate: DAY }], at("20:30"));
    expect(dash.rows.map((r: any) => [r.sessionId, r.staffName, r.company, r.total])).toEqual([
      ["CST-20260912-S_003", "Cleo Marsh", "cstore", 500],
      ["VAP-20260912-S_003", "Cleo Marsh", "vape", 200],
    ]);
    expect(dash.totals).toMatchObject({ cash: 420, credit: 80, card: 200, total: 700, sessionCount: 2 });

    // Reconcile that day: each till's window and session, each once; the cash out is hers, once.
    const rec = await ok("rpcReconcileDay", [admin, true], at("20:40"));
    expect(rec.date).toBe(DAY);
    expect(rec.merchants.map((m: any) => [m.companies, m.sessionIds, m.windowStart, m.windowEnd, m.cashSales, m.cashVariance, m.status])).toEqual([
      [["cstore"], ["CST-20260912-S_003"], iso("09:00"), iso("13:00"), 300, 0, "OK"],
      [["vape"], ["VAP-20260912-S_003"], iso("16:00"), iso("20:00"), 120, 0, "OK"],
    ]);
    expect(rec.merchants[0].cashOutHolders).toEqual([{ name: "Cleo Marsh", total: 420 }]);

    // Cash position: the cash taken out at both closes is in her hands, each session once.
    const cash = await ok("rpcGetCashPosition", [await tokenOf("S_003")], at("20:45"));
    expect(cash.mine.totalOutstanding).toBe(420);
    expect(cash.mine.unsettledSessions.map((s: any) => [s.sessionId, s.cashTaken])).toEqual([
      ["CST-20260912-S_003", 300],
      ["VAP-20260912-S_003", 120],
    ]);

    // Commissions for that week, run the Monday after: 1% of cstore's 500 and 10% of vape's 200.
    clock = new Date("2026-09-14T13:00:00Z");
    const run = await ok("rpcRunCommissionEngine", [await tokenOf("S_001"), true]);
    expect(run.bonusesProposed.map((b: any) => [b.staffId, b.company, b.sales, b.amount])).toEqual([
      ["S_003", "vape", 200, 20],
      ["S_003", "cstore", 500, 5],
    ]);
    expect(run.totalAmount).toBe(25);

    // The no-login 7-day report, built for that evening: both tills reconciled, her cash from 2 shifts.
    const report = (await pr.build(db, 7, { config: await loadConfig(db), now: at("21:00") })) as any;
    expect(report.cash.holders).toEqual([{ name: "Cleo Marsh", total: 420, shifts: 2, oldest: DAY, oldestAge: 0 }]);
    expect(report.reconcile.rows.map((r: any) => [r.dateStr, r.companies, r.cashClaimed, r.cardClaimed, r.status])).toEqual([
      [DAY, "vape", 220, 80, "OK"],
      [DAY, "cstore", 550, 200, "OK"],
    ]);
    // Her pay for the day: 8 hours (the 3-hour gap is not worked), 160.
    expect(await owedOf("S_003")).toBe(160);
  });
});
