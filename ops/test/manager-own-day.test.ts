// Card R5: what a manager may fix and see (ADR-0037, "Changed (Dec 6, the owner)"). The owner:
//   "A manager should be able to fix his shift also."   (part A)
//   "Till money correction: give to manager also."       (part B)
//   "Commission can be hidden from manager."              (part C)
//
// Against a real database, through the REAL router (the merged contract, real sessions), with invented people
// and figures. Each decision with an accepting and a refusing case, by each role (admin, manager, payroll
// admin, employee), with the audit rows; and a role changed mid-session (the CURRENT role decides).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import type { Session } from "../src/auth/types";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import * as payments from "../src/modules/payments";
import { rpcGetCommissionRunPaused } from "../src/rpc/handlers/commission-pause";
import { rpcGetCommissionRules } from "../src/rpc/handlers/commission-rules";
import { rpcGetCommissionRuns } from "../src/rpc/handlers/commissions";
import { rpcCorrectTillSession, rpcGetTillCorrection } from "../src/rpc/handlers/till-corrections";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import type { RpcContext, RpcHandler } from "../src/rpc/types";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

// Today is Saturday 12 September 2026, 15:00 in Toronto (UTC-4).
const TODAY = "2026-09-12";
const YESTERDAY = "2026-09-11";
const at = (hhmm: string, day = TODAY) => new Date(`${day}T${hhmm}:00-04:00`);
const iso = (hhmm: string, day = TODAY) => `${day}T${hhmm}:00-04:00`;
const NOW = at("15:00");

const STAFF: Array<[string, string, number | null, string]> = [
  ["S_001", "Ada Quill", 25, "admin"],
  ["S_002", "Bram Hale", 21, "manager"],
  ["S_003", "Cleo Marsh", 20, "employee"],
  ["S_005", "Eli Stone", 17, "employee"],
  ["S_006", "Fay Ruiz", 22, "payroll_admin"],
  ["S_008", "Hal Brook", 19, "manager"],
  ["S_009", "Ivy Lane", 30, "admin"],
];
const CONFIG: Record<string, string> = { cstore_default_opening_float: "250", vape_default_opening_float: "100", lotto_reserve_default: "500" };
const DAY_REFUSAL = "A manager cannot correct an admin's day: ask an admin.";
const TILL_REFUSAL = "A manager cannot correct an admin's till: ask an admin.";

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

let clock = NOW;
beforeEach(async () => {
  for (const t of ["audit_log", "payment_items", "payments", "bonuses", "commission_runs", "commission_rules", "validation_results", "sales", "till_sessions", "attendance", "sessions", "staff", "config"]) {
    await owner.query(`delete from ops.${t}`);
  }
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,'cstore,vape')", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  clock = NOW;
});

