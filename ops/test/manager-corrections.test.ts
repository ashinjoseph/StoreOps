// A manager can fix shifts (card R4, part B). The owner: "manager should be able to create or edit
// shift that is in progress, like remove a shift, replace it, or even edit previous ones based on time
// updates". rpcGetAttendanceDay, rpcCorrectAttendance (with `giveTo`: "Give this shift to…"),
// rpcPreviewMissedShift and rpcEnterMissedShift answer an admin (anyone's day) and a manager (an
// employee's day only; never their own, another manager's, a payroll admin's or an admin's). A day in
// progress can be corrected; a shift can be started "still working" with no till; a shift can be given
// to someone else.
//
// Against a real database, through the REAL router (the merged contract, real sign-ins), with invented
// people and figures; each decision with an accepting and a refusing case, by each role, with the audit
// rows.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import * as corrections from "../src/modules/attendance-corrections";
import * as payments from "../src/modules/payments";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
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
  ["S_004", "Dara Vance", null, "employee"], // no rate set
  ["S_005", "Eli Stone", 17, "employee"],
  ["S_006", "Fay Ruiz", 22, "payroll_admin"],
  ["S_008", "Hal Brook", 21, "manager"],
  ["S_009", "Ivy Lane", 30, "admin"],
];
const CONFIG: Record<string, string> = { cstore_default_opening_float: "250", vape_default_opening_float: "100", lotto_reserve_default: "500" };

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
  for (const t of ["audit_log", "payment_items", "payments", "sales", "till_sessions", "attendance", "sessions", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,'cstore,vape')", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  clock = NOW;
});

let clock = NOW;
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
const tokenOf = async (staffId: string) => (await createSession(db, staffId, Config.fromRows([]), clock)).token;
/** What the router answers `who` for `name(...args)`: the result, or the refusal's words (the router's "rpcX: " prefix dropped). */
async function as(who: string, name: string, ...args: unknown[]): Promise<any> {
  const r = await call(name, [await tokenOf(who), ...args]);
  return r.ok ? r.result : { refused: String(r.error?.message).replace(new RegExp("^" + name + ": "), "") };
}

const dayRow = (id: string) => db.maybeOne<any>("select * from ops.attendance where attendance_id = $1", [id]);
const audits = (action?: string) =>
  db.query<any>(`select actor_id, action, target_id, "before", "after", details from ops.audit_log ${action ? "where action = $1" : ""} order by seq`, action ? [action] : []);
const aid = (staff: string, day = TODAY) => `A_${day.replace(/-/g, "")}_${staff}`;

async function worked(staff: string, day: string, from: string, to: string, rate: number | null = 20) {
  await owner.query(
    `insert into ops.attendance (attendance_id, staff_id, date, scheduled_start, scheduled_end, actual_start, actual_end, hours_worked, rate_at_attendance, status, created_by, created_at)
     values ($1,$2,$3,null,null,$4,$5,$6,$7,'worked','S_001','2026-09-01T12:00:00Z')`,
    [aid(staff, day), staff, day, at(from, day), at(to, day), (at(to, day).getTime() - at(from, day).getTime()) / 3_600_000, rate],
  );
}
async function scheduled(staff: string, day: string, from: string, to: string) {
  await owner.query(
    `insert into ops.attendance (attendance_id, staff_id, date, scheduled_start, scheduled_end, hours_worked, rate_at_attendance, status, created_by, created_at)
     values ($1,$2,$3,$4,$5,0,0,'scheduled','S_002','2026-09-01T12:00:00Z')`,
    [aid(staff, day), staff, day, from, to],
  );
}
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

// ── Who may act on whose day ────────────────────────────────

