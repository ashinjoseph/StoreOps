// Recalculating a past week's commissions after its sales changed (card R6, ADR-0038; review item A11). A NEW
// ability of the Operations app: nothing in the Apps Script app to compare with, so these tests are its
// specification. Against a real database, with invented people and figures.
//
// First the review's case end to end through the REAL router (a week run; a till of that week corrected
// through rpcCorrectTillSession; the week marked; the preview; the apply; approve; pay; the person's figures on
// Payroll and My Pay to the cent; corrected again: the adjustment; and down: "paid more"). Then every line of
// the rule (decision 3) with a percentage rule and a fixed one, each crossing its threshold both ways; a missed
// shift entered into a past week; later runs; a week with no run; the fingerprint; the races; the roles; the
// week rules; a rule that ends mid-week; a person switched off since; a blank sales figure.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import type { Session } from "../src/auth/types";
import { connect, type Db } from "../src/db/client";
import { withTransaction, type Tx } from "../src/db/tx";
import { Config, loadConfig } from "../src/lib/config";
import { parseDate } from "../src/lib/dates";
import * as bonuses from "../src/modules/bonuses";
import * as recalc from "../src/modules/commission-recalc";
import * as commissions from "../src/modules/commissions";
import * as payments from "../src/modules/payments";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { rpcGetCommissionWeekMarks, rpcPreviewCommissionRecalc, rpcRecalculateCommissionWeek } from "../src/rpc/handlers/commission-recalc";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import type { RpcContext } from "../src/rpc/types";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
// The app role cannot delete money or audit rows (by design): the rows are reset as the owner.
let owner: Db & { close(): Promise<void> };

// Toronto is UTC-4 in September. The week under test is Monday 21 to Sunday 27 September 2026.
const WEEK = "2026-09-21";
const SUNDAY = "2026-09-27";
/** Monday 28 September, 09:00 Toronto: the Monday run of that week. */
const MON = new Date("2026-09-28T13:00:00Z");
/** Wednesday 30 September, 10:00 Toronto: when the corrections and recalculations happen. */
const NOW = new Date("2026-09-30T14:00:00Z");
const LATER = new Date("2026-09-30T15:00:00Z");
const REASON = "Till of the 22nd was corrected";

const STAFF: Array<[string, string, number, string]> = [
  ["S_001", "Ada Quill", 25, "admin"],
  ["S_002", "Bram Hale", 21, "manager"],
  ["S_003", "Cleo Marsh", 18, "employee"],
  ["S_004", "Dara Vance", 17.5, "employee"],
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
  for (const t of ["audit_log", "payment_items", "payments", "bonuses", "commission_runs", "commission_rules", "cash_handover_items", "cash_handovers", "validation_results", "sales", "till_sessions", "attendance", "sessions", "staff", "config"]) {
    await owner.query(`delete from ops.${t}`);
  }
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,'cstore,vape')", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  clock = NOW;
});

// ── The router, as the page calls it ──────────────────────────

let clock = NOW;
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
/** What the router answers `who` for `name(...args)`: the result, or the refusal's words. */
async function as(who: string, name: string, ...args: unknown[]): Promise<any> {
  const r = await call(name, [await tokenOf(who), ...args]);
  return r.ok ? r.result : { refused: String(r.error?.message).replace(new RegExp("^" + name + ": "), "") };
}

// ── The handlers, called directly ─────────────────────────────

const session = (staffId: string, role: Session["role"], name = "x"): Session => ({ staffId, name, role, companiesAuthorized: ["cstore", "vape"], expiresAt: 0 });
const ADMIN = session("S_001", "admin", "Ada Quill");
const PAYROLL = session("S_006", "payroll_admin", "Fay Ruiz");
const MANAGER = session("S_002", "manager", "Bram Hale");
const EMPLOYEE = session("S_003", "employee", "Cleo Marsh");
function ctxFor(tx: Tx, who: Session | null, now: Date): RpcContext {
  return { db: tx, session: who, config: () => loadConfig(tx), env: {}, fetch: noNetwork, now };
}
async function rpc(handler: (ctx: RpcContext, ...a: unknown[]) => unknown, who: Session | null, args: unknown[], now = NOW, on: Db = db): Promise<any> {
  return withTransaction(on, async (tx) => handler(ctxFor(tx, who, now), ...args));
}
const preview = (week = WEEK, who: Session = ADMIN, now = NOW): Promise<recalc.RecalcPreview> => rpc(rpcPreviewCommissionRecalc, who, [{ weekStart: week }], now);
const apply = (p: { weekStart: string; fingerprint: string }, reason = REASON, who: Session = ADMIN, now = NOW, on: Db = db): Promise<recalc.RecalcResult> =>
  rpc(rpcRecalculateCommissionWeek, who, [{ weekStart: p.weekStart, fingerprint: p.fingerprint, reason }], now, on);
/** Preview, then apply what it showed. */
async function recalculate(week = WEEK, reason = REASON, now = NOW): Promise<recalc.RecalcResult> {
  return apply(await preview(week, ADMIN, now), reason, ADMIN, now);
}

// ── The world ─────────────────────────────────────────────────

const engineDeps = (now: Date) => ({ config: Config.fromRows([]), env: {}, fetch: noNetwork, now });
/** The engine's run of the week before `now`'s, as the Monday run makes it. */
const runLastWeek = (now = MON, force = false) => withTransaction(db, (tx) => commissions.runForPreviousWeek(tx, "S_001", force, engineDeps(now)));
const approve = (id: string, now = NOW) => withTransaction(db, (tx) => bonuses.approve(tx, id, "S_001", now));
const pay = (id: string, amount: number, now = NOW) => withTransaction(db, (tx) => payments.payBonus(tx, { bonusId: id, amount, method: "cash", actorId: "S_001" }, engineDeps(now)));
const cancelByPerson = (id: string) => withTransaction(db, (tx) => bonuses.cancel(tx, id, "S_001", "Not this week", NOW));

/** CR_001: everyone, vape, 5% over $1,000. */
const PCT = { id: "CR_001", name: "Vape 5%", company: "vape", threshold: 1000, percentage: 5 };
/** CR_002: Cleo, cstore, a $50 fee once cstore sales pass $2,000. */
const FIX = { id: "CR_002", name: "Cstore fee", staffId: "S_003", company: "cstore", threshold: 2000, type: "fixed", fixedAmount: 50 };
interface RuleSpec {
  id: string;
  name?: string;
  staffId?: string;
  company?: string;
  threshold?: number;
  percentage?: number;
  type?: string;
  fixedAmount?: number;
  from?: string;
  to?: string | null;
  active?: boolean;
}
async function addRule(r: RuleSpec): Promise<void> {
  await owner.query(
    `insert into ops.commission_rules (rule_id, name, applies_to, staff_id, company, threshold, percentage, active, effective_from, effective_to, created_by, created_at, rule_type, fixed_amount)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'S_001','2026-01-01T00:00:00Z',$11,$12)`,
    [r.id, r.name ?? r.id, r.staffId ? "specific_staff" : "all_staff", r.staffId ?? null, r.company ?? "vape", r.threshold ?? 0, r.percentage ?? 0, r.active ?? true, r.from ?? "2026-01-01", r.to ?? null, r.type ?? "percentage", r.fixedAmount ?? 0],
  );
}