const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const noNetwork = (() => Promise.reject(new Error("no network in this test"))) as unknown as typeof fetch;
const router = () => createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => clock, log: () => undefined, fetch: noNetwork });
async function call(name: string, args: unknown[]): Promise<{ ok: boolean; result?: any; error?: { message: string } }> {
  const res = await router()(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
}
const tokenOf = async (staffId: string) => (await createSession(db, staffId, Config.fromRows([]), clock)).token;
/** What the router answers `who` (a staff id, or a token) for `name(...args)`: the result, or the refusal's words (the "rpcX: " prefix dropped). */
async function as(who: string | { token: string }, name: string, ...args: unknown[]): Promise<any> {
  const token = typeof who === "string" ? await tokenOf(who) : who.token;
  const r = await call(name, [token, ...args]);
  return r.ok ? r.result : { refused: String(r.error?.message).replace(new RegExp("^" + name + ": "), "") };
}

const aid = (staff: string, day = TODAY) => `A_${day.replace(/-/g, "")}_${staff}`;
const dayRow = (id: string) => db.maybeOne<any>("select * from ops.attendance where attendance_id = $1", [id]);
const audits = (action?: string) =>
  db.query<any>(`select actor_id, action, target_id, "before", "after", details from ops.audit_log ${action ? "where action = $1" : ""} order by seq`, action ? [action] : []);

async function worked(staff: string, day: string, from: string, to: string, rate: number | null) {
  await owner.query(
    `insert into ops.attendance (attendance_id, staff_id, date, actual_start, actual_end, hours_worked, rate_at_attendance, status, created_by, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,'worked','S_001','2026-09-01T12:00:00Z')`,
    [aid(staff, day), staff, day, at(from, day), at(to, day), (at(to, day).getTime() - at(from, day).getTime()) / 3_600_000, rate],
  );
}
async function scheduled(staff: string, day: string, from: string, to: string) {
  await owner.query(
    `insert into ops.attendance (attendance_id, staff_id, date, scheduled_start, scheduled_end, hours_worked, rate_at_attendance, status, created_by, created_at)
     values ($1,$2,$3,$4,$5,0,0,'scheduled','S_001','2026-09-01T12:00:00Z')`,
    [aid(staff, day), staff, day, from, to],
  );
}
const pay = (staffId: string, amount: number) =>
  withTransaction(db, (tx) => payments.payShifts(tx, { staffId, amount, actorId: "S_006" }, { config: Config.fromRows([]), env: {}, fetch: noNetwork, now: NOW }));
const fixInput = (staffId: string, patch: Record<string, unknown> = {}) => ({
  staffId,
  date: YESTERDAY,
  status: "worked",
  scheduledStart: "",
  scheduledEnd: "",
  actualStart: iso("09:00", YESTERDAY),
  actualEnd: iso("13:00", YESTERDAY),
  reason: "Worked the morning",
  ...patch,
});
const missed = (staffId: string, patch: Record<string, unknown> = {}) => ({
  staffId,
  company: "vape",
  date: YESTERDAY,
  startTime: iso("09:00", YESTERDAY),
  endTime: iso("13:00", YESTERDAY),
  openingFloat: 100,
  closingCashCounted: 150,
  cashSales: 50,
  creditCardSales: 10,
  debitCardSales: 5,
  miscCashSales: 0,
  miscCreditSales: 0,
  miscDebitSales: 0,
  reason: "Tablet was down",
  ...patch,
});

// ── Part A: whose day ───────────────────────────────────────

describe("part A: a manager may fix their own day and another manager's; never an admin's", () => {
  it("their OWN day: the sheet shows their own rate, paid and owed; the correction is audited with details beginning 'Own day: '", async () => {
    await worked("S_002", YESTERDAY, "09:00", "12:00", 21);
    const d = await as("S_002", "rpcGetAttendanceDay", "S_002", YESTERDAY);
    expect(d).toMatchObject({ staffId: "S_002", canCorrect: true, payHidden: false, currentRate: 21, paid: 0, record: { rateAtAttendance: 21, hoursWorked: 3 } });
    const out = await as("S_002", "rpcCorrectAttendance", fixInput("S_002"));
    expect(out).toMatchObject({ created: false, owedBefore: 63, owedAfter: 84, record: { hoursWorked: 4, rateAtAttendance: 21 } });
    expect(out.payHidden).toBeUndefined();
    const a = await audits("attendance.correct");
    expect(a.map((x) => [x.actor_id, x.target_id, x.details])).toEqual([["S_002", aid("S_002", YESTERDAY), "Own day: Worked the morning"]]);
    expect(JSON.parse(a[0].before)).toMatchObject({ hoursWorked: 3, rateAtAttendance: 21 });
    expect(JSON.parse(a[0].after)).toMatchObject({ hoursWorked: 4, notes: "Corrected: Worked the morning" });
  });

  it("another manager's day: accepted, with that manager's pay hidden; the audit row is not marked", async () => {
    await worked("S_008", YESTERDAY, "09:00", "12:00", 19);
    const d = await as("S_002", "rpcGetAttendanceDay", "S_008", YESTERDAY);
    expect(d).toMatchObject({ staffId: "S_008", payHidden: true, currentRate: null, paid: null, record: { rateAtAttendance: null } });
    expect(await as("S_002", "rpcCorrectAttendance", fixInput("S_008"))).toMatchObject({ payHidden: true, owedBefore: null, owedAfter: null, record: { rateAtAttendance: null, hoursWorked: 4 } });
    expect((await dayRow(aid("S_008", YESTERDAY))).rate_at_attendance).toBe(19);
    expect((await audits("attendance.correct")).map((x) => [x.actor_id, x.details])).toEqual([["S_002", "Worked the morning"]]);
  });

  it("an admin's or a payroll admin's day: refused in words for all four calls; nothing written", async () => {
    for (const target of ["S_001", "S_009", "S_006"]) {
      expect(await as("S_002", "rpcGetAttendanceDay", target, YESTERDAY)).toEqual({ refused: DAY_REFUSAL });
      expect(await as("S_002", "rpcCorrectAttendance", fixInput(target))).toEqual({ refused: DAY_REFUSAL });
      expect(await as("S_002", "rpcPreviewMissedShift", missed(target))).toEqual({ refused: DAY_REFUSAL });
      expect(await as("S_002", "rpcEnterMissedShift", missed(target))).toEqual({ refused: DAY_REFUSAL });
    }
    expect(await db.query("select * from ops.attendance")).toEqual([]);
    expect(await db.query("select * from ops.till_sessions")).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("an admin: anyone's day, their own included, never marked 'Own day: '", async () => {
    for (const target of ["S_001", "S_002", "S_006", "S_003"]) expect(await as("S_001", "rpcCorrectAttendance", fixInput(target))).toMatchObject({ created: true });
    expect((await audits("attendance.correct")).map((x) => x.details)).toEqual(["Worked the morning", "Worked the morning", "Worked the morning", "Worked the morning"]);
    expect(await as("S_001", "rpcGetAttendanceDay", "S_002", YESTERDAY)).toMatchObject({ payHidden: false, currentRate: 21 });
  });

  it("an employee and a payroll admin: refused by the router for all four calls, their own day included", async () => {
    for (const [who, role] of [["S_003", "employee"], ["S_006", "payroll_admin"]] as const) {
      const words = { refused: `FORBIDDEN: requires admin or manager, got ${role}` };
      expect(await as(who, "rpcGetAttendanceDay", who, YESTERDAY)).toEqual(words);
      expect(await as(who, "rpcCorrectAttendance", fixInput(who))).toEqual(words);
      expect(await as(who, "rpcPreviewMissedShift", missed(who))).toEqual(words);
      expect(await as(who, "rpcEnterMissedShift", missed(who))).toEqual(words);
    }
    expect(await audits()).toEqual([]);
  });

  it("the paid-day refusal names the amount only to someone who may see it: on their own day a manager sees it", async () => {
    await worked("S_002", YESTERDAY, "09:00", "13:00", 21);
    await worked("S_008", YESTERDAY, "09:00", "13:00", 19);
    await pay("S_002", 10);
    await pay("S_008", 10);
    expect((await as("S_002", "rpcGetAttendanceDay", "S_002", YESTERDAY)).blockedBy).toBe("Cannot correct: $10.00 has been paid against this day. Undo the payment first.");
    expect((await as("S_002", "rpcGetAttendanceDay", "S_002", YESTERDAY)).paid).toBe(10);
    expect(await as("S_002", "rpcCorrectAttendance", fixInput("S_002"))).toEqual({ refused: "Cannot correct: $10.00 has been paid against this day. Undo the payment first." });
    expect(await as("S_002", "rpcCorrectAttendance", fixInput("S_008"))).toEqual({ refused: "Cannot correct: this day has been paid, in part or in full. Ask an admin." });
    expect((await as("S_002", "rpcGetAttendanceDay", "S_008", YESTERDAY)).paid).toBeNull();
    // A missed shift on a paid scheduled day: the same rule.
    await owner.query("update ops.attendance set status = 'scheduled', actual_start = null, actual_end = null where staff_id in ('S_002', 'S_008')");
    expect(await as("S_002", "rpcEnterMissedShift", missed("S_002"))).toEqual({ refused: "Cannot enter: $10.00 has been paid against this day. Undo the payment first." });
    expect(await as("S_002", "rpcEnterMissedShift", missed("S_008"))).toEqual({ refused: "Cannot enter: this day has been paid, in part or in full. Ask an admin." });
    expect(await as("S_001", "rpcEnterMissedShift", missed("S_008"))).toEqual({ refused: "Cannot enter: $10.00 has been paid against this day. Undo the payment first." });
  });

  it("a missed shift: their own (pay shown, 'Own day: '), another manager's (pay hidden, not marked)", async () => {
    const own = await as("S_002", "rpcPreviewMissedShift", missed("S_002"));
    expect(own).toMatchObject({ attendance: { rateAtAttendance: 21, owed: 84 } });
    expect(own.payHidden).toBeUndefined();
    expect(await as("S_002", "rpcEnterMissedShift", missed("S_002"))).toMatchObject({ attendance: { rateAtAttendance: 21, owed: 84 }, session: { staffName: "Bram Hale" } });
    expect(await as("S_002", "rpcEnterMissedShift", missed("S_008", { company: "cstore", startTime: iso("14:00", YESTERDAY), endTime: iso("18:00", YESTERDAY), openingFloat: 250, closingCashCounted: 300, lottoReserveCounted: 500 })))
      .toMatchObject({ payHidden: true, attendance: { rateAtAttendance: null, owed: null } });
    expect((await audits("till.enter_missed")).map((x) => [x.actor_id, x.target_id, x.details])).toEqual([
      ["S_002", "VAP-20260911-S_002", "Own day: Tablet was down"],
      ["S_002", "CST-20260911-S_008", "Tablet was down"],
    ]);
  });

  it("give this shift: both people under the rule; pay per day; the audit row of the manager's own day is marked", async () => {
    await scheduled("S_002", TODAY, "16:00", "22:00");
    const out = await as("S_002", "rpcCorrectAttendance", { staffId: "S_002", date: TODAY, giveTo: "S_008", reason: "Swapped shifts" });
    expect(out).toMatchObject({ payHidden: true, given: { record: { status: "cancelled" } }, taken: { payHidden: true, record: { status: "scheduled", rateAtAttendance: null } } });
    expect(out.given.payHidden).toBeUndefined();
    expect(out.given.owedBefore).toBe(0);
    // and back: Hal's day to Bram (the take row is Bram's own day)
    const back = await as("S_002", "rpcCorrectAttendance", { staffId: "S_008", date: TODAY, giveTo: "S_002", reason: "Swapped back" });
    expect(back.taken.record.rateAtAttendance).toBe(21);
    expect((await audits()).map((x) => [x.action, x.target_id, x.details])).toEqual([
      ["attendance.give", aid("S_002"), "Own day: Swapped shifts"],
      ["attendance.take", aid("S_008"), "Swapped shifts"],
      ["attendance.give", aid("S_008"), "Swapped back"],
      ["attendance.take", aid("S_002"), "Own day: Swapped back"],
    ]);
    // never to or from an admin
    expect(await as("S_002", "rpcCorrectAttendance", { staffId: "S_008", date: TODAY, giveTo: "S_001", reason: "Swap" })).toEqual({ refused: DAY_REFUSAL });
  });

  it("the CURRENT role decides, mid-session: the manager demoted is refused by the router; a manager promoted to admin is refused to a manager", async () => {
    const t = { token: await tokenOf("S_002") };
    expect(await as(t, "rpcCorrectAttendance", fixInput("S_008"))).toMatchObject({ created: true });
    await owner.query("update ops.staff set role = 'admin' where staff_id = 'S_008'");
    expect(await as(t, "rpcCorrectAttendance", fixInput("S_008", { actualEnd: iso("12:00", YESTERDAY) }))).toEqual({ refused: DAY_REFUSAL });
    await owner.query("update ops.staff set role = 'employee' where staff_id = 'S_002'");
    expect(await as(t, "rpcCorrectAttendance", fixInput("S_002"))).toEqual({ refused: "FORBIDDEN: requires admin or manager, got employee" });
    expect(await as(t, "rpcGetAttendanceDay", "S_002", YESTERDAY)).toEqual({ refused: "FORBIDDEN: requires admin or manager, got employee" });
    // promoted to admin: an admin's own correction is not marked
    await owner.query("update ops.staff set role = 'admin' where staff_id = 'S_002'");
    expect(await as(t, "rpcCorrectAttendance", fixInput("S_002"))).toMatchObject({ created: true, owedAfter: 84 });
    expect((await audits("attendance.correct")).map((x) => [x.actor_id, x.details])).toEqual([
      ["S_002", "Worked the morning"],
      ["S_002", "Worked the morning"],
    ]);
    // the actor's id and role are the session's, never the input's
    await owner.query("update ops.staff set role = 'manager' where staff_id = 'S_002'");
    expect(await as(t, "rpcCorrectAttendance", fixInput("S_001", { role: "admin", actorId: "S_001" }))).toEqual({ refused: DAY_REFUSAL });
  });
});

// ── Part B: whose till ──────────────────────────────────────

/** A closed vape till of `staff` yesterday, with its sales row: float 100, cash 300, credit 50, debit 20, counted 400. */
async function closedTill(staff: string, company = "vape"): Promise<string> {
  const id = `${company === "vape" ? "VAP" : "CST"}-20260911-${staff}`;
  const att = aid(staff, YESTERDAY);
  await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status, hours_worked) values ($1, $2, $3, 'worked', 4) on conflict do nothing", [att, staff, YESTERDAY]);
  await owner.query(
    `insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, end_time, expected_opening, opening_float,
       closing_cash_counted, cash_left_in_till, cash_removed_at_close, expected_cash, closing_variance, variance_status)
     values ($1, $2, $3, $4, $5, 'closed', $6, $7, 100, 100, 400, 100, 300, 400, 0, 'OK')`,
    [id, att, staff, company, YESTERDAY, at("09:00", YESTERDAY), at("13:00", YESTERDAY)],
  );
  await owner.query(
    `insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, credit_card_sales, debit_card_sales, cashback_paid, hst_collected, bottle_deposit, round_off,
       misc_cash_sales, misc_credit_sales, misc_debit_sales)
     values ($1, $1, $2, $3, $4, 300, 50, 20, 0, 0, 0, 0, 0, 0, 0)`,
    [id, staff, company, YESTERDAY],
  );
  return id;
}
const tillInput = (sessionId: string, patch: Record<string, unknown> = {}) => ({
  sessionId,
  openingFloat: 100,
  closingCashCounted: 390,
  cashSales: 300,
  creditCardSales: 50,
  debitCardSales: 20,
  miscCashSales: 0,
  miscCreditSales: 0,
  miscDebitSales: 0,
  miscNotes: "",
  notes: null,
  reason: "Counted again: ten short",
  ...patch,
});
const tillRow = (id: string) => db.one<any>("select * from ops.till_sessions where session_id = $1", [id]);

describe("part B: a manager may correct a till's money figures, by the same rule of whose", () => {
  it("an employee's till: the sheet and the correction, audited as the manager with before and after", async () => {
    const id = await closedTill("S_003");
    expect(await as("S_002", "rpcGetTillCorrection", id)).toMatchObject({ session: { sessionId: id, staffName: "Cleo Marsh", closingCashCounted: 400 }, sales: { cashSales: 300, total: 370 }, canCorrect: true, handedOver: 0, reconciled: false });
    const out = await as("S_002", "rpcCorrectTillSession", tillInput(id));
    expect(out).toMatchObject({ varianceBefore: 0, varianceAfter: -10, changed: expect.arrayContaining([{ field: "closingCashCounted", before: 400, after: 390 }]) });
    expect(await tillRow(id)).toMatchObject({ closing_cash_counted: 390, closing_variance: -10 });
    const a = await audits("till.correct");
    expect(a.map((x) => [x.actor_id, x.target_id, x.details])).toEqual([["S_002", id, "Counted again: ten short"]]);
    expect(JSON.parse(a[0].before).session).toMatchObject({ closing_cash_counted: 400 });
    expect(JSON.parse(a[0].after).session).toMatchObject({ closing_cash_counted: 390 });
  });

  it("their OWN till: accepted, the audit row's details begin 'Own till: '; another manager's: accepted, not marked", async () => {
    const own = await closedTill("S_002");
    const other = await closedTill("S_008");
    expect((await as("S_002", "rpcCorrectTillSession", tillInput(own))).varianceAfter).toBe(-10);
    expect((await as("S_002", "rpcCorrectTillSession", tillInput(other))).varianceAfter).toBe(-10);
    expect((await audits("till.correct")).map((x) => [x.actor_id, x.target_id, x.details])).toEqual([
      ["S_002", own, "Own till: Counted again: ten short"],
      ["S_002", other, "Counted again: ten short"],
    ]);
  });

  it("an admin's or a payroll admin's till: refused in words to a manager, both calls; nothing written. An admin: any till, never marked", async () => {
    for (const staff of ["S_001", "S_006"]) {
      const id = await closedTill(staff);
      expect(await as("S_002", "rpcGetTillCorrection", id)).toEqual({ refused: TILL_REFUSAL });
      expect(await as("S_002", "rpcCorrectTillSession", tillInput(id))).toEqual({ refused: TILL_REFUSAL });
      expect((await tillRow(id)).closing_cash_counted).toBe(400);
    }
    expect(await audits()).toEqual([]);
    const adminOwn = await closedTill("S_009");
    expect((await as("S_009", "rpcCorrectTillSession", tillInput(adminOwn))).varianceAfter).toBe(-10);
    expect((await as("S_001", "rpcCorrectTillSession", tillInput("VAP-20260911-S_001"))).varianceAfter).toBe(-10);
    expect((await audits("till.correct")).map((x) => x.details)).toEqual(["Counted again: ten short", "Counted again: ten short"]);
  });

  it("an employee and a payroll admin: refused by the router, their own till included", async () => {
    for (const [who, role] of [["S_003", "employee"], ["S_006", "payroll_admin"]] as const) {
      const id = await closedTill(who);
      expect(await as(who, "rpcGetTillCorrection", id)).toEqual({ refused: `FORBIDDEN: requires admin or manager, got ${role}` });
      expect(await as(who, "rpcCorrectTillSession", tillInput(id))).toEqual({ refused: `FORBIDDEN: requires admin or manager, got ${role}` });
    }
    expect(await audits()).toEqual([]);
  });

  it("the handlers check the role themselves too, and the module the cashier's role", async () => {
    const id = await closedTill("S_001");
    const ctx = (role: string, staffId: string): RpcContext =>
      ({ db, session: { staffId, role, name: "x", companiesAuthorized: [] } as unknown as Session, config: async () => Config.fromRows([]), env: {}, fetch: noNetwork, now: NOW, origin: "", clientAddress: null }) as unknown as RpcContext;
    const run = (h: RpcHandler, c: RpcContext, ...a: unknown[]) => withTransaction(db, async (tx) => h({ ...c, db: tx }, ...a));
    await expect(run(rpcGetTillCorrection, ctx("payroll_admin", "S_006"), id)).rejects.toThrow("FORBIDDEN: requires admin or manager, got payroll_admin");
    await expect(run(rpcCorrectTillSession, ctx("employee", "S_003"), tillInput(id))).rejects.toThrow("FORBIDDEN: requires admin or manager, got employee");
    await expect(run(rpcCorrectTillSession, ctx("manager", "S_002"), tillInput(id))).rejects.toThrow(TILL_REFUSAL);
  });

  it("the cashier's CURRENT role decides, and a manager demoted mid-session is refused", async () => {
    const id = await closedTill("S_003");
    const t = { token: await tokenOf("S_002") };
    expect(await as(t, "rpcGetTillCorrection", id)).toMatchObject({ canCorrect: true });
    await owner.query("update ops.staff set role = 'admin' where staff_id = 'S_003'");
    expect(await as(t, "rpcGetTillCorrection", id)).toEqual({ refused: TILL_REFUSAL });
    expect(await as(t, "rpcCorrectTillSession", tillInput(id))).toEqual({ refused: TILL_REFUSAL });
    await owner.query("update ops.staff set role = 'employee' where staff_id = 'S_003'");
    await owner.query("update ops.staff set role = 'employee' where staff_id = 'S_002'");
    expect(await as(t, "rpcCorrectTillSession", tillInput(id))).toEqual({ refused: "FORBIDDEN: requires admin or manager, got employee" });
    expect(await audits()).toEqual([]);
  });

  it("everything else about a correction stays for a manager: closed tills only, the reason, the 370 days", async () => {
    const id = await closedTill("S_003");
    expect(await as("S_002", "rpcCorrectTillSession", tillInput(id, { reason: "no" }))).toEqual({ refused: "A reason is required: 3 to 300 characters." });
    await owner.query("update ops.till_sessions set status = 'open' where session_id = $1", [id]);
    expect(await as("S_002", "rpcCorrectTillSession", tillInput(id))).toEqual({ refused: "This till is still open: close it instead." });
    expect((await as("S_002", "rpcGetTillCorrection", id)).blockedBy).toBe("This till is still open: close it instead.");
    await owner.query("update ops.till_sessions set status = 'closed', date = '2025-09-01' where session_id = $1", [id]);
    expect(await as("S_002", "rpcCorrectTillSession", tillInput(id))).toEqual({ refused: "Cannot correct a till from more than 370 days ago." });
    expect(await audits()).toEqual([]);
  });

  it("commissions on the sheet: an admin sees the runs; a manager only that one covers the day (no run, week or state)", async () => {
    const id = await closedTill("S_003");
    await owner.query("insert into ops.commission_runs (run_id, week_start, week_end, staff_count, bonuses_created, total_commission_amount) values ('CR_R5', '2026-09-07', '2026-09-13', 1, 1, 987.65)");
    await owner.query("insert into ops.bonuses (bonus_id, staff_id, date, type, amount, reason, status, source_run_id) values ('B_R5', 'S_003', '2026-09-13', 'commission', 55.55, 'vape', 'pending', 'CR_R5')");
    const admin = await as("S_001", "rpcGetTillCorrection", id);
    expect(admin.commissionRunsTouched).toEqual([{ runId: "CR_R5", weekEnd: "2026-09-13", status: "approved" }]);
    expect(admin.commissionsHidden).toBeUndefined();
    const sheet = await as("S_002", "rpcGetTillCorrection", id);
    expect(sheet).toMatchObject({ commissionRunsTouched: [], commissionsHidden: true, commissionRunCovers: true, session: { staffName: "Cleo Marsh" }, sales: { total: 370 } });
    const done = await as("S_002", "rpcCorrectTillSession", tillInput(id, { cashSales: 310, closingCashCounted: 410 }));
    expect(done).toMatchObject({ commissionRunsTouched: [], commissionsHidden: true, commissionRunCovers: true, totalAfter: 380 });
    for (const answer of [sheet, done]) {
      const text = JSON.stringify(answer);
      for (const secret of ["CR_R5", "2026-09-13", "987.65", "55.55", "approved"]) expect(text, secret).not.toContain(secret);
    }
    // no run over the day: says so, to both
    await owner.query("delete from ops.bonuses");
    await owner.query("delete from ops.commission_runs");
    expect(await as("S_002", "rpcGetTillCorrection", id)).toMatchObject({ commissionsHidden: true, commissionRunCovers: false });
    // and a missed shift's answer, the same
    await owner.query("insert into ops.commission_runs (run_id, week_start, week_end) values ('CR_R5', '2026-09-07', '2026-09-13')");
    const later = { startTime: iso("14:00", YESTERDAY), endTime: iso("18:00", YESTERDAY) };
    const entered = await as("S_002", "rpcPreviewMissedShift", missed("S_005", later));
    expect(entered).toMatchObject({ commissionRunsTouched: [], commissionsHidden: true, commissionRunCovers: true });
    expect((await as("S_001", "rpcPreviewMissedShift", missed("S_005", later))).commissionRunsTouched).toEqual([{ runId: "CR_R5", weekEnd: "2026-09-13", status: "nothing proposed" }]);
  });
});

// ── Part C: commissions are hidden from a manager ───────────

describe("part C: the commission runs, rules and the paused line answer an admin and a payroll admin only", () => {
  beforeEach(async () => {
    await owner.query("insert into ops.commission_rules (rule_id, name, applies_to, staff_id, company, threshold, percentage, active) values ('CRULE_R5', 'Bram vape', 'specific_staff', 'S_002', 'vape', 4321, 6.789, true)");
    await owner.query("insert into ops.commission_runs (run_id, week_start, week_end, staff_count, bonuses_created, total_commission_amount, computed_at, computed_by) values ('CR_R5', '2026-08-31', '2026-09-06', 2, 2, 987.65, '2026-09-07T13:00:00Z', 'SYSTEM_TRIGGER')");
    await owner.query("insert into ops.bonuses (bonus_id, staff_id, date, type, amount, reason, status, source_run_id) values ('B_OWN', 'S_002', '2026-09-06', 'commission', 12.34, 'vape', 'pending', 'CR_R5')");
    await owner.query("insert into ops.bonuses (bonus_id, staff_id, date, type, amount, reason, status, source_run_id) values ('B_OTHER', 'S_003', '2026-09-06', 'commission', 55.55, 'vape', 'pending', 'CR_R5')");
  });
  const READS = ["rpcGetCommissionRuns", "rpcGetCommissionRules", "rpcGetCommissionRunPaused"];

  it("an admin and a payroll admin: answered", async () => {
    for (const who of ["S_001", "S_006"]) {
      expect((await as(who, "rpcGetCommissionRuns", 12))[0]).toMatchObject({ runId: "CR_R5", totalCommissionAmount: 987.65 });
      expect((await as(who, "rpcGetCommissionRules"))[0]).toMatchObject({ ruleId: "CRULE_R5", percentage: 6.789 });
      expect(await as(who, "rpcGetCommissionRunPaused")).toEqual({ paused: false });
    }
  });

  it("a manager: refused, in the router's words for a role it does not list (the runs keep their old prefix)", async () => {
    const t = await tokenOf("S_002");
    expect((await call("rpcGetCommissionRuns", [t, 12])).error?.message).toBe("rpcGetCommissionRuns: FORBIDDEN: requires admin or payroll_admin, got manager");
    expect((await call("rpcGetCommissionRules", [t])).error?.message).toBe("FORBIDDEN: requires admin or payroll_admin, got manager");
    expect((await call("rpcGetCommissionRunPaused", [t])).error?.message).toBe("FORBIDDEN: requires admin or payroll_admin, got manager");
    // the frozen contract still lists a manager for the two old calls: the handler refuses
    expect(contract.get("rpcGetCommissionRuns")?.roles).toContain("manager");
    expect(contract.get("rpcGetCommissionRules")?.roles).toContain("manager");
    expect(contract.get("rpcGetCommissionRunPaused")?.roles).toEqual(["admin", "payroll_admin"]);
  });

  it("an employee: refused by the router as before", async () => {
    const t = await tokenOf("S_003");
    expect((await call("rpcGetCommissionRuns", [t, 12])).error?.message).toBe("rpcGetCommissionRuns: FORBIDDEN: requires admin or manager or payroll_admin, got employee");
    expect((await call("rpcGetCommissionRules", [t])).error?.message).toBe("FORBIDDEN: requires admin or manager or payroll_admin, got employee");
    expect((await call("rpcGetCommissionRunPaused", [t])).error?.message).toBe("FORBIDDEN: requires admin or payroll_admin, got employee");
  });

  it("the handlers refuse a manager themselves (one rule: viewerCanSeePay), and no session at all", async () => {
    const handlerOf: Record<string, RpcHandler> = { rpcGetCommissionRuns, rpcGetCommissionRules, rpcGetCommissionRunPaused };
    for (const name of READS) {
      const ctx = { db, session: { staffId: "S_002", role: "manager", name: "Bram Hale", companiesAuthorized: [] } as unknown as Session, config: async () => Config.fromRows([]), env: {}, fetch: noNetwork, now: NOW } as unknown as RpcContext;
      await expect((handlerOf[name] as RpcHandler)(ctx, 12)).rejects.toThrow("FORBIDDEN: requires admin or payroll_admin, got manager");
      await expect((handlerOf[name] as RpcHandler)({ ...ctx, session: null }, 12)).rejects.toThrow("NOT_LOGGED_IN");
    }
  });

  it("the manager demoted to employee, or promoted to admin, mid-session: the current role decides", async () => {
    const t = await tokenOf("S_002");
    await owner.query("update ops.staff set role = 'admin' where staff_id = 'S_002'");
    expect((await call("rpcGetCommissionRuns", [t, 12])).ok).toBe(true);
    await owner.query("update ops.staff set role = 'manager' where staff_id = 'S_002'");
    expect((await call("rpcGetCommissionRuns", [t, 12])).ok).toBe(false);
  });

  it("nothing else a manager can call shows a commission figure or a percentage; their OWN commission stays on My Pay", async () => {
    const t = await tokenOf("S_002");
    const reads: Array<[string, unknown[]]> = [
      ["rpcGetBootstrap", []],
      ["rpcGetMe", []],
      ["rpcGetMyShiftState", []],
      ["rpcGetWeekSchedule", ["2026-09-07"]],
      ["rpcGetSalesDashboard", [{}]],
      ["rpcGetSalesByChannel", [{}]],
      ["rpcGetReconciliation", []],
      ["rpcGetStaffAdmin", []],
      ["rpcGetStaffDirectory", []],
      ["rpcGetAllStaff", []],
      ["rpcGetCashPosition", []],
      ["rpcGetOpenTillsToClose", []],
      ["rpcGetBusinesses", []],
      ["rpcGetPaymentHistory", [25]],
      ["rpcGetProposedBonuses", []],
      ["rpcGetPayrollOverview", []],
      ["rpcGetOwedSummary", ["S_003"]],
      ["rpcGetAuditLog", [{}]],
      ["rpcGetSettings", []],
    ];
    const refusedOrClean: string[] = [];
    for (const [name, args] of reads) {
      const r = await call(name, [t, ...args]);
      const text = JSON.stringify(r);
      for (const secret of ["987.65", "6.789", "4321", "55.55", "CRULE_R5", "B_OTHER"]) expect(text, `${name} ${secret}`).not.toContain(secret);
      refusedOrClean.push(`${name}:${r.ok ? "ok" : "refused"}`);
    }
    // The pay and audit reads were already refused to a manager; bonuses too.
    for (const n of ["rpcGetProposedBonuses", "rpcGetPayrollOverview", "rpcGetOwedSummary", "rpcGetAuditLog", "rpcGetSettings"]) expect(refusedOrClean).toContain(`${n}:refused`);
    // My Pay: their own pending commission is still theirs to see.
    expect(await as("S_002", "rpcGetMyOwedSummary")).toMatchObject({ staffId: "S_002", bonusesOwed: 12.34 });
  });
});