describe("who: an admin anyone's day; a manager an employee's only (the four calls)", () => {
  // Card R5: a manager may now correct their own day and another manager's (manager-own-day.test.ts); never an admin's.
  const REFUSAL = "A manager cannot correct an admin's day: ask an admin.";
  const missed = (staffId: string) => ({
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
  });

  it("the contract lists all four as admin and manager, needing a session; till corrections too since card R5", () => {
    for (const n of ["rpcGetAttendanceDay", "rpcCorrectAttendance", "rpcPreviewMissedShift", "rpcEnterMissedShift"]) expect(contract.get(n)).toMatchObject({ roles: ["admin", "manager"], needs_session: true });
    for (const n of ["rpcGetTillCorrection", "rpcCorrectTillSession"]) expect(contract.get(n)).toMatchObject({ roles: ["admin", "manager"] });
  });

  it("a manager: an employee's day yes; a payroll admin's, an admin's no, in words; nothing written (their own and a manager's: card R5)", async () => {
    expect(await as("S_002", "rpcGetAttendanceDay", "S_003", YESTERDAY)).toMatchObject({ staffId: "S_003", canCorrect: true, payHidden: true });
    for (const target of ["S_006", "S_001"]) {
      expect(await as("S_002", "rpcGetAttendanceDay", target, YESTERDAY)).toEqual({ refused: REFUSAL });
      expect(await as("S_002", "rpcCorrectAttendance", fixInput(target))).toEqual({ refused: REFUSAL });
      expect(await as("S_002", "rpcPreviewMissedShift", missed(target))).toEqual({ refused: REFUSAL });
      expect(await as("S_002", "rpcEnterMissedShift", missed(target))).toEqual({ refused: REFUSAL });
    }
    expect((await db.query("select * from ops.attendance")).length).toBe(0);
    expect((await db.query("select * from ops.till_sessions")).length).toBe(0);
    expect(await audits()).toEqual([]);
    // and the employee's: accepted, audited as the manager
    expect(await as("S_002", "rpcCorrectAttendance", fixInput("S_003"))).toMatchObject({ created: true, record: { status: "worked", hoursWorked: 4 } });
    expect(await as("S_002", "rpcEnterMissedShift", missed("S_005"))).toMatchObject({ session: { staffName: "Eli Stone" }, attendanceChange: "created", payHidden: true });
    expect((await audits()).map((a) => [a.actor_id, a.action])).toEqual([
      ["S_002", "attendance.correct"],
      ["S_002", "till.enter_missed"],
    ]);
  });

  it("an admin: anyone's day, a manager's and their own included", async () => {
    for (const target of ["S_002", "S_001", "S_006", "S_003"]) expect(await as("S_001", "rpcCorrectAttendance", fixInput(target))).toMatchObject({ created: true });
    expect(await as("S_001", "rpcGetAttendanceDay", "S_002", YESTERDAY)).toMatchObject({ staffId: "S_002", payHidden: false, currentRate: 21 });
  });

  it("an employee and a payroll admin: refused by the router for all four", async () => {
    for (const [who, role] of [["S_003", "employee"], ["S_006", "payroll_admin"]]) {
      expect(await as(who as string, "rpcGetAttendanceDay", "S_003", YESTERDAY)).toEqual({ refused: `FORBIDDEN: requires admin or manager, got ${role}` });
      expect(await as(who as string, "rpcCorrectAttendance", fixInput("S_003"))).toEqual({ refused: `FORBIDDEN: requires admin or manager, got ${role}` });
      expect(await as(who as string, "rpcCorrectAttendance", { staffId: "S_003", date: YESTERDAY, giveTo: "S_005", reason: "swap" })).toEqual({ refused: `FORBIDDEN: requires admin or manager, got ${role}` });
      expect(await as(who as string, "rpcPreviewMissedShift", missed("S_003"))).toEqual({ refused: `FORBIDDEN: requires admin or manager, got ${role}` });
    }
  });

  it("the person's CURRENT role decides: an employee promoted to admin is no longer a manager's to correct", async () => {
    expect(await as("S_002", "rpcCorrectAttendance", fixInput("S_005"))).toMatchObject({ created: true });
    await owner.query("update ops.staff set role = 'admin' where staff_id = 'S_005'");
    expect(await as("S_002", "rpcCorrectAttendance", fixInput("S_005", { actualEnd: iso("14:00", YESTERDAY) }))).toEqual({ refused: REFUSAL });
    // and an actor's role is the session's, never the input's
    expect(await as("S_002", "rpcCorrectAttendance", fixInput("S_001", { role: "admin", actorId: "S_001" }))).toEqual({ refused: REFUSAL });
  });

  it("a manager is shown no rate, no amount paid and nothing owed; a paid day is refused without the amount", async () => {
    await worked("S_003", YESTERDAY, "09:00", "13:00", 20);
    const d = await as("S_002", "rpcGetAttendanceDay", "S_003", YESTERDAY);
    expect(d).toMatchObject({ payHidden: true, currentRate: null, paid: null, record: { rateAtAttendance: null, hoursWorked: 4 } });
    const fixed = await as("S_002", "rpcCorrectAttendance", fixInput("S_003", { actualEnd: iso("12:00", YESTERDAY) }));
    expect(fixed).toMatchObject({ owedBefore: null, owedAfter: null, payHidden: true, record: { rateAtAttendance: null, hoursWorked: 3 } });
    expect((await dayRow(aid("S_003", YESTERDAY))).rate_at_attendance).toBe(20); // hidden, not lost
    await withTransaction(db, (tx) => payments.payShifts(tx, { staffId: "S_003", amount: 10, actorId: "S_006" }, { config: Config.fromRows([]), env: {}, fetch: noNetwork, now: NOW }));
    expect((await as("S_002", "rpcGetAttendanceDay", "S_003", YESTERDAY)).blockedBy).toBe("Cannot correct: this day has been paid, in part or in full. Ask an admin.");
    expect(await as("S_002", "rpcCorrectAttendance", fixInput("S_003"))).toEqual({ refused: "Cannot correct: this day has been paid, in part or in full. Ask an admin." });
    expect(await as("S_001", "rpcCorrectAttendance", fixInput("S_003"))).toEqual({ refused: "Cannot correct: $10.00 has been paid against this day. Undo the payment first." });
    const preview = await as("S_002", "rpcPreviewMissedShift", { ...missed("S_005"), date: "2026-09-10", startTime: iso("09:00", "2026-09-10"), endTime: iso("13:00", "2026-09-10") });
    expect(preview).toMatchObject({ payHidden: true, attendance: { rateAtAttendance: null, owed: null, hoursWorked: 4 } });
    const adminPreview = await as("S_001", "rpcPreviewMissedShift", { ...missed("S_005"), date: "2026-09-10", startTime: iso("09:00", "2026-09-10"), endTime: iso("13:00", "2026-09-10") });
    expect(adminPreview).toMatchObject({ attendance: { rateAtAttendance: 17, owed: 68 } });
    expect(adminPreview.payHidden).toBeUndefined();
  });
});

