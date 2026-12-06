// Card R10 (ADR-0038, "Changed (Dec 6, the owner): the correction itself flags an overpaid commission"). The
// owner: "just flag it to admin/manager when he did the correction". A till correction and a missed shift answer
// what the recalculation preview now says about the week of the day they changed, when a run covers it: an admin
// is told who was paid how much too much; a manager only that a commission changes and whether one was already
// paid (no figure, no name, no rule, no run). The audit row keeps it; the Commissions screen marks the week.
//
// Against a real database, through the REAL router (the merged contract, real sessions), with invented people
// and figures. A week is run, approved and paid; then its tills are corrected down, up and sideways, by an admin
// and by a manager (their own till too); a week with no run; a missed shift, previewed and entered; a flag that
// fails (the commission rules table taken away under it): the correction is kept and says so.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
import { FLAG_FAILED } from "../src/modules/commission-recalc";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

// Toronto is UTC-4 in September. The week under test is Monday 21 to Sunday 27 September 2026.
const WEEK = "2026-09-21";
/** Monday 28 September, 09:00 Toronto: the Monday run of that week. */
const MON = new Date("2026-09-28T13:00:00Z");
/** Wednesday 30 September, 10:00 Toronto: when the corrections happen. */
const NOW = new Date("2026-09-30T14:00:00Z");

const STAFF: Array<[string, string, number, string]> = [
  ["S_001", "Ada Quill", 25, "admin"],
  ["S_002", "Bram Hale", 21, "manager"],
  ["S_003", "Cleo Marsh", 18, "employee"],
  ["S_006", "Fay Ruiz", 22, "payroll_admin"],
];
const CONFIG: Record<string, string> = {
  cstore_default_opening_float: "250",
  vape_default_opening_float: "100",
  lotto_reserve_default: "500",
  variance_ok_threshold: "1",
  variance_minor_threshold: "30",
  cstore_card_split: "true",
  vape_card_split: "true",
};
const TABLES = ["audit_log", "payment_items", "payments", "bonuses", "commission_runs", "commission_rules", "cash_handover_items", "cash_handovers", "validation_results", "sales", "till_sessions", "attendance", "sessions", "staff", "config"];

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
  for (const t of TABLES) await owner.query(`delete from ops.${t}`);
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,'cstore,vape')", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  // CR_001 "Vape 5%": everyone, vape, 5% over $1,000.
  await owner.query(
    `insert into ops.commission_rules (rule_id, name, applies_to, company, threshold, percentage, active, effective_from, created_by, created_at, rule_type, fixed_amount)
     values ('CR_001', 'Vape 5%', 'all_staff', 'vape', 1000, 5, true, '2026-01-01', 'S_001', '2026-01-01T00:00:00Z', 'percentage', 0)`,
  );
  clock = NOW;
  sent = [];
});

// ── The router, as the page calls it, counting what it sends ──