const sid = (company: string, day: string, staffId: string) => `${company === "cstore" ? "CST" : "VAP"}-${day.replace(/-/g, "")}-${staffId}`;
/**
 * A closed till written straight in, with its sales row: `cash` is the cash sales (the card figures 0 unless
 * given; null is a blank figure). The session's money is consistent (a counted drawer of float + cash).
 */
async function till(staffId: string, company: string, day: string, cash: number | null, card: { credit?: number | null; debit?: number | null } = {}): Promise<string> {
  const id = sid(company, day, staffId);
  const att = `A_${day.replace(/-/g, "")}_${staffId}`;
  const float = company === "cstore" ? 250 : 100;
  await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ($1, $2, $3, 'worked') on conflict do nothing", [att, staffId, day]);
  await owner.query(
    `insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, end_time, expected_opening, opening_float, closing_cash_counted,
       cash_left_in_till, cash_removed_at_close, expected_cash, closing_variance, variance_status)
     values ($1,$2,$3,$4,$5,'closed',$6,$7,$8,$8,$9,$8,$10,$9,0,'OK')`,
    [id, att, staffId, company, day, `${day}T13:00:00Z`, `${day}T21:00:00Z`, float, float + (cash ?? 0), cash ?? 0],
  );
  await owner.query(
    `insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, credit_card_sales, debit_card_sales, cashback_paid, hst_collected, bottle_deposit, round_off, misc_cash_sales, misc_credit_sales, misc_debit_sales)
     values ($1,$1,$2,$3,$4,$5,$6,$7,0,0,0,0,$8,$9,$10)`,
    [id, staffId, company, day, cash, card.credit === undefined ? 0 : card.credit, card.debit === undefined ? 0 : card.debit, cash === null ? null : 0, cash === null ? null : 0, cash === null ? null : 0],
  );
  return id;
}
/** Change a till's cash sales straight in the table (the router's correction is used in the end-to-end case). */
const setCash = (id: string, cash: number) => owner.query("update ops.sales set cash_sales = $2 where sales_id = $1", [id, cash]);

/** The correction sheet's input for a till of `till()` with cash sales `cash`. */
function correctionOf(id: string, cash: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const float = id.startsWith("CST") ? 250 : 100;
  return {
    sessionId: id,
    openingFloat: float,
    closingCashCounted: float + cash,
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
  };
}

const weekBonuses = () =>
  db.query<any>(`select bonus_id, staff_id, company, source_rule_id, source_run_id, amount::float8 as amount, status, notes, reason, type, created_by, period_start::text as ps, period_end::text as pe, date::text as date from ops.bonuses where period_start = $1 order by created_at, source_rule_id nulls last, bonus_id`, [WEEK]);
const live = async () => (await weekBonuses()).filter((b) => b.status !== "cancelled");
const auditRows = (action?: string) =>
  db.query<any>(`select actor_id, action, target_type, target_id, "before", "after", details from ops.audit_log ${action ? "where action = $1" : ""} order by seq`, action ? [action] : []);
const runRows = () => db.query<any>("select * from ops.commission_runs order by seq");
const counts = async () => ({
  bonuses: (await db.one<{ n: number }>("select count(*)::int as n from ops.bonuses")).n,
  runs: (await db.one<{ n: number }>("select count(*)::int as n from ops.commission_runs")).n,
  audit: (await db.one<{ n: number }>("select count(*)::int as n from ops.audit_log")).n,
});
const lineOf = (p: recalc.RecalcPreview, ruleId: string, staffId = "S_003") => p.lines.find((l) => l.ruleId === ruleId && l.staffId === staffId) as recalc.RecalcLine;

// ── The review's case, end to end, through the router ─────────