// ── A day in progress ───────────────────────────────────────

describe("a day in progress can be corrected (decision B2)", () => {
  const open = async (staffId: string, company: string, when: Date) => (await call("rpcOpenShift", [await tokenOf(staffId), { company, openingCount: company === "cstore" ? 250 : 100 }], when)).result;
  const close = async (staffId: string, sessionId: string, when: Date) =>
    call("rpcCloseShift", [await tokenOf(staffId), { sessionId, cashSales: 0, creditCardSales: 0, debitCardSales: 0, physicalCount: 100 }], when);
  const start = (staffId: string, hhmm: string, patch: Record<string, unknown> = {}) => ({
    staffId,
    date: TODAY,
    status: "in_progress",
    scheduledStart: "",
    scheduledEnd: "",
    actualStart: iso(hhmm),
    reason: "Started before the till was opened",
    ...patch,
  });

  it("its start changes while the till stays open (by a manager); the close then completes the day from the corrected start", async () => {
    const s = await open("S_003", "vape", at("09:30"));
    clock = at("12:00");
    const d = await as("S_002", "rpcGetAttendanceDay", "S_003", TODAY);
    expect(d).toMatchObject({ canCorrect: true, tillOpen: true, record: { status: "in_progress" } });
    const out = await as("S_002", "rpcCorrectAttendance", start("S_003", "08:45", { scheduledStart: "09:00", scheduledEnd: "17:00" }));
    expect(out.record).toMatchObject({ status: "in_progress", actualStart: at("08:45").toISOString(), actualEnd: null, hoursWorked: 0, scheduledStart: "09:00", scheduledEnd: "17:00" });
    expect((await db.one<any>("select status from ops.till_sessions where session_id = $1", [s.sessionId])).status).toBe("open");
    const a = await audits("attendance.correct");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ actor_id: "S_002", target_id: aid("S_003"), details: "Started before the till was opened" });
    expect(JSON.parse(a[0].before)).toMatchObject({ status: "in_progress", actualStart: at("09:30").toISOString() });
    expect(JSON.parse(a[0].after)).toMatchObject({ status: "in_progress", actualStart: at("08:45").toISOString(), notes: "Corrected: Started before the till was opened" });
    expect((await close("S_003", s.sessionId, at("17:00"))).ok).toBe(true);
    expect(await dayRow(aid("S_003"))).toMatchObject({ status: "worked", hours_worked: 8.25, actual_start: at("08:45"), actual_end: at("17:00") });
  });

  it("the start may not be in the future, nor outside that day and its 6-hour edges; a reason is still required", async () => {
    await open("S_003", "vape", at("09:30"));
    clock = at("12:00");
    expect(await as("S_002", "rpcCorrectAttendance", start("S_003", "12:01"))).toEqual({ refused: "The start cannot be in the future." });
    expect(await as("S_002", "rpcCorrectAttendance", start("S_003", "17:59", { actualStart: iso("17:59", YESTERDAY) }))).toEqual({ refused: `The actual start must be on ${TODAY} (Toronto time), or within 6 hours of it.` });
    expect(await as("S_002", "rpcCorrectAttendance", start("S_003", "08:00", { actualStart: "" }))).toEqual({ refused: "Give the time they started." });
    expect(await as("S_002", "rpcCorrectAttendance", start("S_003", "08:00", { reason: "no" }))).toEqual({ refused: "A reason is required: 3 to 300 characters." });
    expect(await audits("attendance.correct")).toEqual([]);
  });

  it("with a till open it cannot be given an end or made 'did not work': close the till first", async () => {
    await open("S_003", "vape", at("09:30"));
    clock = at("12:00");
    expect(await as("S_002", "rpcCorrectAttendance", { ...start("S_003", "09:00"), status: "worked", actualEnd: iso("11:00") })).toEqual({ refused: "Close Cleo Marsh's till first." });
    expect(await as("S_001", "rpcCorrectAttendance", { ...start("S_003", "09:00"), status: "cancelled" })).toEqual({ refused: "Close Cleo Marsh's till first." });
    expect((await dayRow(aid("S_003"))).status).toBe("in_progress");
  });

  it("with no till open, an in-progress day can be given an end (worked) or, with no till that day at all, made 'did not work'", async () => {
    // Yesterday's in-progress day with no till (someone covering): a manager ends it.
    await as("S_001", "rpcCorrectAttendance", start("S_005", "08:00"));
    await owner.query("update ops.attendance set date = $1, attendance_id = $2, actual_start = $3 where attendance_id = $4", [YESTERDAY, aid("S_005", YESTERDAY), at("08:00", YESTERDAY), aid("S_005")]);
    const ended = await as("S_002", "rpcCorrectAttendance", { staffId: "S_005", date: YESTERDAY, status: "worked", scheduledStart: "", scheduledEnd: "", actualStart: iso("08:00", YESTERDAY), actualEnd: iso("16:30", YESTERDAY), reason: "Left at 16:30" });
    expect(ended.record).toMatchObject({ status: "worked", hoursWorked: 8.5 });
    expect((await dayRow(aid("S_005", YESTERDAY))).rate_at_attendance).toBe(17);
    // An in-progress day with a closed till that day: "did not work" is refused (rule: a till session means worked).
    const s = await open("S_003", "vape", at("09:30"));
    await close("S_003", s.sessionId, at("10:00"));
    await owner.query("update ops.attendance set status = 'in_progress', actual_end = null where attendance_id = $1", [aid("S_003")]);
    clock = at("12:00");
    expect(await as("S_002", "rpcCorrectAttendance", { ...start("S_003", "09:30"), status: "cancelled" })).toEqual({ refused: "Cleo Marsh opened a till that day: it was worked. Correct the times instead." });
  });
});

