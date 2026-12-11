// Card K9 (the owner, Dec 11; ADR-0046): a till left open past midnight does not pay the night. A day's
// hours counted from its tills stop at the end of that day's own Toronto date (00:00 Toronto on the next
// date): each till stretch is clipped to that instant before the 30-minute gap rule runs, and the day's
// end is no later than it. The till itself is not touched: it closes when a person counts the cash, and
// its end_time, sales and cash figures are that real close. A correction typed by a person is not capped.
// Nothing stored is rewritten.
//
// Against a real database, through the REAL router, with the injected clock and invented people.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
import * as attendance from "../src/modules/attendance";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

const DAY = "2026-12-10"; // a Thursday; Toronto is UTC-5 in December
const NEXT = "2026-12-11";
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00-05:00`);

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
  for (const t of ["audit_log", "payment_items", "payments", "cash_handover_items", "cash_handovers", "validation_results", "sales", "till_sessions", "attendance", "sessions", "staff", "config"])
    await owner.query(`delete from ops.${t}`);
  for (const s of [
    ["S_001", "Ada Quill", "admin"],
    ["S_002", "Ben Ortiz", "manager"],
    ["S_003", "Cleo Marsh", "employee"],
  ])
    await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,20,true,$3,'cstore,vape')", s);
  for (const [k, v] of Object.entries({ cstore_default_opening_float: "250", vape_default_opening_float: "100", lotto_reserve_default: "500" }))
    await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
});

let clock = at("08:00");
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const noNetwork = (() => Promise.reject(new Error("no network in this test"))) as unknown as typeof fetch;
const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => clock, log: () => undefined, fetch: noNetwork });
async function ok(name: string, args: unknown[], when?: Date): Promise<any> {
  if (when) clock = when;
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  const r = (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
  if (!r.ok) throw new Error(`${name} refused: ${r.error?.message}`);
  return r.result;
}
const tokenOf = async (staffId: string) => (await createSession(db, staffId, Config.fromRows([]), clock)).token;

const FIGURES = { cashSales: 100, cardTotalSales: 50, miscCashSales: 0, physicalCount: 200 };

async function open(staffId: string, company: string, when: Date): Promise<string> {
  clock = when;
  const r = await ok("rpcOpenShift", [await tokenOf(staffId), { company, openingCount: company === "cstore" ? 250 : 100 }]);
  return r.sessionId ?? r.session?.sessionId;
}
async function close(staffId: string, sessionId: string, when: Date): Promise<any> {
  clock = when;
  return ok("rpcCloseShift", [await tokenOf(staffId), { sessionId, ...FIGURES, lottoCounted: 500 }]);
}
async function day(id: string): Promise<any> {
  return owner.one<any>("select actual_start, actual_end, hours_worked::float8 as hours, status, notes from ops.attendance where attendance_id = $1", [id]);
}
async function completeAudit(id: string): Promise<any> {
  const row = await owner.one<{ after: string }>(`select "after" from ops.audit_log where action = 'attendance.complete' and target_id = $1 order by seq desc limit 1`, [id]);
  return JSON.parse(row.after);
}
const ID = "A_20261210_S_003";

describe("a till left open past midnight pays up to midnight", () => {
  it("opened 09:00, closed 08:10 the next day: 15.00h, not 23.17h; the day ends at midnight and says why", async () => {
    const s = await open("S_003", "vape", at("09:00"));
    await close("S_003", s, at("08:10", NEXT));
    const d = await day(ID);
    expect(d.status).toBe("worked");
    expect(d.hours).toBe(15);
    expect(d.actual_start.toISOString()).toBe(at("09:00").toISOString());
    expect(d.actual_end.toISOString()).toBe(at("00:00", NEXT).toISOString());
    expect(d.notes).toBe("Till closed at 08:10 on Fri Dec 11; paid hours stop at midnight: 15.00h.");
    const after = await completeAudit(ID);
    expect(after).toMatchObject({ status: "worked", hoursWorked: 15, rate: 20 });
    expect(after.cap).toEqual({ capped: true, at: at("00:00", NEXT).toISOString(), tillEnd: at("08:10", NEXT).toISOString(), hoursUncapped: 23.17 });
    // The till itself is the real close: its end is 08:10.
    const t = await owner.one<any>("select status, end_time from ops.till_sessions where session_id = $1", [s]);
    expect(t.status).toBe("closed");
    expect(t.end_time.toISOString()).toBe(at("08:10", NEXT).toISOString());
  });

  it("the same till closed at 23:59 its own day is exactly as before: 14.98h, no note, no cap in the audit row", async () => {
    const s = await open("S_003", "vape", at("09:00"));
    await close("S_003", s, at("23:59"));
    const d = await day(ID);
    expect(d.hours).toBe(14.98);
    expect(d.actual_end.toISOString()).toBe(at("23:59").toISOString());
    expect(d.notes).toBeNull();
    const after = await completeAudit(ID);
    expect(after).toEqual({ status: "worked", hoursWorked: 14.98, rate: 20 });
  });

  it("two tills with a gap over 30 minutes, the second closed the next day: the gap is taken off and the night is not paid", async () => {
    const a = await open("S_003", "cstore", at("09:00"));
    await close("S_003", a, at("13:00"));
    const b = await open("S_003", "vape", at("16:00"));
    await close("S_003", b, at("08:10", NEXT));
    const d = await day(ID);
    // 09:00 to midnight is 15h, less 13:00 to 16:00 (3h) with no till open: 12h. Uncapped it was 20.17h.
    expect(d.hours).toBe(12);
    expect(d.actual_end.toISOString()).toBe(at("00:00", NEXT).toISOString());
    expect(d.notes).toBe("Till closed at 08:10 on Fri Dec 11; paid hours stop at midnight: 12.00h.");
    expect((await completeAudit(ID)).cap.hoursUncapped).toBe(20.17);
  });

  it("a reopened day with hours kept from a correction, its later till closed the next day: kept + up to midnight", async () => {
    const a = await open("S_003", "cstore", at("09:00"));
    await close("S_003", a, at("13:00"));
    clock = at("14:30");
    await ok("rpcCorrectAttendance", [
      await tokenOf("S_001"),
      { staffId: "S_003", date: DAY, status: "worked", scheduledStart: null, scheduledEnd: null, actualStart: `${DAY}T09:00:00-05:00`, actualEnd: `${DAY}T14:00:00-05:00`, reason: "Stayed to 14:00 to count stock" },
    ]);
    const b = await open("S_003", "vape", at("16:00"));
    await close("S_003", b, at("08:10", NEXT));
    const d = await day(ID);
    // 5h kept up to 14:00, then 14:00 to midnight less 14:00 to 16:00 with no till: 8h. 13h (uncapped: 21.17h).
    expect(d.hours).toBe(13);
    expect(d.actual_end.toISOString()).toBe(at("00:00", NEXT).toISOString());
    expect(d.notes).toContain("Closed at 00:00: 5.00h kept + 8.00h from the tills opened since = 13.00h.");
    expect(d.notes.endsWith("Till closed at 08:10 on Fri Dec 11; paid hours stop at midnight: 13.00h.")).toBe(true);
    expect((await completeAudit(ID)).cap).toMatchObject({ capped: true, at: at("00:00", NEXT).toISOString(), hoursUncapped: 21.17 });
  });

  it("a manager closing someone else's till the next day: the same 15.00h", async () => {
    const s = await open("S_003", "cstore", at("09:00"));
    clock = at("08:10", NEXT);
    await ok("rpcCloseTillFor", [await tokenOf("S_002"), { sessionId: s, ...FIGURES, lottoCounted: 500, reason: "Cleo left the till open overnight" }]);
    const d = await day(ID);
    expect(d.hours).toBe(15);
    expect(d.actual_end.toISOString()).toBe(at("00:00", NEXT).toISOString());
    expect(d.notes).toBe("Till closed at 08:10 on Fri Dec 11; paid hours stop at midnight: 15.00h.");
    const row = await owner.one<any>(`select actor_id from ops.audit_log where action = 'attendance.complete' and target_id = $1`, [ID]);
    expect(row.actor_id).toBe("S_002");
  });

  it("the spring-forward day of 2027 (23 hours long): the cap is that day's real end", async () => {
    // Sunday March 14, 2027: 02:00 EST becomes 03:00 EDT. 09:00 EDT to Monday 00:00 EDT is 15 real hours.
    const s = await open("S_003", "vape", new Date("2027-03-14T09:00:00-04:00"));
    await close("S_003", s, new Date("2027-03-15T08:10:00-04:00"));
    const d = await day("A_20270314_S_003");
    expect(d.hours).toBe(15);
    expect(d.actual_end.toISOString()).toBe(new Date("2027-03-15T00:00:00-04:00").toISOString());
    expect(d.notes).toBe("Till closed at 08:10 on Mon Mar 15; paid hours stop at midnight: 15.00h.");
  });

  it("the fall-back day of 2027 (25 hours long): the cap is that day's real end", async () => {
    // Sunday November 7, 2027: 02:00 EDT becomes 01:00 EST. 09:00 EST to Monday 00:00 EST is 15 real hours;
    // a till opened at 00:30 EDT runs 24.5 real hours to that midnight.
    const s = await open("S_003", "vape", new Date("2027-11-07T00:30:00-04:00"));
    await close("S_003", s, new Date("2027-11-08T08:10:00-05:00"));
    const d = await day("A_20271107_S_003");
    expect(d.hours).toBe(24.5);
    expect(d.actual_end.toISOString()).toBe(new Date("2027-11-08T00:00:00-05:00").toISOString());
    expect(d.notes).toBe("Till closed at 08:10 on Mon Nov 8; paid hours stop at midnight: 24.50h.");
  });

  it("a till opened at 23:50 and closed at 00:20: 10 minutes, 0.17h", async () => {
    const s = await open("S_003", "vape", at("23:50"));
    await close("S_003", s, at("00:20", NEXT));
    const d = await day(ID);
    expect(d.hours).toBe(0.17);
    expect(d.actual_end.toISOString()).toBe(at("00:00", NEXT).toISOString());
    expect(d.notes).toBe("Till closed at 00:20 on Fri Dec 11; paid hours stop at midnight: 0.17h.");
  });

  it("a stretch that begins after midnight counts nothing and the day still ends at midnight", async () => {
    // A closed till of the day that starts after its midnight (an entry after the fact can make one): clipped
    // to nothing at midnight, so 13:00 to midnight is a gap and the day is the 4 hours worked.
    await owner.query(
      `insert into ops.attendance (attendance_id, staff_id, date, actual_start, hours_worked, rate_at_attendance, status, created_by, created_at)
       values ($1, 'S_003', $2, $3, 0, 0, 'in_progress', 'S_003', $3)`,
      [ID, DAY, at("09:00")],
    );
    await owner.query(
      `insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, end_time)
       values ('VAP-20261210-S_003', $1, 'S_003', 'vape', $2, 'closed', $3, $4)`,
      [ID, DAY, at("00:30", NEXT), at("01:00", NEXT)],
    );
    const a = await open("S_003", "cstore", at("09:00"));
    await close("S_003", a, at("13:00"));
    const d = await day(ID);
    expect(d.hours).toBe(4);
    expect(d.actual_end.toISOString()).toBe(at("00:00", NEXT).toISOString());
    expect(d.notes).toBe("Till closed at 01:00 on Fri Dec 11; paid hours stop at midnight: 4.00h.");
  });

  it("the till session's end_time, cash figures and sales are the same with and without the cap", async () => {
    const own = await open("S_003", "vape", at("09:00"));
    await close("S_003", own, at("17:00"));
    const late = await open("S_003", "vape", at("09:00", "2026-12-12"));
    await close("S_003", late, at("08:10", "2026-12-13"));
    const MONEY =
      "expected_opening, opening_float, opening_note, closing_cash_counted, cash_left_in_till, cash_removed_at_close, expected_cash, closing_variance, variance_status, notes, lotto_reserve_counted, lotto_topup_from_till, lotto_reserve_note, status";
    const a = await owner.one<any>(`select ${MONEY} from ops.till_sessions where session_id = $1`, [own]);
    const b = await owner.one<any>(`select ${MONEY} from ops.till_sessions where session_id = $1`, [late]);
    expect(b).toEqual(a);
    const t = await owner.one<any>("select start_time, end_time from ops.till_sessions where session_id = $1", [late]);
    expect(t.end_time.toISOString()).toBe(at("08:10", "2026-12-13").toISOString());
    const strip = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => !/(_id|date|_at|_time|^seq$|^id$)/.test(k)));
    const sa = await owner.one<any>("select * from ops.sales where session_id = $1", [own]);
    const sb = await owner.one<any>("select * from ops.sales where session_id = $1", [late]);
    expect(strip(sb)).toEqual(strip(sa));
  });

  it("a capped day opened in Correct this day and saved unchanged keeps its hours and is not refused", async () => {
    const s = await open("S_003", "vape", at("09:00"));
    await close("S_003", s, at("08:10", NEXT));
    clock = at("09:00", NEXT);
    const shown = (await ok("rpcGetAttendanceDay", [await tokenOf("S_001"), "S_003", DAY])).record;
    expect(shown.actualEnd).toBe(at("00:00", NEXT).toISOString());
    expect(shown.hoursWorked).toBe(15);
    const out = await ok("rpcCorrectAttendance", [
      await tokenOf("S_001"),
      { staffId: "S_003", date: DAY, status: "worked", scheduledStart: null, scheduledEnd: null, actualStart: `${DAY}T09:00:00-05:00`, actualEnd: `${NEXT}T00:00:00-05:00`, reason: "Looked at it, no change" },
    ]);
    expect(out.record.actualEnd).toBe(at("00:00", NEXT).toISOString());
    expect(out.record.hoursWorked).toBe(15);
  });

  it("a person's correction past midnight is not capped (rpcCorrectAttendance and rpcEditAttendanceTimes)", async () => {
    const s = await open("S_003", "vape", at("09:00"));
    await close("S_003", s, at("08:10", NEXT));
    clock = at("09:00", NEXT);
    const out = await ok("rpcCorrectAttendance", [
      await tokenOf("S_001"),
      { staffId: "S_003", date: DAY, status: "worked", scheduledStart: null, scheduledEnd: null, actualStart: `${DAY}T09:00:00-05:00`, actualEnd: `${NEXT}T01:00:00-05:00`, reason: "Stayed for the late delivery" },
    ]);
    expect(out.record.actualEnd).toBe(at("01:00", NEXT).toISOString());
    expect(out.record.hoursWorked).toBe(16);
    const edited = await ok("rpcEditAttendanceTimes", [await tokenOf("S_001"), { attendanceId: ID, actualStart: `${DAY}T09:00:00-05:00`, actualEnd: `${NEXT}T02:00:00-05:00` }]);
    expect(edited.hoursWorked).toBe(17);
    expect((await day(ID)).actual_end.toISOString()).toBe(at("02:00", NEXT).toISOString());
  });

  it("a capped day that reopens is read as counted from its tills, not as hours set by hand", async () => {
    const s = await open("S_003", "vape", at("09:00"));
    await close("S_003", s, at("08:10", NEXT));
    // Back on the day itself (only the clock can do this): a till opened that day reopens it.
    const b = await open("S_003", "cstore", at("23:00"));
    const reopen = await owner.one<{ after: string }>(`select "after" from ops.audit_log where action = 'attendance.reopen' and target_id = $1`, [ID]);
    expect(JSON.parse(reopen.after).kept).toBeNull();
    await close("S_003", b, at("23:30"));
    const d = await day(ID);
    expect(d.hours).toBe(15);
  });

  it("the cap instant is Toronto's next midnight of the row's date, whatever the process's zone", () => {
    expect(attendance.dayCap("2026-12-10")?.toISOString()).toBe("2026-12-11T05:00:00.000Z");
    expect(attendance.dayCap("2027-03-14")?.toISOString()).toBe("2027-03-15T04:00:00.000Z");
    expect(attendance.dayCap("2027-11-07")?.toISOString()).toBe("2027-11-08T05:00:00.000Z");
    expect(attendance.dayCap(null)).toBeNull();
  });
});