describe("the review's case (A11) end to end, through the router", () => {
  it("run; correct a till; marked; preview; apply; approve; pay; Payroll and My Pay to the cent; again up (adjustment) and down (paid more)", async () => {
    await addRule(PCT);
    const v1 = await till("S_003", "vape", "2026-09-22", 1500);
    clock = MON;
    const run = await as("S_001", "rpcRunCommissionEngine");
    expect(run.bonusesProposed.map((b: any) => [b.staffId, b.ruleId, b.amount])).toEqual([["S_003", "CR_001", 25]]);
    const runId = run.runId as string;

    // Two days later the till's cash sales are corrected from $1,500 to $2,100: the commission should be $55.
    clock = NOW;
    const fixed = await as("S_001", "rpcCorrectTillSession", correctionOf(v1, 2100));
    expect(fixed.commissionRunsTouched.map((r: any) => r.runId)).toEqual([runId]);

    // The run list's mark: sales changed since this run.
    const marks = await as("S_001", "rpcGetCommissionWeekMarks");
    expect(marks).toEqual([
      expect.objectContaining({ weekStart: WEEK, weekEnd: SUNDAY, firstRunId: runId, runIds: [runId], salesChanged: true, recalculable: true, recalculatedAt: null, overpaid: 0, firstComputedAt: MON.toISOString() }),
    ]);

    // The preview, in words, with the fingerprint.
    const p = await as("S_001", "rpcPreviewCommissionRecalc", { weekStart: WEEK });
    expect(p).toMatchObject({ weekStart: WEEK, weekEnd: SUNDAY, runId, changes: 1, totals: { proposed: 55, cancelled: 25, overpaid: 0, before: 25, after: 55 } });
    expect(p.lines).toEqual([
      expect.objectContaining({ staffId: "S_003", staffName: "Cleo Marsh", ruleId: "CR_001", ruleName: "Vape 5%", company: "vape", salesNow: 2100, was: 25, now: 55, action: "replace", propose: 55, overpaid: 0 }),
    ]);
    expect(p.words).toEqual(["Cleo Marsh (Vape 5%, vape): $25.00 (proposed) is cancelled and $55.00 is proposed for approval."]);
    expect(p.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await counts()).toMatchObject({ runs: 1 }); // the preview wrote nothing

    // Apply it.
    const done = await as("S_001", "rpcRecalculateCommissionWeek", { weekStart: WEEK, reason: REASON, fingerprint: p.fingerprint });
    expect(done).toMatchObject({ applied: true, changes: 1 });
    const [old, repl] = await weekBonuses();
    expect(old).toMatchObject({ amount: 25, status: "cancelled", notes: "Cancelled: Replaced by the recalculation of 2026-09-30" });
    expect(repl).toMatchObject({ staff_id: "S_003", company: "vape", source_rule_id: "CR_001", source_run_id: runId, amount: 55, status: "proposed", type: "commission", ps: WEEK, pe: SUNDAY, date: "2026-09-30" });
    expect(repl.reason).toBe("Weekly commission: vape sales of $2100.00 over $1000.00 threshold @ 5%");
    expect(await runRows()).toHaveLength(1); // no second run row: the week is shown once

    // The audit: the ordinary rows of the bonus cancelled and proposed, and one row for the recalculation.
    const rows = await auditRows();
    const tail = rows.slice(rows.findIndex((r) => r.action === "bonus.cancelled"));
    expect(tail.map((r) => [r.action, r.target_id])).toEqual([
      ["bonus.cancelled", old.bonus_id],
      ["bonus.proposed", repl.bonus_id],
      ["commission.recalculate", runId],
    ]);
    const rec = tail[2];
    expect(rec).toMatchObject({ actor_id: "S_001", target_type: "commission_runs", details: REASON });
    expect(JSON.parse(rec.before)).toEqual({ bonuses: [{ bonusId: old.bonus_id, amount: 25, status: "proposed", paid: 0, staffId: "S_003", ruleId: "CR_001", company: "vape" }] });
    expect(JSON.parse(rec.after)).toMatchObject({ weekStart: WEEK, weekEnd: SUNDAY, cancelled: [old.bonus_id], proposed: [{ bonusId: repl.bonus_id, staffId: "S_003", ruleId: "CR_001", amount: 55, kind: "replace" }], overpaid: [] });

    // The list: no longer marked; recalculated when, by whom, why.
    const after = await as("S_006", "rpcGetCommissionWeekMarks");
    expect(after[0]).toMatchObject({ salesChanged: false, recalculatedAt: NOW.toISOString(), recalculatedBy: "S_001", recalculatedByName: "Ada Quill", recalculationReason: REASON, overpaid: 0 });

    // The new proposal is in the list to approve; approve and pay it.
    const proposed = await as("S_001", "rpcGetProposedBonuses");
    expect(proposed.map((b: any) => [b.bonusId, b.amount])).toEqual([[repl.bonus_id, 55]]);
    await as("S_001", "rpcApproveBonus", repl.bonus_id);
    expect((await as("S_006", "rpcGetOwedSummary", "S_003")).bonusesOwed).toBe(55);
    expect((await as("S_003", "rpcGetMyOwedSummary")).bonusesOwed).toBe(55);
    expect((await as("S_006", "rpcGetPayrollOverview")).find((r: any) => r.staffId === "S_003").bonusesOwed).toBe(55);
    await as("S_006", "rpcPayBonus", { bonusId: repl.bonus_id, amount: 55, method: "cash" });
    expect((await as("S_003", "rpcGetMyOwedSummary")).bonusesOwed).toBe(0);
    const paidToCleo = async () => (await as("S_003", "rpcGetPaymentHistory")).reduce((s: number, x: any) => Math.round((s + x.totalAmount) * 100) / 100, 0);
    expect(await paidToCleo()).toBe(55);

    // Corrected again, up to $2,500 ($75 due): $55 is paid, so $20 more is proposed, as an adjustment.
    clock = LATER;
    await as("S_001", "rpcCorrectTillSession", correctionOf(v1, 2500));
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0].salesChanged).toBe(true);
    const up = await as("S_001", "rpcPreviewCommissionRecalc", { weekStart: WEEK });
    expect(lineOf(up, "CR_001")).toMatchObject({ action: "adjust", was: 55, committed: 55, open: 0, now: 75, propose: 20 });
    expect(up.words).toEqual(["Cleo Marsh (Vape 5%, vape): $55.00 already paid; the corrected sales give $75.00: $20.00 more is proposed for approval."]);
    await as("S_001", "rpcRecalculateCommissionWeek", { weekStart: WEEK, reason: "Corrected again", fingerprint: up.fingerprint });
    const adj = (await live()).find((b) => b.status === "proposed");
    expect(adj).toMatchObject({ amount: 20, source_rule_id: "CR_001", source_run_id: runId, notes: "Adjustment: week of 2026-09-21 recalculated after its sales changed; $55.00 already paid" });
    await as("S_001", "rpcApproveBonus", adj.bonus_id);
    expect((await as("S_003", "rpcGetMyOwedSummary")).bonusesOwed).toBe(20);
    await as("S_001", "rpcPayBonus", { bonusId: adj.bonus_id, amount: 20, method: "cash" });
    expect(await paidToCleo()).toBe(75);
    expect((await as("S_006", "rpcGetPayrollOverview")).find((r: any) => r.staffId === "S_003").bonusesOwed).toBe(0);

    // And down, to $1,800 ($40 due): $75 was paid. Nothing is created and nothing taken back; the figure is kept.
    clock = new Date("2026-09-30T16:00:00Z");
    await as("S_001", "rpcCorrectTillSession", correctionOf(v1, 1800));
    const down = await as("S_001", "rpcPreviewCommissionRecalc", { weekStart: WEEK });
    expect(lineOf(down, "CR_001")).toMatchObject({ action: "overpaid", was: 75, now: 40, propose: 0, overpaid: 35, cancel: [] });
    expect(down.words).toEqual(["Cleo Marsh was paid $35.00 more than the corrected sales give. Nothing is taken back automatically."]);
    const before = await counts();
    const res = await as("S_001", "rpcRecalculateCommissionWeek", { weekStart: WEEK, reason: "Corrected down", fingerprint: down.fingerprint });
    expect(res.totals).toMatchObject({ proposed: 0, cancelled: 0, overpaid: 35 });
    expect(await counts()).toEqual({ ...before, audit: before.audit + 1 }); // one audit row, no bonus
    expect((await live()).map((b) => [b.amount, b.status])).toEqual([[55, "paid"], [20, "paid"]]);
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0]).toMatchObject({ overpaid: 35, salesChanged: false, recalculationReason: "Corrected down" });
    expect(await paidToCleo()).toBe(75);
  });
});

// ── Decision 3, line by line, a percentage rule and a fixed one ──