// ── "Started at HH:MM, still working" ───────────────────────

describe("'Started at HH:MM, still working' (decision B3)", () => {
  const started = (staffId: string, hhmm: string, patch: Record<string, unknown> = {}) => ({
    staffId,
    date: TODAY,
    status: "in_progress",
    scheduledStart: "",
    scheduledEnd: "",
    actualStart: iso(hhmm),
    reason: "Covering, no till",
    ...patch,
  });

  it("on today's empty cell: in progress from that time with no till; a manager then ends it", async () => {
    const out = await as("S_002", "rpcCorrectAttendance", started("S_005", "08:00"));
    expect(out).toMatchObject({ created: true, payHidden: true, record: { status: "in_progress", actualStart: at("08:00").toISOString(), actualEnd: null, hoursWorked: 0 } });
    expect(await dayRow(aid("S_005"))).toMatchObject({ status: "in_progress", created_by: "S_002", rate_at_attendance: null, hours_worked: 0 });
    const week = await as("S_002", "rpcGetWeekSchedule", "2026-09-07");
    expect(week.cells.find((c: any) => c.staffId === "S_005" && c.date === TODAY)).toMatchObject({ status: "in_progress" });
    clock = at("16:00");
    const done = await as("S_002", "rpcCorrectAttendance", { ...started("S_005", "08:00"), status: "worked", actualEnd: iso("15:30"), reason: "Left at 15:30" });
    expect(done.record).toMatchObject({ status: "worked", hoursWorked: 7.5 });
    expect((await dayRow(aid("S_005"))).rate_at_attendance).toBe(17);
    expect((await audits("attendance.correct")).map((a) => a.actor_id)).toEqual(["S_002", "S_002"]);
  });

  it("on a scheduled cell: the schedule stays; when that person later opens a till, the close completes from the started time", async () => {
    await scheduled("S_003", TODAY, "08:00", "16:00");
    clock = at("08:30");
    await as("S_001", "rpcCorrectAttendance", started("S_003", "08:00", { scheduledStart: "08:00", scheduledEnd: "16:00" }));
    const s = (await call("rpcOpenShift", [await tokenOf("S_003"), { company: "vape", openingCount: 100 }], at("10:00"))).result;
    expect(await dayRow(aid("S_003"))).toMatchObject({ status: "in_progress", actual_start: at("08:00") }); // the open keeps it
    await call("rpcCloseShift", [await tokenOf("S_003"), { sessionId: s.sessionId, cashSales: 0, creditCardSales: 0, debitCardSales: 0, physicalCount: 100 }], at("14:00"));
    expect(await dayRow(aid("S_003"))).toMatchObject({ status: "worked", hours_worked: 6, scheduled_start: "08:00" });
  });

  it("refused: an earlier day, a worked day, a cancelled day, a time in the future", async () => {
    expect(await as("S_002", "rpcCorrectAttendance", started("S_005", "08:00", { date: YESTERDAY, actualStart: iso("08:00", YESTERDAY) }))).toEqual({
      refused: "Only today's day can be started as still working: give it an end time instead.",
    });
    await worked("S_003", TODAY, "06:00", "10:00");
    expect(await as("S_002", "rpcCorrectAttendance", started("S_003", "11:00"))).toEqual({ refused: "This day is already worked: correct its times instead." });
    await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ($1, 'S_004', $2, 'cancelled')", [aid("S_004"), TODAY]);
    expect(await as("S_002", "rpcCorrectAttendance", started("S_004", "11:00"))).toEqual({ refused: "This day is marked did not work: correct its times instead." });
    expect(await as("S_002", "rpcCorrectAttendance", started("S_005", "15:01"))).toEqual({ refused: "The start cannot be in the future." });
    expect(await audits()).toEqual([]);
  });
});