let sent: string[] = [];
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const noNetwork = (() => Promise.reject(new Error("no network in this test"))) as unknown as typeof fetch;
/** A connection that records the text of every statement it is sent (one per round trip). */
async function counted(): Promise<Db & { close(): Promise<void> }> {
  const c = await connect(testDb.appUrl);
  return {
    query: (t, p) => (sent.push(t), c.query(t, p)),
    one: (t, p) => (sent.push(t), c.one(t, p)),
    maybeOne: (t, p) => (sent.push(t), c.maybeOne(t, p)),
    close: () => c.close(),
  } as Db & { close(): Promise<void> };
}
const router = () => createRpcRouter({ contract, handlers, openDb: counted, resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => clock, log: () => undefined, fetch: noNetwork });
async function call(name: string, args: unknown[]): Promise<{ ok: boolean; result?: any; error?: { message: string } }> {
  const res = await router()(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
}
const tokenOf = async (staffId: string) => (await createSession(db, staffId, Config.fromRows([]), clock)).token;
/** What the router answers `who` for `name(...args)`: the result, or the refusal's words. `sent` holds that call's statements only. */
async function as(who: string, name: string, ...args: unknown[]): Promise<any> {
  const token = await tokenOf(who);
  sent = [];
  const r = await call(name, [token, ...args]);
  return r.ok ? r.result : { refused: String(r.error?.message).replace(new RegExp("^" + name + ": "), "") };
}

// ── The world ─────────────────────────────────────────────────

const sid = (company: string, day: string, staffId: string) => `${company === "cstore" ? "CST" : "VAP"}-${day.replace(/-/g, "")}-${staffId}`;
/** A closed vape till written straight in, with its sales row (cash sales `cash`, card 0). */
async function till(staffId: string, day: string, cash: number): Promise<string> {
  const id = sid("vape", day, staffId);
  const att = `A_${day.replace(/-/g, "")}_${staffId}`;
  await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ($1, $2, $3, 'worked') on conflict do nothing", [att, staffId, day]);
  await owner.query(
    `insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, end_time, expected_opening, opening_float, closing_cash_counted,
       cash_left_in_till, cash_removed_at_close, expected_cash, closing_variance, variance_status)
     values ($1,$2,$3,'vape',$4,'closed',$5,$6,100,100,$7,100,$8,$7,0,'OK')`,
    [id, att, staffId, day, `${day}T13:00:00Z`, `${day}T21:00:00Z`, 100 + cash, cash],
  );
  await owner.query(
    `insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, credit_card_sales, debit_card_sales, cashback_paid, hst_collected, bottle_deposit, round_off, misc_cash_sales, misc_credit_sales, misc_debit_sales)
     values ($1,$1,$2,'vape',$3,$4,0,0,0,0,0,0,0,0,0)`,
    [id, staffId, day, cash],
  );
  return id;
}
/** The correction sheet's input for a till of `till()` with cash sales `cash`. */
const correctionOf = (id: string, cash: number, extra: Record<string, unknown> = {}) => ({
  sessionId: id,
  openingFloat: 100,
  closingCashCounted: Math.round((100 + cash) * 100) / 100,
  cashSales: cash,
  creditCardSales: 0,
  debitCardSales: 0,
  miscCashSales: 0,
  miscCreditSales: 0,
  miscDebitSales: 0,
  miscNotes: "",
  notes: null,
  reason: "Cash sales typed wrong at close",
  ...extra,
});
/** A missed vape shift for `staffId` on `day`, 10:00 to 16:00 Toronto, with cash sales `cash`. */
const missedOf = (staffId: string, day: string, cash: number, extra: Record<string, unknown> = {}) => ({
  staffId,
  company: "vape",
  date: day,
  startTime: `${day}T10:00:00-04:00`,
  endTime: `${day}T16:00:00-04:00`,
  openingFloat: 100,
  closingCashCounted: 100 + cash,
  cashSales: cash,
  creditCardSales: 0,
  debitCardSales: 0,
  miscCashSales: 0,
  miscCreditSales: 0,
  miscDebitSales: 0,
  reason: "Tablet was down",
  ...extra,
});

/** Run the week (the Monday run); approve and pay every bonus it proposed, in full. Returns the run's id and total. */
async function runApproveAndPay(): Promise<{ runId: string; total: number; bonusIds: string[] }> {
  clock = MON;
  const run = await as("S_001", "rpcRunCommissionEngine");
  clock = NOW;
  const ids: string[] = run.bonusesProposed.map((b: any) => b.bonusId);
  for (const b of run.bonusesProposed) {
    await as("S_001", "rpcApproveBonus", b.bonusId);
    await as("S_006", "rpcPayBonus", { bonusId: b.bonusId, amount: b.amount, method: "cash" });
  }
  const total = (await db.one<{ t: number }>("select total_commission_amount::float8 as t from ops.commission_runs where run_id = $1", [run.runId])).t;
  return { runId: run.runId, total, bonusIds: ids };
}
const auditOf = async (action: string) =>
  (await db.query<any>(`select actor_id, action, target_id, "after", details from ops.audit_log where action = $1 order by seq`, [action])).map((r) => ({ ...r, after: JSON.parse(r.after) }));
const salesOf = (id: string) => db.one<{ cash: number | null }>("select cash_sales::float8 as cash from ops.sales where sales_id = $1", [id]);
const OVERPAID_ADMIN = "Cleo Marsh was paid $13.27 more commission for the week of 2026-09-21 than the corrected sales give. Nothing is taken back automatically.";
const RECALC_ADMIN = "The week of 2026-09-21 needs recalculating: open Commissions.";
const OVERPAID_MANAGER = "This correction changes a commission for the week of 2026-09-21, and one was already paid: tell an admin.";
const RECALC_MANAGER = "This correction changes a commission for the week of 2026-09-21: an admin or payroll admin will recalculate it.";

/**
 * Decision 3: everything a manager receives, scanned. No commission amount (as a number or in dollars), no
 * rule, no run, no bonus, and no person's name anywhere but the till's own (the session's staffName).
 */
function expectNothingForAManager(answer: unknown, secrets: { amounts: number[]; runId: string; runTotal: number; bonusIds: string[]; names?: string[] }): void {
  const text = JSON.stringify(answer);
  for (const a of [...secrets.amounts, secrets.runTotal]) {
    expect(text, "amount " + a).not.toMatch(new RegExp("[:\\[,]" + String(a).replace(".", "\\.") + "[,}\\]]"));
    expect(text, "$" + a.toFixed(2)).not.toContain("$" + a.toFixed(2));
  }
  for (const s of ["Vape 5%", "CR_001", secrets.runId, ...secrets.bonusIds, "overpaid", "weeks", "commissionRunsTouched\":[{", "more commission", "was paid"]) expect(text, s).not.toContain(s);
  const flagText = JSON.stringify((answer as any).commissionFlag);
  for (const n of ["Ada Quill", "Bram Hale", "Cleo Marsh", "Fay Ruiz", ...(secrets.names ?? [])]) expect(flagText, n).not.toContain(n);
  expect(Object.keys((answer as any).commissionFlag ?? {})).toEqual(["words"]);
}

// ── A till corrected ──────────────────────────────────────────

describe("a till of a paid week corrected", () => {
  it("DOWN by an admin: the person and the amount paid too much, to the cent; the audit row; the week marked", async () => {
    const v = await till("S_003", "2026-09-22", 1500); // $25.00 commission
    const { runId } = await runApproveAndPay();
    // $1,234.57: 5% of $234.57 is $11.7285, $11.73 by the engine's rounding: $13.27 was paid too much.
    const res = await as("S_001", "rpcCorrectTillSession", correctionOf(v, 1234.57));
    expect(res.totalAfter).toBe(1234.57);
    expect(res.commissionRunsTouched).toEqual([{ runId, weekEnd: "2026-09-27", status: "paid" }]);
    expect(res.commissionFlag).toEqual({
      words: [OVERPAID_ADMIN],
      weeks: [{ weekStart: WEEK, overpaid: [{ staffId: "S_003", staffName: "Cleo Marsh", amount: 13.27 }], needsRecalculating: false }],
      failed: false,
    });
    // The recalculation preview says the same, by the same code.
    const p = await as("S_001", "rpcPreviewCommissionRecalc", { weekStart: WEEK });
    expect(p.totals.overpaid).toBe(13.27);
    // The audit row of the correction keeps it, with the person and the amount (the audit log is admin only).
    const [row] = await auditOf("till.correct");
    expect(row.after.commission).toEqual({ notes: ["commission: paid too much for the week of 2026-09-21"], overpaid: [{ weekStart: WEEK, staffId: "S_003", staffName: "Cleo Marsh", amount: 13.27 }] });
    expect(row.details).toBe("Cash sales typed wrong at close");
    // Nothing was created, cancelled or taken back.
    expect(await db.query<any>("select status, amount::float8 as amount from ops.bonuses order by bonus_id")).toEqual([{ status: "paid", amount: 25 }]);
  });

  it("DOWN by a manager: the no-figure line; nothing of the commission in the answer; the audit row; the Commissions screen marks the week", async () => {
    const v = await till("S_003", "2026-09-22", 1500);
    const { runId, total, bonusIds } = await runApproveAndPay();
    const res = await as("S_002", "rpcCorrectTillSession", correctionOf(v, 1234.57));
    expect(res.totalAfter).toBe(1234.57);
    expect(res).toMatchObject({ commissionsHidden: true, commissionRunCovers: true, commissionRunsTouched: [] });
    expect(res.commissionFlag).toEqual({ words: [OVERPAID_MANAGER] });
    expectNothingForAManager(res, { amounts: [25, 13.27, 11.73], runId, runTotal: total, bonusIds });
    expect(res.session.staffName).toBe("Cleo Marsh"); // the till's own cashier, as before: not tied to a commission
    // Recorded where an admin finds it even if the manager tells nobody.
    const [row] = await auditOf("till.correct");
    expect(row).toMatchObject({ actor_id: "S_002", details: "Cash sales typed wrong at close" });
    expect(row.after.commission).toEqual({ notes: ["commission: paid too much for the week of 2026-09-21"], overpaid: [{ weekStart: WEEK, staffId: "S_003", staffName: "Cleo Marsh", amount: 13.27 }] });
    // The Commissions screen: the week is marked "Sales changed since this run".
    const marks = await as("S_001", "rpcGetCommissionWeekMarks");
    expect(marks).toEqual([expect.objectContaining({ weekStart: WEEK, firstRunId: runId, salesChanged: true })]);
    // The manager is still refused the marks and the preview.
    expect((await as("S_002", "rpcGetCommissionWeekMarks")).refused).toMatch(/^FORBIDDEN/);
  });

  it("DOWN by a manager on their OWN till: the same no-figure line; their own commission is not named here", async () => {
    const v = await till("S_002", "2026-09-22", 1500);
    const { runId, total, bonusIds } = await runApproveAndPay();
    const res = await as("S_002", "rpcCorrectTillSession", correctionOf(v, 1234.57));
    expect(res.commissionFlag).toEqual({ words: [OVERPAID_MANAGER] });
    expectNothingForAManager(res, { amounts: [25, 13.27, 11.73], runId, runTotal: total, bonusIds });
    const [row] = await auditOf("till.correct");
    expect(row.details).toBe("Own till: Cash sales typed wrong at close");
    expect(row.after.commission.overpaid).toEqual([{ weekStart: WEEK, staffId: "S_002", staffName: "Bram Hale", amount: 13.27 }]);
  });

  it("UP: an admin is told the week needs recalculating (no figure); a manager the second sentence; nothing in the audit about paying too much", async () => {
    const v = await till("S_003", "2026-09-22", 1500);
    const w = await till("S_003", "2026-09-23", 0);
    const { runId, total, bonusIds } = await runApproveAndPay();
    const admin = await as("S_001", "rpcCorrectTillSession", correctionOf(v, 2100)); // $55 due, $25 paid
    expect(admin.commissionFlag).toEqual({ words: [RECALC_ADMIN], weeks: [{ weekStart: WEEK, overpaid: [], needsRecalculating: true }], failed: false });
    const manager = await as("S_002", "rpcCorrectTillSession", correctionOf(w, 100)); // $60 due now
    expect(manager.commissionFlag).toEqual({ words: [RECALC_MANAGER] });
    expectNothingForAManager(manager, { amounts: [25, 55, 60, 30, 35], runId, runTotal: total, bonusIds });
    const rows = await auditOf("till.correct");
    expect(rows.map((r) => r.after.commission)).toEqual([
      { notes: ["commission: needs recalculating for the week of 2026-09-21"], overpaid: [] },
      { notes: ["commission: needs recalculating for the week of 2026-09-21"], overpaid: [] },
    ]);
  });

  it("a correction that changes no commission: worked out, and no line; the audit row is as before", async () => {
    const v = await till("S_003", "2026-09-22", 1500);
    const lone = await till("S_002", "2026-09-22", 600); // under the threshold: no commission
    await runApproveAndPay();
    const res = await as("S_001", "rpcCorrectTillSession", correctionOf(lone, 700));
    expect(res.totalAfter).toBe(700);
    expect(res.commissionFlag).toEqual({ words: [], weeks: [], failed: false });
    expect((await as("S_002", "rpcCorrectTillSession", correctionOf(lone, 650))).commissionFlag).toEqual({ words: [] });
    for (const r of await auditOf("till.correct")) expect(r.after.commission).toBeUndefined();
    // Only the cash count corrected: no sales figure changed, so nothing is worked out at all.
    const count = await as("S_001", "rpcCorrectTillSession", correctionOf(v, 1500, { closingCashCounted: 1590 }));
    expect(count.changed.map((c: any) => c.field)).toContain("closingCashCounted");
    expect(count.commissionFlag).toBeNull();
    expect(sent.some((t) => /commission_rules|savepoint/.test(t))).toBe(false);
  });

  it("a week with no run: nothing is worked out (no statement reads the rules, no savepoint)", async () => {
    const v = await till("S_003", "2026-09-22", 1500); // never run
    const res = await as("S_001", "rpcCorrectTillSession", correctionOf(v, 1234.57));
    expect(res.totalAfter).toBe(1234.57);
    expect(res.commissionRunsTouched).toEqual([]);
    expect(res.commissionFlag).toBeNull();
    expect(sent.filter((t) => /commission_runs/.test(t))).toHaveLength(1); // runsCovering, as before card R10
    expect(sent.some((t) => /commission_rules|ops\.bonuses|savepoint/.test(t) && !/commission_runs/.test(t))).toBe(false);
    expect((await as("S_002", "rpcCorrectTillSession", correctionOf(v, 1300))).commissionFlag).toBeNull();
  });

  it("what the flag costs: the statements between the savepoint and its release", async () => {
    const v = await till("S_003", "2026-09-22", 1500);
    await runApproveAndPay();
    await as("S_001", "rpcCorrectTillSession", correctionOf(v, 1234.57));
    const from = sent.indexOf("savepoint ops_aside");
    const to = sent.indexOf("release savepoint ops_aside");
    expect(from).toBeGreaterThan(0);
    // savepoint + the recalculation preview's 9 reads (the run, the rules twice, the percentage rules, the sales
    // rows, the sales totals, the week's commissions, the people, the legacy ones) + release
    expect(to - from + 1).toBe(11);
    expect(sent.slice(from + 1, to).every((t) => /^\s*select/i.test(t))).toBe(true);
  });

  it("the flag fails (the rules table is gone): the correction is kept; an admin is told to look; a manager sees the covers line only", async () => {
    const v = await till("S_003", "2026-09-22", 1500);
    const w = await till("S_003", "2026-09-23", 400);
    await runApproveAndPay();
    await owner.query("alter table ops.commission_rules rename to commission_rules_gone");
    try {
      const admin = await as("S_001", "rpcCorrectTillSession", correctionOf(v, 1234.57));
      expect(admin.totalAfter).toBe(1234.57);
      expect(admin.commissionFlag).toEqual({ words: [FLAG_FAILED], weeks: [], failed: true });
      expect(sent).toContain("rollback to savepoint ops_aside");
      const manager = await as("S_002", "rpcCorrectTillSession", correctionOf(w, 300));
      expect(manager).toMatchObject({ commissionsHidden: true, commissionRunCovers: true, totalAfter: 300, commissionFlag: { words: [] } });
    } finally {
      await owner.query("alter table ops.commission_rules_gone rename to commission_rules");
    }
    expect((await salesOf(v)).cash).toBe(1234.57);
    expect((await salesOf(w)).cash).toBe(300);
    const rows = await auditOf("till.correct");
    expect(rows.map((r) => r.after.commission)).toEqual([
      { notes: ["commission: could not be checked"], failed: true },
      { notes: ["commission: could not be checked"], failed: true },
    ]);
  });

  it("a payroll admin cannot call the correction (the contract's roles: admin, manager)", async () => {
    const v = await till("S_003", "2026-09-22", 1500);
    expect(await as("S_006", "rpcCorrectTillSession", correctionOf(v, 1234.57))).toEqual({ refused: "FORBIDDEN: requires admin or manager, got payroll_admin" });
    expect(await as("S_006", "rpcEnterMissedShift", missedOf("S_003", "2026-09-24", 100))).toEqual({ refused: "FORBIDDEN: requires admin or manager, got payroll_admin" });
  });
});

// ── A missed shift ────────────────────────────────────────────

describe("a missed shift entered into a paid week", () => {
  it("the preview says before saving what the entry then says; each role in its words; the audit row", async () => {
    await till("S_003", "2026-09-22", 1500); // $25 paid
    const { runId, total, bonusIds } = await runApproveAndPay();
    // $400 more cash sales: $1,900, $45 due, $25 paid.
    const input = missedOf("S_003", "2026-09-23", 400);
    const adminPreview = await as("S_001", "rpcPreviewMissedShift", input);
    expect(adminPreview.commissionFlag).toEqual({ words: [RECALC_ADMIN], weeks: [{ weekStart: WEEK, overpaid: [], needsRecalculating: true }], failed: false });
    expect(sent.some((t) => /^\s*insert/i.test(t))).toBe(false); // the preview writes nothing
    const shiftLine = "This shift changes a commission for the week of 2026-09-21: an admin or payroll admin will recalculate it.";
    const managerPreview = await as("S_002", "rpcPreviewMissedShift", input);
    expect(managerPreview.commissionFlag).toEqual({ words: [shiftLine] });
    expectNothingForAManager(managerPreview, { amounts: [25, 45, 20], runId, runTotal: total, bonusIds });
    expect(await db.query("select 1 from ops.till_sessions where date = '2026-09-23'")).toEqual([]);

    const entered = await as("S_002", "rpcEnterMissedShift", input);
    expect(entered.commissionFlag).toEqual({ words: [shiftLine] });
    expectNothingForAManager(entered, { amounts: [25, 45, 20], runId, runTotal: total, bonusIds });
    const [row] = await auditOf("till.enter_missed");
    expect(row.after.commission).toEqual({ notes: ["commission: needs recalculating for the week of 2026-09-21"], overpaid: [] });
    // As the admin's preview said, now from the stored rows.
    expect((await as("S_001", "rpcPreviewCommissionRecalc", { weekStart: WEEK })).totals).toMatchObject({ proposed: 20, overpaid: 0 });
  });

  it("an admin's entry and preview agree to the cent, and a shift that changes nothing says nothing", async () => {
    await till("S_003", "2026-09-22", 1500);
    await runApproveAndPay();
    const small = missedOf("S_002", "2026-09-24", 250); // Bram under the threshold
    expect((await as("S_001", "rpcPreviewMissedShift", small)).commissionFlag).toEqual({ words: [], weeks: [], failed: false });
    expect((await as("S_001", "rpcEnterMissedShift", small)).commissionFlag).toEqual({ words: [], weeks: [], failed: false });
    const big = missedOf("S_003", "2026-09-25", 333.33); // $1,833.33: $41.67 due (5% of 833.33 = 41.6665)
    const pv = await as("S_001", "rpcPreviewMissedShift", big);
    const en = await as("S_001", "rpcEnterMissedShift", big);
    expect(pv.commissionFlag).toEqual(en.commissionFlag);
    expect(en.commissionFlag.words).toEqual([RECALC_ADMIN]);
    expect((await as("S_001", "rpcPreviewCommissionRecalc", { weekStart: WEEK })).lines[0]).toMatchObject({ now: 41.67, propose: 16.67 });
  });

  it("a shift across a week's end (Sunday evening to Monday morning) belongs to its business date's week only", async () => {
    await till("S_003", "2026-09-22", 1500);
    await runApproveAndPay();
    const late = missedOf("S_003", "2026-09-27", 500, { startTime: "2026-09-27T20:00:00-04:00", endTime: "2026-09-28T02:00:00-04:00" });
    const res = await as("S_001", "rpcEnterMissedShift", late);
    expect(res.commissionFlag.weeks.map((w: any) => w.weekStart)).toEqual([WEEK]);
  });

  it("a day no run covers: nothing is worked out", async () => {
    const res = await as("S_001", "rpcEnterMissedShift", missedOf("S_003", "2026-09-23", 400));
    expect(res.commissionFlag).toBeNull();
    expect(sent.some((t) => /commission_rules|savepoint/.test(t))).toBe(false);
  });
});