describe("what a recalculation does with each difference (decision 3)", () => {
  beforeEach(async () => {
    await addRule(PCT);
    await addRule(FIX);
  });
  /** Cleo's vape till (for CR_001) and cstore till (for CR_002) on the 22nd, then the Monday run. */
  async function week(vape: number, cstore: number): Promise<{ v: string; c: string; runId: string }> {
    const v = await till("S_003", "vape", "2026-09-22", vape);
    const c = await till("S_003", "cstore", "2026-09-22", cstore);
    const r = await runLastWeek();
    return { v, c, runId: (r as commissions.RunDone).runId };
  }
  const bonusOf = async (rule: string) => (await live()).find((b) => b.source_rule_id === rule);

  it("no bonus, the rule now gives an amount (crossing the threshold upward): a new proposed one", async () => {
    const { v, c, runId } = await week(900, 1800);
    expect(await live()).toEqual([]);
    await setCash(v, 1500);
    await setCash(c, 2500);
    const p = await preview();
    expect([lineOf(p, "CR_001"), lineOf(p, "CR_002")].map((l) => [l.action, l.was, l.now, l.propose])).toEqual([["new", 0, 25, 25], ["new", 0, 50, 50]]);
    expect(p.words).toEqual([
      "Cleo Marsh (Vape 5%, vape): nothing was proposed; the corrected sales give $25.00: proposed for approval.",
      "Cleo Marsh (Cstore fee, cstore): nothing was proposed; the corrected sales give $50.00: proposed for approval.",
    ]);
    await apply(p);
    expect((await live()).map((b) => [b.source_rule_id, b.amount, b.status, b.source_run_id, b.notes])).toEqual([
      ["CR_001", 25, "proposed", runId, "Proposed by the recalculation of 2026-09-30"],
      ["CR_002", 50, "proposed", runId, "Proposed by the recalculation of 2026-09-30"],
    ]);
    expect((await bonusOf("CR_002")).reason).toBe("Weekly fixed amount: Cstore fee (cstore sales of $2500.00 over $2000.00 threshold)");
  });

  it("a proposed bonus with a different amount: cancelled, and a new proposed one (percentage: more sales; fixed: the fee was raised)", async () => {
    const { v } = await week(1500, 2500);
    const oldP = (await bonusOf("CR_001")).bonus_id;
    const oldF = (await bonusOf("CR_002")).bonus_id;
    await setCash(v, 2100);
    await owner.query("update ops.commission_rules set fixed_amount = 60 where rule_id = 'CR_002'");
    const p = await preview();
    expect([lineOf(p, "CR_001"), lineOf(p, "CR_002")].map((l) => [l.action, l.was, l.now, l.propose, l.cancel])).toEqual([["replace", 25, 55, 55, [oldP]], ["replace", 50, 60, 60, [oldF]]]);
    await apply(p);
    const all = await weekBonuses();
    expect(all.filter((b) => b.status === "cancelled").map((b) => [b.bonus_id, b.notes])).toEqual([[oldP, "Cancelled: Replaced by the recalculation of 2026-09-30"], [oldF, "Cancelled: Replaced by the recalculation of 2026-09-30"]]);
    expect((await live()).map((b) => [b.source_rule_id, b.amount, b.status, b.notes])).toEqual([
      ["CR_001", 55, "proposed", `Replaces ${oldP} (recalculation of 2026-09-30)`],
      ["CR_002", 60, "proposed", `Replaces ${oldF} (recalculation of 2026-09-30)`],
    ]);
  });

  it("a proposed bonus, and now nothing (crossing the threshold downward): cancelled only", async () => {
    const { v, c } = await week(1500, 2500);
    await setCash(v, 900);
    await setCash(c, 1800);
    const p = await preview();
    expect([lineOf(p, "CR_001"), lineOf(p, "CR_002")].map((l) => [l.action, l.was, l.now, l.propose])).toEqual([["cancel", 25, 0, 0], ["cancel", 50, 0, 0]]);
    expect(p.words[0]).toBe("Cleo Marsh (Vape 5%, vape): $25.00 (proposed) is cancelled: the corrected sales give nothing.");
    await apply(p);
    expect(await live()).toEqual([]);
    expect((await weekBonuses()).map((b) => b.notes)).toEqual(["Cancelled: Cancelled by the recalculation of 2026-09-30", "Cancelled: Cancelled by the recalculation of 2026-09-30"]);
  });

  it("an approved (pending) bonus with a different amount: cancelled and re-PROPOSED, so a person approves the new amount; now nothing: cancelled", async () => {
    const { v, c } = await week(1500, 2500);
    await approve((await bonusOf("CR_001")).bonus_id);
    await approve((await bonusOf("CR_002")).bonus_id);
    await setCash(v, 2100);
    await setCash(c, 1800);
    const p = await preview();
    expect([lineOf(p, "CR_001"), lineOf(p, "CR_002")].map((l) => [l.action, l.was, l.now])).toEqual([["replace", 25, 55], ["cancel", 50, 0]]);
    expect(p.words).toEqual([
      "Cleo Marsh (Vape 5%, vape): $25.00 (approved, not paid) is cancelled and $55.00 is proposed for approval.",
      "Cleo Marsh (Cstore fee, cstore): $50.00 (approved, not paid) is cancelled: the corrected sales give nothing.",
    ]);
    await apply(p);
    expect((await live()).map((b) => [b.source_rule_id, b.amount, b.status])).toEqual([["CR_001", 55, "proposed"]]);
    expect((await payments.getOwedSummary(db, "S_003")).bonusesOwed).toBe(0); // nothing payable until approved
  });

  it("a paid bonus, the rule now gives more: a proposed bonus for the difference only, its note saying what was paid", async () => {
    const { v } = await week(1500, 2500);
    for (const r of ["CR_001", "CR_002"]) {
      const b = await bonusOf(r);
      await approve(b.bonus_id);
      await pay(b.bonus_id, b.amount);
    }
    await setCash(v, 2100);
    await owner.query("update ops.commission_rules set fixed_amount = 60 where rule_id = 'CR_002'");
    const p = await preview();
    expect([lineOf(p, "CR_001"), lineOf(p, "CR_002")].map((l) => [l.action, l.committed, l.now, l.propose])).toEqual([["adjust", 25, 55, 30], ["adjust", 50, 60, 10]]);
    await apply(p);
    const made = (await live()).filter((b) => b.status === "proposed");
    expect(made.map((b) => [b.source_rule_id, b.amount, b.notes])).toEqual([
      ["CR_001", 30, "Adjustment: week of 2026-09-21 recalculated after its sales changed; $25.00 already paid"],
      ["CR_002", 10, "Adjustment: week of 2026-09-21 recalculated after its sales changed; $50.00 already paid"],
    ]);
    expect(made[0].reason).toBe("Adjustment: Weekly commission: vape sales of $2100.00 over $1000.00 threshold @ 5% ($25.00 already paid)");
    // The paid ones are untouched: never changed in place.
    expect((await live()).filter((b) => b.status === "paid").map((b) => [b.source_rule_id, b.amount])).toEqual([["CR_001", 25], ["CR_002", 50]]);
  });

  it("a paid bonus, the rule now gives less or nothing: nothing created, nothing taken back, said in words and kept", async () => {
    const { v, c } = await week(2100, 2500);
    for (const r of ["CR_001", "CR_002"]) {
      const b = await bonusOf(r);
      await approve(b.bonus_id);
      await pay(b.bonus_id, b.amount);
    }
    await setCash(v, 1500); // $55 paid, $25 due
    await setCash(c, 1800); // $50 paid, nothing due
    const p = await preview();
    expect([lineOf(p, "CR_001"), lineOf(p, "CR_002")].map((l) => [l.action, l.now, l.overpaid])).toEqual([["overpaid", 25, 30], ["overpaid", 0, 50]]);
    expect(p.words).toEqual([
      "Cleo Marsh was paid $30.00 more than the corrected sales give. Nothing is taken back automatically.",
      "Cleo Marsh was paid $50.00 more than the corrected sales give. Nothing is taken back automatically.",
    ]);
    expect(p.totals.overpaid).toBe(80);
    const before = await counts();
    const res = await apply(p);
    expect(res.proposedBonusIds).toEqual([]);
    expect((await counts()).bonuses).toBe(before.bonuses);
    expect((await live()).every((b) => b.status === "paid" && b.amount > 0)).toBe(true); // no negative bonus
    expect(JSON.parse((await auditRows("commission.recalculate"))[0].after).overpaid).toEqual([
      { staffId: "S_003", staffName: "Cleo Marsh", ruleId: "CR_001", company: "vape", amount: 30 },
      { staffId: "S_003", staffName: "Cleo Marsh", ruleId: "CR_002", company: "cstore", amount: 50 },
    ]);
  });

  it("a cancelled bonus is not an existing one: a person had cancelled it, the rule gives an amount, it is proposed again and the preview says so", async () => {
    await week(1500, 2500);
    await cancelByPerson((await bonusOf("CR_001")).bonus_id);
    await cancelByPerson((await bonusOf("CR_002")).bonus_id);
    const p = await preview();
    expect([lineOf(p, "CR_001"), lineOf(p, "CR_002")].map((l) => [l.action, l.personCancelled, l.propose])).toEqual([["new", true, 25], ["new", true, 50]]);
    expect(p.words[0]).toBe("Cleo Marsh (Vape 5%, vape): nothing was proposed; the corrected sales give $25.00: proposed for approval. A person had cancelled the earlier one ($25.00).");
    await apply(p);
    expect((await live()).map((b) => [b.source_rule_id, b.amount, b.status])).toEqual([["CR_001", 25, "proposed"], ["CR_002", 50, "proposed"]]);
    // One the recalculation itself cancelled is not "a person had cancelled it".
    await setCash(sid("vape", "2026-09-22", "S_003"), 2100);
    const again = await preview();
    expect(lineOf(again, "CR_001")).toMatchObject({ action: "replace", personCancelled: false });
  });

  it("the same amount: nothing changes, the preview says 'no change', and the apply is refused writing nothing", async () => {
    const { v } = await week(1500, 2500);
    await setCash(v, 1500.004); // the same, to the cent
    const p = await preview();
    expect(p.changes).toBe(0);
    expect(p.lines.map((l) => l.words)).toEqual(["Cleo Marsh (Vape 5%, vape): $25.00, no change.", "Cleo Marsh (Cstore fee, cstore): $50.00, no change."]);
    const before = await counts();
    await expect(apply(p)).rejects.toThrow(recalc.NOTHING);
    expect(await counts()).toEqual(before);
  });

  it("money is rounded as the engine rounds it, at every write", async () => {
    const { v } = await week(1500, 1000);
    await setCash(v, 1333.33); // 5% of 333.33 = 16.6665 → 16.67
    const p = await preview();
    expect(lineOf(p, "CR_001")).toMatchObject({ now: 16.67, propose: 16.67 });
    await apply(p);
    expect((await live()).map((b) => b.amount)).toEqual([16.67]);
  });

  it("an approved bonus already part paid counts as paid (money went out against it): never cancelled, the rest is an adjustment", async () => {
    const { v } = await week(1500, 1000);
    const b = await bonusOf("CR_001");
    await approve(b.bonus_id);
    await pay(b.bonus_id, 10); // $10 of $25
    await setCash(v, 2100);
    const p = await preview();
    expect(lineOf(p, "CR_001")).toMatchObject({ action: "adjust", committed: 25, open: 0, now: 55, propose: 30, cancel: [] });
    await apply(p);
    expect((await live()).map((x) => [x.amount, x.status])).toEqual([[25, "pending"], [30, "proposed"]]);
  });
});