// ── "Give this shift to…" ───────────────────────────────────

describe("'Give this shift to…' (decision B4)", () => {
  const give = (from: string, to: string, patch: Record<string, unknown> = {}) => ({ staffId: from, date: TODAY, giveTo: to, reason: "Swapped shifts", ...patch });

  it("a scheduled shift: A's day cancelled ('Given to B'), B's created with the same times ('Taken over from A'); two linked audit rows", async () => {
    await scheduled("S_005", TODAY, "16:00", "22:00");
    const out = await as("S_002", "rpcCorrectAttendance", give("S_005", "S_003"));
    expect(out).toMatchObject({ given: { record: { status: "cancelled" } }, taken: { created: true, record: { status: "scheduled", scheduledStart: "16:00", scheduledEnd: "22:00" } }, replacedSchedule: null, payHidden: true });
    expect(await dayRow(aid("S_005"))).toMatchObject({ status: "cancelled", scheduled_start: "16:00", scheduled_end: "22:00", actual_start: null, hours_worked: null, notes: "Given to Cleo Marsh: Swapped shifts", modified_by: "S_002" });
    expect(await dayRow(aid("S_003"))).toMatchObject({ status: "scheduled", scheduled_start: "16:00", scheduled_end: "22:00", hours_worked: 0, rate_at_attendance: 20, notes: "Taken over from Eli Stone: Swapped shifts", created_by: "S_002" });
    const a = await audits();
    expect(a.map((x) => [x.actor_id, x.action, x.target_id, x.details])).toEqual([
      ["S_002", "attendance.give", aid("S_005"), "Swapped shifts"],
      ["S_002", "attendance.take", aid("S_003"), "Swapped shifts"],
    ]);
    expect(JSON.parse(a[0].before)).toMatchObject({ status: "scheduled", staffId: "S_005" });
    expect(JSON.parse(a[0].after)).toMatchObject({ status: "cancelled", givenTo: aid("S_003") });
    expect(a[1].before).toBeNull();
    expect(JSON.parse(a[1].after)).toMatchObject({ status: "scheduled", staffId: "S_003", takenFrom: aid("S_005") });
  });

  it("a worked shift with no till (corrected in): B gets the same times and hours at B's own rate; a blank rate stays blank, never A's", async () => {
    await worked("S_003", TODAY, "06:00", "10:00", 20);
    const out = await as("S_001", "rpcCorrectAttendance", give("S_003", "S_004"));
    expect(out.taken).toMatchObject({ created: true, owedAfter: null, record: { status: "worked", hoursWorked: 4, rateAtAttendance: null, actualStart: at("06:00").toISOString(), actualEnd: at("10:00").toISOString() } });
    expect(out.given).toMatchObject({ owedBefore: 80, owedAfter: null });
    expect((await dayRow(aid("S_004"))).rate_at_attendance).toBeNull();
    expect((await payments.getOwedSummary(db, "S_003")).shiftsOwed).toBe(0);
  });

  it("an in-progress shift with no till: B is in progress from the same start", async () => {
    await as("S_001", "rpcCorrectAttendance", { staffId: "S_003", date: TODAY, status: "in_progress", scheduledStart: "", scheduledEnd: "", actualStart: iso("09:00"), reason: "Covering" });
    const out = await as("S_002", "rpcCorrectAttendance", give("S_003", "S_005"));
    expect(out.taken.record).toMatchObject({ status: "in_progress", actualStart: at("09:00").toISOString(), actualEnd: null, hoursWorked: 0 });
    expect((await dayRow(aid("S_003"))).status).toBe("cancelled");
  });

  it("B's scheduled times are replaced by A's, and the answer says what they were; a cancelled day of B's is taken over", async () => {
    await scheduled("S_005", TODAY, "16:00", "22:00");
    await scheduled("S_003", TODAY, "09:00", "13:00");
    const out = await as("S_002", "rpcCorrectAttendance", give("S_005", "S_003"));
    expect(out.replacedSchedule).toEqual({ scheduledStart: "09:00", scheduledEnd: "13:00" });
    expect(await dayRow(aid("S_003"))).toMatchObject({ status: "scheduled", scheduled_start: "16:00", scheduled_end: "22:00" });
    // and back again: Eli's day is now cancelled, so Cleo can give it back
    const back = await as("S_002", "rpcCorrectAttendance", give("S_003", "S_005", { reason: "Swapped back" }));
    expect(back.taken).toMatchObject({ created: false, record: { status: "scheduled", scheduledStart: "16:00" } });
  });

  it("refused when A had a till that day, in words that say why and what to do; nothing written", async () => {
    const s = (await call("rpcOpenShift", [await tokenOf("S_003"), { company: "vape", openingCount: 100 }], at("09:00"))).result;
    clock = NOW;
    const words =
      "Cleo Marsh opened a till that day, so its cash and sales are in Cleo Marsh's name and the shift cannot be given away. Close that till if it is open, then correct the two days: Cleo Marsh's, and Eli Stone's.";
    expect(await as("S_002", "rpcCorrectAttendance", give("S_003", "S_005"))).toEqual({ refused: words });
    await call("rpcCloseShift", [await tokenOf("S_003"), { sessionId: s.sessionId, cashSales: 0, creditCardSales: 0, debitCardSales: 0, physicalCount: 100 }], at("12:00"));
    clock = NOW;
    expect(await as("S_001", "rpcCorrectAttendance", give("S_003", "S_005"))).toEqual({ refused: words });
    expect(await dayRow(aid("S_005"))).toBeNull();
    expect(await audits("attendance.give")).toEqual([]);
  });

  it("refused: a paid day, B already worked or working, B's own till, no day to give, no reason, oneself, the manager's whose-day rule for either person", async () => {
    await worked("S_003", YESTERDAY, "09:00", "13:00", 20);
    await withTransaction(db, (tx) => payments.payShifts(tx, { staffId: "S_003", amount: 10, actorId: "S_006" }, { config: Config.fromRows([]), env: {}, fetch: noNetwork, now: NOW }));
    expect(await as("S_002", "rpcCorrectAttendance", give("S_003", "S_005", { date: YESTERDAY }))).toEqual({ refused: "Cannot correct: this day has been paid, in part or in full. Ask an admin." });
    expect(await as("S_001", "rpcCorrectAttendance", give("S_003", "S_005", { date: YESTERDAY }))).toEqual({ refused: "Cannot correct: $10.00 has been paid against this day. Undo the payment first." });

    await scheduled("S_005", TODAY, "16:00", "22:00");
    await worked("S_003", TODAY, "06:00", "10:00");
    expect(await as("S_002", "rpcCorrectAttendance", give("S_005", "S_003"))).toEqual({ refused: "Cleo Marsh already worked that day: correct the two days instead." });
    await owner.query("update ops.attendance set status = 'in_progress', actual_end = null where attendance_id = $1", [aid("S_003")]);
    expect(await as("S_002", "rpcCorrectAttendance", give("S_005", "S_003"))).toEqual({ refused: "Cleo Marsh already is working that day: correct the two days instead." });
    expect(await as("S_002", "rpcCorrectAttendance", give("S_004", "S_005"))).toEqual({ refused: "Dara Vance has no shift that day to give." });
    expect(await as("S_002", "rpcCorrectAttendance", give("S_005", "S_004", { reason: "" }))).toEqual({ refused: "A reason is required: 3 to 300 characters." });
    expect(await as("S_002", "rpcCorrectAttendance", give("S_005", "S_005"))).toEqual({ refused: "Choose someone else to take the shift." });
    // Card R5: a manager's own day and another manager's are theirs to give (manager-own-day.test.ts); an admin's and a payroll admin's are not.
    expect(await as("S_002", "rpcCorrectAttendance", give("S_005", "S_001"))).toEqual({ refused: "A manager cannot correct an admin's day: ask an admin." });
    expect(await as("S_002", "rpcCorrectAttendance", give("S_005", "S_006"))).toEqual({ refused: "A manager cannot correct an admin's day: ask an admin." });
    await scheduled("S_009", TODAY, "09:00", "17:00");
    expect(await as("S_002", "rpcCorrectAttendance", give("S_009", "S_005"))).toEqual({ refused: "A manager cannot correct an admin's day: ask an admin." });
    await owner.query("delete from ops.attendance where attendance_id = $1", [aid("S_009")]);
    // B with a till that day (a closed one, on a cancelled day)
    await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ($1, 'S_004', $2, 'cancelled')", [aid("S_004"), TODAY]);
    await owner.query("insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, end_time) values ('VAP-20260912-S_004', $1, 'S_004', 'vape', $2, 'closed', $3, $4)", [aid("S_004"), TODAY, at("06:00"), at("07:00")]);
    expect(await as("S_002", "rpcCorrectAttendance", give("S_005", "S_004"))).toEqual({ refused: "Dara Vance opened a till that day: correct the two days instead." });
    expect(await audits("attendance.give")).toEqual([]);
    // an admin may give a manager's shift to an admin
    await scheduled("S_008", TODAY, "09:00", "17:00");
    expect(await as("S_001", "rpcCorrectAttendance", give("S_008", "S_009"))).toMatchObject({ taken: { record: { status: "scheduled" } } });
  });
});

// ── Races ───────────────────────────────────────────────────

describe("at the same moment", () => {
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
  const pay = (amount: number) => (tx: any) => payments.payShifts(tx, { staffId: "S_003", amount, actorId: "S_006" }, { config: Config.fromRows([]), env: {}, fetch: noNetwork, now: NOW });

  it("a manager's correction racing a payment: the payment first, the correction waits and is refused as paid", async () => {
    await worked("S_003", YESTERDAY, "09:00", "13:00", 20);
    const [p, c] = await overlap(pay(80), (tx) => corrections.correct(tx, fixInput("S_003", { actualEnd: iso("12:00", YESTERDAY) }) as any, "S_002", NOW, "manager"));
    expect(p.status).toBe("fulfilled");
    expect(String((c as PromiseRejectedResult).reason?.message)).toBe("Cannot correct: this day has been paid, in part or in full. Ask an admin.");
    expect((await dayRow(aid("S_003", YESTERDAY))).hours_worked).toBe(4);
  });

  it("a give racing a payment of A: the give first, the payment waits and finds nothing owed", async () => {
    await worked("S_003", TODAY, "06:00", "10:00", 20);
    const [g, p] = await overlap((tx) => corrections.give(tx, { staffId: "S_003", date: TODAY, giveTo: "S_005", reason: "Swap" }, "S_002", NOW, "manager"), pay(80));
    expect(g.status).toBe("fulfilled");
    expect(String((p as PromiseRejectedResult).reason?.message)).toBe("No unpaid shifts for Cleo Marsh. Nothing to pay.");
    expect((await payments.getOwedSummary(db, "S_005")).shiftsOwed).toBe(68);
  });

  it("two gives of the same day at once: one wins, the other finds no shift to give", async () => {
    await scheduled("S_003", TODAY, "09:00", "13:00");
    const [one, two] = await overlap(
      (tx) => corrections.give(tx, { staffId: "S_003", date: TODAY, giveTo: "S_005", reason: "Swap" }, "S_002", NOW, "manager"),
      (tx) => corrections.give(tx, { staffId: "S_003", date: TODAY, giveTo: "S_004", reason: "Swap" }, "S_001", NOW, "admin"),
    );
    expect(one.status).toBe("fulfilled");
    expect(String((two as PromiseRejectedResult).reason?.message)).toBe("Cleo Marsh has no shift that day to give.");
    expect(await dayRow(aid("S_004"))).toBeNull();
  });
});