// ── A legacy bonus (no rule recorded) ─────────────────────────

describe("a legacy commission with no rule recorded", () => {
  it("is never touched, and blocks every percentage rule of that person and till, as the engine's guard does; a fee still pays", async () => {
    await addRule(PCT);
    await addRule({ id: "CR_003", name: "Vape fee", staffId: "S_003", company: "vape", type: "fixed", fixedAmount: 15 });
    const v = await till("S_003", "vape", "2026-09-22", 1500);
    await owner.query("insert into ops.commission_runs (run_id, week_start, week_end, computed_at, computed_by) values ('CRN_OLD', $1, $2, $3, 'S_001')", [WEEK, SUNDAY, MON]);
    await owner.query(
      `insert into ops.bonuses (bonus_id, staff_id, date, type, amount, reason, status, period_start, period_end, company, source_run_id, created_by, created_at, source_rule_id)
       values ('B_LEGACY', 'S_003', '2026-09-28', 'commission', 40, 'legacy', 'proposed', $1, $2, 'vape', 'CRN_OLD', 'S_001', $3, null)`,
      [WEEK, SUNDAY, MON],
    );
    await setCash(v, 2100);
    const p = await preview();
    expect(p.lines.map((l) => [l.ruleId, l.action, l.now])).toEqual([["CR_003", "new", 15]]);
    await apply(p);
    expect((await weekBonuses()).find((b) => b.bonus_id === "B_LEGACY")).toMatchObject({ status: "proposed", amount: 40, notes: null });
  });
});

// ── A missed shift entered into a past week ───────────────────

describe("a missed shift entered into a past week", () => {
  it("marks the week, and the recalculation proposes what the shift's sales earn", async () => {
    await addRule(PCT);
    await till("S_003", "vape", "2026-09-22", 1500);
    clock = MON;
    await as("S_001", "rpcRunCommissionEngine");
    clock = NOW;
    const entered = await as("S_001", "rpcEnterMissedShift", {
      staffId: "S_004",
      company: "vape",
      date: "2026-09-23",
      startTime: "2026-09-23T09:00:00-04:00",
      endTime: "2026-09-23T17:00:00-04:00",
      openingFloat: 100,
      closingCashCounted: 1700,
      cashSales: 1600,
      creditCardSales: 0,
      debitCardSales: 0,
      miscCashSales: 0,
      miscCreditSales: 0,
      miscDebitSales: 0,
      miscNotes: "",
      notes: null,
      reason: "The tablet was down",
    });
    expect(entered.commissionRunsTouched).toHaveLength(1);
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0].salesChanged).toBe(true);
    const p = await as("S_006", "rpcPreviewCommissionRecalc", { weekStart: WEEK });
    expect(p.lines.map((l: any) => [l.staffId, l.action, l.now])).toEqual([["S_003", "none", 25], ["S_004", "new", 30]]);
    await as("S_006", "rpcRecalculateCommissionWeek", { weekStart: WEEK, reason: "Dara's missed shift", fingerprint: p.fingerprint });
    expect((await live()).map((b) => [b.staff_id, b.amount, b.status])).toEqual([["S_003", 25, "proposed"], ["S_004", 30, "proposed"]]);
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0]).toMatchObject({ salesChanged: false, recalculatedByName: "Fay Ruiz" });
  });
});

// ── Later runs ────────────────────────────────────────────────

describe("a later Monday run and a forced run after a recalculation", () => {
  it("propose no duplicate (an adjustment and a replacement count as the rule's bonus) and skip nothing they should not", async () => {
    await addRule(PCT);
    await addRule(FIX);
    const v = await till("S_003", "vape", "2026-09-22", 1500);
    const c = await till("S_003", "cstore", "2026-09-22", 2500);
    await till("S_004", "vape", "2026-09-29", 1200); // next week's sales
    await runLastWeek();
    const fee = (await live()).find((b) => b.source_rule_id === "CR_002");
    await approve(fee.bonus_id);
    await pay(fee.bonus_id, 50);
    await setCash(v, 2100); // replace 25 by 55
    await owner.query("update ops.commission_rules set fixed_amount = 60 where rule_id = 'CR_002'"); // adjust +10
    await setCash(c, 2600);
    await recalculate();
    const afterRecalc = (await live()).map((b) => [b.source_rule_id, b.amount, b.status]);
    expect(afterRecalc).toEqual([["CR_002", 50, "paid"], ["CR_001", 55, "proposed"], ["CR_002", 10, "proposed"]]);

    // A forced run of the same week proposes nothing more: every rule already has its bonus.
    const forced = (await runLastWeek(new Date("2026-09-30T18:00:00Z"), true)) as commissions.RunDone;
    expect(forced.bonusesProposed).toEqual([]);
    expect((await live()).map((b) => [b.source_rule_id, b.amount, b.status])).toEqual(afterRecalc);
    // A rule added since, for someone with no bonus that week, is still proposed: nothing it should pay is skipped.
    await addRule({ id: "CR_004", name: "Dara fee", staffId: "S_004", company: "vape", type: "fixed", fixedAmount: 20 });
    const forced2 = (await runLastWeek(new Date("2026-09-30T19:00:00Z"), true)) as commissions.RunDone;
    expect(forced2.bonusesProposed.map((b) => [b.staffId, b.ruleId, b.amount])).toEqual([["S_004", "CR_004", 20]]);
    // The recalculation agrees: nothing left to change for that week.
    expect((await preview()).changes).toBe(0);

    // The next Monday's run is the next week's own, and pays what that week earns.
    const next = (await runLastWeek(new Date("2026-10-05T13:00:00Z"))) as commissions.RunDone;
    expect(next.weekStart.toISOString()).toBe(parseDate("2026-09-28")!.toISOString());
    expect(next.bonusesProposed.map((b) => [b.staffId, b.ruleId, b.amount])).toEqual([["S_004", "CR_001", 10], ["S_004", "CR_004", 20]]);
  });
});

// ── A week that never had a run ───────────────────────────────

describe("a week that never had a run", () => {
  it("is refused, in words, writing nothing: the first calculation of a week is the run's", async () => {
    await addRule(PCT);
    await till("S_003", "vape", "2026-09-22", 1500);
    const before = await counts();
    await expect(preview()).rejects.toThrow("This week has no run: use Run.");
    await expect(apply({ weekStart: WEEK, fingerprint: "x".repeat(64) })).rejects.toThrow("This week has no run: use Run.");
    expect(await counts()).toEqual(before);
  });
});

// ── The fingerprint ───────────────────────────────────────────

describe("the fingerprint: apply only what the preview showed", () => {
  beforeEach(async () => {
    await addRule(PCT);
    await till("S_003", "vape", "2026-09-22", 1500);
    await till("S_004", "vape", "2026-09-23", 1100);
    await runLastWeek();
    await setCash(sid("vape", "2026-09-22", "S_003"), 2100);
  });
  const refusedWritingNothing = async (p: { weekStart: string; fingerprint: string }) => {
    const before = await counts();
    await expect(apply(p)).rejects.toThrow("Something changed since you looked: look again.");
    expect(await counts()).toEqual(before);
  };

  it("is the same for the same inputs, whenever asked", async () => {
    expect((await preview()).fingerprint).toBe((await preview(WEEK, PAYROLL, LATER)).fingerprint);
  });
  it("a sale changed since the preview: refused", async () => {
    const p = await preview();
    await setCash(sid("vape", "2026-09-23", "S_004"), 1150);
    await refusedWritingNothing(p);
  });
  it("a blank figure where there was a 0: a different input, refused (blank is not zero)", async () => {
    const p = await preview();
    await owner.query("update ops.sales set debit_card_sales = null where sales_id = $1", [sid("vape", "2026-09-23", "S_004")]);
    await refusedWritingNothing(p);
    const q = await preview();
    await owner.query("update ops.sales set misc_cash_sales = null where sales_id = $1", [sid("vape", "2026-09-23", "S_004")]); // read as 0 by the records
    await refusedWritingNothing(q);
  });
  it("a rule changed since: refused", async () => {
    const p = await preview();
    await owner.query("update ops.commission_rules set percentage = 6 where rule_id = 'CR_001'");
    await refusedWritingNothing(p);
  });
  it("a bonus approved since: refused", async () => {
    const p = await preview();
    await approve((await live())[0].bonus_id);
    await refusedWritingNothing(p);
  });
  it("a person switched off since: refused", async () => {
    const p = await preview();
    await owner.query("update ops.staff set active = false where staff_id = 'S_004'");
    await refusedWritingNothing(p);
  });
  it("no fingerprint, or another one: refused", async () => {
    const p = await preview();
    await refusedWritingNothing({ weekStart: WEEK, fingerprint: "" });
    await refusedWritingNothing({ weekStart: WEEK, fingerprint: p.fingerprint.replace(/^./, (c) => (c === "a" ? "b" : "a")) });
  });
  it("a second apply of the same preview: refused (the first changed the bonuses)", async () => {
    const p = await preview();
    await apply(p);
    await refusedWritingNothing(p);
  });
});

// ── Two at once ───────────────────────────────────────────────

describe("two at once", () => {
  beforeEach(async () => {
    await addRule(PCT);
    await till("S_003", "vape", "2026-09-22", 1500);
    await runLastWeek();
  });

  /** Run `first` in a transaction on its own connection and hold it open; start `second`; check it waits; commit. */
  async function race<A, B>(first: (tx: Tx) => Promise<A>, second: (on: Db) => Promise<B>): Promise<[A, PromiseSettledResult<B>]> {
    const a = await connect(testDb.appUrl);
    const b = await connect(testDb.appUrl);
    try {
      let release!: () => void;
      let ready!: () => void;
      const hold = new Promise<void>((r) => (release = r));
      const done = new Promise<void>((r) => (ready = r));
      const one = withTransaction(a, async (tx) => {
        const out = await first(tx);
        ready();
        await hold;
        return out;
      });
      await done;
      let settled = false;
      const two = second(b).finally(() => (settled = true));
      two.catch(() => undefined);
      await new Promise((r) => setTimeout(r, 400));
      expect(settled).toBe(false); // waiting on the first one's locks
      release();
      const out = await one;
      const [res] = await Promise.allSettled([two]);
      return [out, res as PromiseSettledResult<B>];
    } finally {
      await a.close();
      await b.close();
    }
  }

  it("two applies of one preview: one result (the second waits, then finds the bonuses changed and is refused)", async () => {
    await setCash(sid("vape", "2026-09-22", "S_003"), 2100);
    const p = await preview();
    const [first, second] = await race(
      (tx) => rpcRecalculateCommissionWeek(ctxFor(tx, ADMIN, NOW), { weekStart: WEEK, fingerprint: p.fingerprint, reason: REASON }) as Promise<recalc.RecalcResult>,
      (on) => apply(p, REASON, PAYROLL, NOW, on),
    );
    expect(first.applied).toBe(true);
    expect(second.status).toBe("rejected");
    expect(String((second as PromiseRejectedResult).reason.message)).toBe(recalc.STALE);
    expect((await live()).map((b) => [b.amount, b.status])).toEqual([[55, "proposed"]]);
    expect(await auditRows("commission.recalculate")).toHaveLength(1);
  });

  it("an apply racing a payment, the payment first: the apply sees the bonus paid and is refused; a new preview shows the adjustment", async () => {
    const b = (await live())[0];
    await approve(b.bonus_id);
    await setCash(sid("vape", "2026-09-22", "S_003"), 2100);
    const p = await preview(); // pending $25 → cancel and re-propose $55
    expect(lineOf(p, "CR_001").action).toBe("replace");
    const [, second] = await race(
      (tx) => payments.payBonus(tx, { bonusId: b.bonus_id, amount: 25, method: "cash", actorId: "S_006" }, engineDeps(NOW)),
      (on) => apply(p, REASON, ADMIN, NOW, on),
    );
    expect(second.status).toBe("rejected");
    expect(String((second as PromiseRejectedResult).reason.message)).toBe(recalc.STALE);
    expect((await live()).map((x) => [x.amount, x.status])).toEqual([[25, "paid"]]);
    const again = await preview();
    expect(lineOf(again, "CR_001")).toMatchObject({ action: "adjust", committed: 25, propose: 30 });
    await apply(again);
    expect((await live()).map((x) => [x.amount, x.status])).toEqual([[25, "paid"], [30, "proposed"]]);
  });

  it("an apply racing a payment, the apply first: the payment waits, then finds the bonus cancelled and is refused", async () => {
    const b = (await live())[0];
    await approve(b.bonus_id);
    await setCash(sid("vape", "2026-09-22", "S_003"), 2100);
    const p = await preview();
    const [, second] = await race(
      (tx) => rpcRecalculateCommissionWeek(ctxFor(tx, ADMIN, NOW), { weekStart: WEEK, fingerprint: p.fingerprint, reason: REASON }) as Promise<unknown>,
      (on) => withTransaction(on, (tx) => payments.payBonus(tx, { bonusId: b.bonus_id, amount: 25, method: "cash", actorId: "S_006" }, engineDeps(NOW))),
    );
    expect(second.status).toBe("rejected");
    expect(String((second as PromiseRejectedResult).reason.message)).toBe("Bonus is not pending (status=cancelled). Cannot pay a cancelled bonus.");
    expect((await live()).map((x) => [x.amount, x.status])).toEqual([[55, "proposed"]]);
    expect(await db.query("select * from ops.payments")).toEqual([]);
  });
});

// ── Who may call ──────────────────────────────────────────────

describe("who: an admin or a payroll admin only (decision 9)", () => {
  beforeEach(async () => {
    await addRule(PCT);
    await till("S_003", "vape", "2026-09-22", 1500);
    await runLastWeek();
    await setCash(sid("vape", "2026-09-22", "S_003"), 2100);
  });
  const NAMES = ["rpcPreviewCommissionRecalc", "rpcRecalculateCommissionWeek", "rpcGetCommissionWeekMarks"];

  it("the contract lists the three as admin and payroll admin, needing a session", () => {
    expect(contract.get("rpcPreviewCommissionRecalc")).toMatchObject({ params: ["token", "input"], roles: ["admin", "payroll_admin"], needs_session: true });
    expect(contract.get("rpcRecalculateCommissionWeek")).toMatchObject({ params: ["token", "input"], roles: ["admin", "payroll_admin"], needs_session: true });
    expect(contract.get("rpcGetCommissionWeekMarks")).toMatchObject({ params: ["token"], roles: ["admin", "payroll_admin"], needs_session: true });
    expect(contract.get("rpcRunCommissionEngine")).toMatchObject({ roles: ["admin", "payroll_admin"] });
  });

  it("through the router: a manager and an employee are refused all three; no token is not signed in; nothing written", async () => {
    const p = await preview();
    const before = await counts();
    for (const [who, role] of [["S_002", "manager"], ["S_003", "employee"]] as const) {
      expect(await as(who, "rpcPreviewCommissionRecalc", { weekStart: WEEK })).toEqual({ refused: `FORBIDDEN: requires admin or payroll_admin, got ${role}` });
      expect(await as(who, "rpcRecalculateCommissionWeek", { weekStart: WEEK, reason: REASON, fingerprint: p.fingerprint })).toEqual({ refused: `FORBIDDEN: requires admin or payroll_admin, got ${role}` });
      expect(await as(who, "rpcGetCommissionWeekMarks")).toEqual({ refused: `FORBIDDEN: requires admin or payroll_admin, got ${role}` });
    }
    for (const n of NAMES) expect((await call(n, [null, { weekStart: WEEK }])).error?.message).toBe("NOT_LOGGED_IN");
    const now = await counts();
    expect(now.bonuses).toBe(before.bonuses);
    expect(now.runs).toBe(before.runs);
    expect(await auditRows("commission.recalculate")).toEqual([]);
  });

  it("through the router: an admin and a payroll admin may", async () => {
    expect((await as("S_001", "rpcPreviewCommissionRecalc", { weekStart: WEEK })).changes).toBe(1);
    const p = await as("S_006", "rpcPreviewCommissionRecalc", { weekStart: WEEK });
    expect((await as("S_006", "rpcRecalculateCommissionWeek", { weekStart: WEEK, reason: REASON, fingerprint: p.fingerprint })).applied).toBe(true);
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0].recalculatedBy).toBe("S_006");
  });

  it("the handlers called directly ask again: a manager, an employee and no session are refused", async () => {
    const p = await preview();
    for (const [who, role] of [[MANAGER, "manager"], [EMPLOYEE, "employee"]] as const) {
      await expect(rpc(rpcPreviewCommissionRecalc, who, [{ weekStart: WEEK }])).rejects.toThrow(`FORBIDDEN: requires admin or payroll_admin, got ${role}`);
      await expect(rpc(rpcRecalculateCommissionWeek, who, [{ weekStart: WEEK, reason: REASON, fingerprint: p.fingerprint }])).rejects.toThrow(`FORBIDDEN: requires admin or payroll_admin, got ${role}`);
      await expect(rpc(rpcGetCommissionWeekMarks, who, [])).rejects.toThrow(`FORBIDDEN: requires admin or payroll_admin, got ${role}`);
    }
    for (const h of [rpcPreviewCommissionRecalc, rpcRecalculateCommissionWeek, rpcGetCommissionWeekMarks]) await expect(rpc(h, null, [{ weekStart: WEEK }])).rejects.toThrow("NOT_LOGGED_IN");
    expect((await rpc(rpcPreviewCommissionRecalc, PAYROLL, [{ weekStart: WEEK }])).changes).toBe(1);
  });

  it("who acts is the session, never the input", async () => {
    const p = await preview();
    await rpc(rpcRecalculateCommissionWeek, PAYROLL, [{ weekStart: WEEK, reason: REASON, fingerprint: p.fingerprint, actorId: "S_001" }]);
    expect((await auditRows("commission.recalculate"))[0].actor_id).toBe("S_006");
    expect((await live()).find((b) => b.status === "proposed").created_by).toBe("S_006");
  });
});

// ── The week and the reason ───────────────────────────────────

describe("the week (decision 1) and the reason", () => {
  beforeEach(async () => {
    await addRule(PCT);
    await till("S_003", "vape", "2026-09-22", 1500);
    await runLastWeek();
    await setCash(sid("vape", "2026-09-22", "S_003"), 2100);
  });
  it("refuses a day that is not a Monday, a malformed or impossible day, this unfinished week, a future week, and more than 370 days back", async () => {
    await expect(preview("2026-09-22")).rejects.toThrow("2026-09-22 is not a Monday: give the week's Monday.");
    for (const bad of ["", "21-09-2026", "2026-9-21", "2026-02-30", null, 20260921, { weekStart: WEEK }]) {
      await expect(rpc(rpcPreviewCommissionRecalc, ADMIN, [{ weekStart: bad }])).rejects.toThrow("Give the week's Monday as YYYY-MM-DD.");
    }
    await expect(preview("2026-09-28")).rejects.toThrow("This week is not over yet: recalculate it after Sunday.");
    await expect(preview("2026-10-05")).rejects.toThrow("That week has not happened yet.");
    // A Sunday night at 23:59 the week is still not over; at Monday 00:00 it is.
    await expect(preview(WEEK, ADMIN, new Date("2026-09-28T03:59:00Z"))).rejects.toThrow("This week is not over yet");
    expect((await preview(WEEK, ADMIN, new Date("2026-09-28T04:00:00Z"))).weekStart).toBe(WEEK);
    // 370 days back from 2027-09-26 is 2026-09-21: still allowed; a day later it is not.
    expect((await preview(WEEK, ADMIN, new Date("2027-09-26T16:00:00Z"))).weekStart).toBe(WEEK);
    await expect(preview(WEEK, ADMIN, new Date("2027-09-27T16:00:00Z"))).rejects.toThrow("Cannot recalculate a week from more than 370 days ago.");
    await expect(rpc(rpcPreviewCommissionRecalc, ADMIN, [null])).rejects.toThrow("input is required");
  });
  it("the apply needs a reason of 3 to 300 characters (the corrections' checker), and writes nothing without one", async () => {
    const p = await preview();
    const before = await counts();
    await expect(rpc(rpcRecalculateCommissionWeek, ADMIN, [{ weekStart: WEEK, fingerprint: p.fingerprint }])).rejects.toThrow("A reason is required: 3 to 300 characters.");
    for (const r of [null, "", "  ", "ab", "x".repeat(301), 42]) {
      await expect(apply(p, r as string)).rejects.toThrow("A reason is required: 3 to 300 characters.");
    }
    await expect(apply(p, "line\nbreak")).rejects.toThrow("The reason cannot contain control characters (such as a line break).");
    expect(await counts()).toEqual(before);
    expect((await apply(p, "abc")).applied).toBe(true);
  });
  it("the apply refuses the unfinished week as the preview does", async () => {
    await expect(apply({ weekStart: "2026-09-28", fingerprint: "f" })).rejects.toThrow("This week is not over yet");
  });
});

// ── Rules, people, blanks ─────────────────────────────────────

describe("the engine's rules, applied as the run applied them", () => {
  it("a rule whose effective dates end mid-week applies to the whole week, as in the run; one that starts mid-week does not", async () => {
    await addRule({ ...PCT, to: "2026-09-23" });
    await addRule({ id: "CR_005", name: "Starts Wednesday", company: "vape", threshold: 0, percentage: 1, from: "2026-09-23" });
    const v = await till("S_003", "vape", "2026-09-22", 1500);
    const run = (await runLastWeek()) as commissions.RunDone;
    expect(run.bonusesProposed.map((b) => b.ruleId)).toEqual(["CR_001"]);
    await setCash(v, 2100);
    const p = await preview();
    expect(p.lines.map((l) => [l.ruleId, l.action, l.now])).toEqual([["CR_001", "replace", 55]]);
  });

  it("a person switched off since keeps the week's commission, recalculated; one switched off with nothing that week gets nothing, as from the engine", async () => {
    await addRule(PCT);
    const c = await till("S_003", "vape", "2026-09-22", 1500);
    const d = await till("S_004", "vape", "2026-09-22", 900);
    await runLastWeek();
    await owner.query("update ops.staff set active = false where staff_id in ('S_003', 'S_004')");
    await setCash(c, 2100);
    await setCash(d, 2100);
    const p = await preview();
    expect(p.lines.map((l) => [l.staffId, l.action, l.was, l.now])).toEqual([["S_003", "replace", 25, 55]]);
    await apply(p);
    expect((await live()).map((b) => [b.staff_id, b.amount])).toEqual([["S_003", 55]]);
  });

  it("a blank sales figure is not a change to $0: nothing changes, the person's sales read 'not recorded' (null), and the week is not marked", async () => {
    await addRule(PCT);
    await addRule({ id: "CR_006", name: "Dara fee", staffId: "S_004", company: "vape", type: "fixed", fixedAmount: 20 });
    const c = await till("S_003", "vape", "2026-09-22", 1500, { credit: null, debit: null }); // card not verified
    await till("S_004", "vape", "2026-09-23", null, { credit: null, debit: null }); // nothing recorded at all
    clock = MON;
    await as("S_001", "rpcRunCommissionEngine");
    clock = NOW;
    // A correction that changes no sales figure (only the count) still writes a till.correct row after the run.
    await as("S_001", "rpcCorrectTillSession", correctionOf(c, 1500, { creditCardSales: null, debitCardSales: null, closingCashCounted: 1599 }));
    const p = await preview();
    expect(p.changes).toBe(0);
    expect(p.lines.map((l) => [l.staffId, l.ruleId, l.salesNow, l.action, l.now])).toEqual([
      ["S_003", "CR_001", 1500, "none", 25],
      ["S_004", "CR_006", null, "none", 20],
    ]);
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0].salesChanged).toBe(false);
  });
});

// ── The marks ─────────────────────────────────────────────────

describe("the run list's marks", () => {
  it("a week is marked only after a sales write AFTER its last calculation, and only when the recalculation would change something", async () => {
    await addRule(PCT);
    const v = await till("S_003", "vape", "2026-09-22", 1500);
    // A close written before the run (its sales.create row) does not mark the week.
    await owner.query(`insert into ops.audit_log (log_id, "timestamp", actor_id, action, target_type, target_id) values ('L1', '2026-09-22T21:00:00Z', 'S_003', 'sales.create', 'sales', $1)`, [v]);
    clock = MON;
    await as("S_001", "rpcRunCommissionEngine");
    clock = NOW;
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0].salesChanged).toBe(false);
    // The figure changes with no audit row (a hand edit): not seen by the mark; the preview still tells the truth.
    await setCash(v, 2100);
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0].salesChanged).toBe(false);
    expect((await preview()).changes).toBe(1);
    // A late close of that week after the run (sales.update) marks it.
    await owner.query(`insert into ops.audit_log (log_id, "timestamp", actor_id, action, target_type, target_id) values ('L2', $2, 'S_003', 'sales.update', 'sales', $1)`, [v, NOW]);
    expect((await as("S_001", "rpcGetCommissionWeekMarks"))[0].salesChanged).toBe(true);
    // A forced run after it is a later calculation: no longer marked (and it changed nothing, so the preview still shows the change).
    clock = LATER;
    await as("S_001", "rpcRunCommissionEngine", true);
    const m = (await as("S_001", "rpcGetCommissionWeekMarks"))[0];
    expect(m.runIds).toHaveLength(2);
    expect(m).toMatchObject({ salesChanged: false, lastComputedAt: LATER.toISOString(), firstComputedAt: MON.toISOString() });
  });

  it("a week too old to recalculate is listed, not recalculable, never marked", async () => {
    await addRule(PCT);
    await till("S_003", "vape", "2026-09-22", 1500);
    await runLastWeek();
    clock = new Date("2027-10-01T16:00:00Z");
    const m = (await as("S_001", "rpcGetCommissionWeekMarks"))[0];
    expect(m).toMatchObject({ weekStart: WEEK, recalculable: false, salesChanged: false });
  });
});
