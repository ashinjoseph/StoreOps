// Recalculating a past week's commissions after its sales changed (card R6, ADR-0038). NEW in the Operations
// app: the Apps Script app had no way to put a week right (its forced re-run covers last week only and skips
// every rule that already proposed), so there is nothing to port and no parity case; the unit tests in
// ops/test/commission-recalc.test.ts are the specification.
//
// What a recalculation works out, for one finished week that has a run: with the rules in force on the
// week's Monday and the week's sales as they are NOW, what each rule gives each person, by the engine's own
// functions (commissionRules.getActiveOn, sales.aggregateByStaffCompany, commissions.proposeLines: the same
// arithmetic, rounding and guards, never a copy). It starts from nothing but the week's LEGACY commissions (no
// rule recorded): the engine's guard lets one block every percentage rule of that person and till, so they
// block here too, and are never cancelled, replaced or counted as a rule's bonus. The people it covers are the
// active ones (as the engine) and anyone holding a commission of the week that is not cancelled (a person
// switched off since keeps what the week gave them, recalculated, rather than having it cancelled).
//
// That is compared, rule by rule and person by person (and till), with the commissions the week holds for that
// rule. Of those, a paid one, and an approved one already part paid, are COMMITTED (money went out against
// them); a proposed one and an approved one with nothing paid are OPEN; a cancelled one is not there (a
// person cancelled it, or an earlier recalculation did). With N what the rule gives now, P the committed and
// O the open total:
//   N = P + O                 no change
//   otherwise                 every open one is cancelled ("Replaced by the recalculation of <day>"), and
//     N > P                   a new PROPOSED bonus for N - P (when P > 0 it is an adjustment, its note
//                             "Adjustment: week of <Monday> recalculated after its sales changed; <P> already paid")
//     N < P                   nothing is created and nothing taken back: "<name> was paid $X more than the
//                             corrected sales give. Nothing is taken back automatically." The figure is kept
//                             in the recalculation's audit row (the run's record; see below).
// Nothing is deleted, nothing is changed in place, nothing is made payable: every new bonus is `proposed` and a
// person approves it. A new bonus carries the rule's id and the week, like the engine's, so the engine's own
// guards count it as that rule's bonus for the week: a later run or forced run proposes nothing more for it.
//
// Preview, then apply, with nothing in between: the preview answers every line with a fingerprint (SHA-256) of
// what it was worked out from (the week's sales rows as stored, blanks as blanks; the rules; the people; the
// week's commissions with their states and what was paid on the approved ones). The apply works it all out
// again under the locks and refuses if the fingerprint differs ("Something changed since you looked: look
// again.").
//
// Locks, in this order, inside the router's one transaction: the week (the engine's own advisory lock, so a
// run, a forced run and a recalculation of one week take turns); the staff rows of everyone the week concerns,
// in id order; then the week's bonus rows, in id order. Payments.payBonus locks a person's staff row, then
// their bonus row: the same order, so a payment and a recalculation wait for each other and never deadlock.
// Either the payment comes first (the apply then sees the bonus paid, the fingerprint differs, and it is
// refused: a new preview shows the adjustment), or the apply does (the payment then finds the bonus cancelled
// and is refused).
//
// The run record: the week keeps ONE current answer. A recalculation adds no run row (the run list shows the
// week once); it writes one audit row `commission.recalculate` on the week's FIRST run (who, when, why, the
// bonuses before and after, the totals, and what was paid more than the corrected sales give). The newest of
// those rows is the week's current answer (weekMarks), and the audit log cannot be changed or deleted by the
// app. No column or table was needed (no migration).
//
// A week that never had a run is refused ("This week has no run: use Run."): nothing was proposed, so nothing
// needs putting right, and the first calculation of a week is the run's (with its run row and notice).
import type { Db } from "../db/client";
import { aside, lockRow, type Tx } from "../db/tx";
import * as audit from "../lib/audit";
import { addDays, endOfDay, formatDate, getMondayOf, parseDate } from "../lib/dates";
import { newId } from "../lib/ids";
import { formatMoney, roundMoney } from "../lib/money";
import { daysBetween } from "./attendance-corrections";
import * as bonuses from "./bonuses";
import * as commissionRules from "./commission-rules";
import * as commissions from "./commissions";
import * as payments from "./payments";
import * as sales from "./sales";
import * as staff from "./staff";
import { checkReason } from "./till-corrections";

/** How far back a week can be recalculated (its Monday), as a till can be corrected. */
export const MAX_DAYS_BACK = 370;
export const STALE = "Something changed since you looked: look again.";
export const NO_RUN = "This week has no run: use Run.";
export const NOTHING = "Nothing would change: there is nothing to recalculate.";
/** The audit action of a recalculation (one row per apply, on the week's first run). */
export const ACTION = "commission.recalculate";
/** What a recalculation writes in the note of a bonus it cancels: also how a cancellation by a recalculation is told from a person's. */
const RECALC_MARK = "the recalculation of ";
/** The audit rows that change a past day's sales: the till correction, the missed shift, and a close (a sales row written or rewritten). */
export const SALES_ACTIONS: readonly string[] = ["till.correct", "till.enter_missed", "sales.create", "sales.update"];
const HALF_CENT = 0.005;

export type Action = "none" | "new" | "replace" | "cancel" | "adjust" | "overpaid";

export interface WeekBonus {
  bonusId: string;
  amount: number;
  status: string;
  /** Paid so far: the whole amount of a paid one, what payments hold for an approved one, 0 otherwise. */
  paid: number;
}

export interface RecalcLine {
  staffId: string;
  staffName: string;
  company: string;
  ruleId: string;
  ruleName: string;
  ruleType: string;
  /** The person's sales at that till this week, now; null when nothing is recorded (no till, or every figure blank). */
  salesNow: number | null;
  /** What the week holds for this rule and person: P + O. */
  was: number;
  /** The commissions that count (not cancelled). */
  bonuses: WeekBonus[];
  /** P: paid, or approved and part paid. */
  committed: number;
  /** O: proposed, or approved with nothing paid. */
  open: number;
  /** N: what the rule gives now. */
  now: number;
  action: Action;
  /** The new proposal's amount (N - P), or 0. */
  propose: number;
  /** The bonuses this cancels. */
  cancel: string[];
  /** How much more was paid than the corrected sales give, or 0. */
  overpaid: number;
  /** A person had cancelled an earlier one (none counts now) and the rule gives an amount again. */
  personCancelled: boolean;
  words: string;
}

export interface RecalcPreview {
  weekStart: string;
  weekEnd: string;
  runId: string;
  lines: RecalcLine[];
  changes: number;
  totals: { proposed: number; cancelled: number; overpaid: number; before: number; after: number };
  /** Lines in words, for the result: the changes only. */
  words: string[];
  fingerprint: string;
}

export interface RecalcResult extends RecalcPreview {
  applied: true;
  proposedBonusIds: string[];
  cancelledBonusIds: string[];
}

interface Week {
  weekStart: Date;
  weekEnd: Date;
  monday: string;
  sunday: string;
}

/** The week of a Monday "YYYY-MM-DD": refuses anything else, the week not yet over, a future week, one more than 370 days back. */
export function weekOf(value: unknown, now: Date): Week {
  const text = typeof value === "string" ? value.trim() : "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(text) ? parseDate(text) : null;
  if (!d || Number.isNaN(d.getTime()) || formatDate(d) !== text) throw new Error("Give the week's Monday as YYYY-MM-DD.");
  if (formatDate(getMondayOf(d)) !== text) throw new Error(text + " is not a Monday: give the week's Monday.");
  const thisMonday = formatDate(getMondayOf(now));
  if (text > thisMonday) throw new Error("That week has not happened yet.");
  if (text === thisMonday) throw new Error("This week is not over yet: recalculate it after Sunday.");
  if (daysBetween(text, formatDate(now)) > MAX_DAYS_BACK) throw new Error(`Cannot recalculate a week from more than ${MAX_DAYS_BACK} days ago.`);
  const weekEnd = endOfDay(addDays(d, 6));
  return { weekStart: d, weekEnd, monday: text, sunday: formatDate(weekEnd) };
}

/** The sales figures a commission is worked out from (Sales.totalForRow's eight). */
const FIGURES = ["cash_sales", "credit_card_sales", "debit_card_sales", "card_total_sales", "misc_cash_sales", "misc_credit_sales", "misc_debit_sales", "misc_card_sales"] as const;
type RawSales = { sales_id: string; staff_id: string; company: string; date: string } & Record<(typeof FIGURES)[number], number | string | null>;

interface BonusRow {
  bonus_id: string;
  staff_id: string;
  company: string | null;
  source_rule_id: string | null;
  amount: number;
  status: string;
  notes: string | null;
}

const fm = (n: number): string => formatMoney(n);
const stateWords = (b: WeekBonus): string => (b.status === "paid" ? "paid" : b.status === "pending" ? (b.paid > HALF_CENT ? "approved, " + fm(b.paid) + " paid" : "approved, not paid") : "proposed");

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The week's first run (the one the engine's idempotence check finds), or null. */
async function firstRunOf(db: Db, week: Week): Promise<string | null> {
  const run = await commissions.findRunForWeek(db, week.weekStart);
  return run ? run.runId : null;
}

/** Work out the whole recalculation of `week`. Writes nothing. The internal reasons are for apply. */
async function workOut(db: Db, week: Week, now: Date, pending?: PendingSales): Promise<{ preview: RecalcPreview; reasons: Map<string, string>; week: Week }> {
  const runId = await firstRunOf(db, week);
  if (!runId) throw new Error(NO_RUN);

  // The engine's inputs, by the engine's functions.
  const rules = await commissionRules.getActiveOn(db, week.weekStart, now);
  const allRules = await commissionRules.getAll(db);
  const percentageRuleIds = await commissions.percentageRuleIdsOf(db);
  // The week's sales rows as stored, a blank as NULL (the records read a blank cash figure as 0, as the old app).
  const salesRows = await db.query<RawSales>(
    `select sales_id, staff_id, company, date::text as date, ${FIGURES.join(", ")} from ops.sales
      where date >= $1 and date <= $2 order by sales_id collate "C"`,
    [week.monday, week.sunday],
  );
  const salesMap = new Map<string, sales.StaffCompanyTotal>();
  for (const s of await sales.aggregateByStaffCompany(db, week.weekStart, week.weekEnd)) salesMap.set(s.staffId + "|" + s.company, s);
  if (pending) {
    // A row not yet written (the missed-shift preview, card R10), added as the aggregate adds a row: its
    // Sales.totalForRow, then the engine's rounding. Every figure is in cents, so the sum is the same.
    salesRows.push(pending);
    const k = pending.staff_id + "|" + pending.company;
    const has = salesMap.get(k);
    const n = (v: number | string | null): number | null => (v === null || v === undefined ? null : Number(v));
    const add = sales.totalForRow({
      cashSales: n(pending.cash_sales) ?? 0,
      creditCardSales: n(pending.credit_card_sales),
      debitCardSales: n(pending.debit_card_sales),
      cardTotalSales: n(pending.card_total_sales),
      miscCashSales: n(pending.misc_cash_sales) ?? 0,
      miscCreditSales: n(pending.misc_credit_sales),
      miscDebitSales: n(pending.misc_debit_sales),
      miscCardSales: n(pending.misc_card_sales),
    });
    salesMap.set(
      k,
      has
        ? { ...has, total: roundMoney(has.total + add), sessionCount: has.sessionCount + 1 }
        : { staffId: pending.staff_id, company: pending.company, total: add, cashTotal: 0, cardTotal: 0, cashbackTotal: 0, sessionCount: 1 },
    );
  }

  const rows = await db.query<BonusRow>(
    `select bonus_id, staff_id, company, source_rule_id, amount, status, notes from ops.bonuses
      where type = 'commission' and period_start = $1 and period_end = $2 order by bonus_id collate "C"`,
    [week.monday, week.sunday],
  );
  const pendingIds = rows.filter((r) => r.status === "pending").map((r) => r.bonus_id);
  const paidSoFar = await payments.getBonusPaidAmounts(db, pendingIds);
  const ruleOf = (r: BonusRow): string => (r.source_rule_id || "").trim();
  const keyOf = (ruleId: string, staffId: string, company: string): string => ruleId + "|" + staffId + "|" + company;

  // Everyone active, and anyone holding a rule's commission of the week, in the engine's order (by id).
  const holders = new Set(rows.filter((r) => r.status !== "cancelled" && ruleOf(r) !== "").map((r) => r.staff_id.trim()));
  const everyone = await staff.getAll(db);
  const people = everyone.filter((s) => s.active || holders.has(s.staffId));
  const names = new Map(everyone.map((s) => [s.staffId, s.name]));

  // Only the legacy rows block, as the engine's guard lets them; a rule's own bonuses are what is compared.
  const have = await commissions.takenThisWeek(db, week.monday, week.sunday, (ruleId) => ruleId === "");
  const written = commissions.proposeLines({ rules, people, salesMap, percentageRuleIds, have, newBonusId: () => "" });

  const given = new Map<string, commissions.WrittenLine>();
  for (const w of written) given.set(keyOf(w.line.ruleId, w.line.staffId, w.line.company), w);
  const held = new Map<string, BonusRow[]>();
  for (const r of rows) {
    if (ruleOf(r) === "") continue; // legacy: never compared, never touched
    const k = keyOf(ruleOf(r), r.staff_id.trim(), (r.company || "").trim());
    const list = held.get(k);
    if (list) list.push(r);
    else held.set(k, [r]);
  }

  // The order of the lines: rule order, then person, then till.
  const ruleIndex = new Map(allRules.map((r, i) => [r.ruleId, i]));
  const ruleById = new Map(allRules.map((r) => [r.ruleId, r]));
  const keys = [...new Set([...given.keys(), ...[...held.entries()].filter(([, l]) => l.some((b) => b.status !== "cancelled")).map(([k]) => k)])];
  keys.sort((a, b) => {
    const [ra, sa, ca] = a.split("|") as [string, string, string];
    const [rb, sb, cb] = b.split("|") as [string, string, string];
    return (ruleIndex.get(ra) ?? 1e9) - (ruleIndex.get(rb) ?? 1e9) || (sa < sb ? -1 : sa > sb ? 1 : 0) || (ca < cb ? -1 : ca > cb ? 1 : 0);
  });

  // A person's sales at a till now: null when there is no till, or when every figure of every till is blank.
  const salesNowOf = (staffId: string, company: string): number | null => {
    const mine = salesRows.filter((r) => (r.staff_id || "").trim() === staffId && (r.company || "").trim() === company);
    if (!mine.some((r) => FIGURES.some((f) => r[f] !== null && r[f] !== undefined))) return null;
    return salesMap.get(staffId + "|" + company)?.total ?? null;
  };

  const lines: RecalcLine[] = [];
  const reasons = new Map<string, string>();
  for (const k of keys) {
    const [ruleId, staffId, company] = k.split("|") as [string, string, string];
    const rule = ruleById.get(ruleId);
    const all = held.get(k) ?? [];
    const live: WeekBonus[] = all
      .filter((b) => b.status !== "cancelled")
      .map((b) => ({ bonusId: b.bonus_id, amount: roundMoney(b.amount), status: b.status, paid: b.status === "paid" ? roundMoney(b.amount) : b.status === "pending" ? roundMoney(paidSoFar[b.bonus_id] || 0) : 0 }));
    const isCommitted = (b: WeekBonus): boolean => b.status === "paid" || (b.status === "pending" && b.paid > HALF_CENT);
    const committed = roundMoney(live.filter(isCommitted).reduce((s, b) => s + b.amount, 0));
    const openOnes = live.filter((b) => !isCommitted(b));
    const open = roundMoney(openOnes.reduce((s, b) => s + b.amount, 0));
    const was = roundMoney(committed + open);
    const w = given.get(k);
    const nowAmount = w ? roundMoney(w.line.amount) : 0;
    const name = names.get(staffId) || staffId;
    const ruleName = rule ? rule.name : ruleId;
    const who = name + " (" + ruleName + ", " + company + ")";
    const cancelledBefore = all.filter((b) => b.status === "cancelled" && !(b.notes || "").includes(RECALC_MARK));
    const personCancelled = live.length === 0 && nowAmount > HALF_CENT && cancelledBefore.length > 0;

    let action: Action = "none";
    let propose = 0;
    let overpaid = 0;
    let cancel: string[] = [];
    let words: string;
    if (Math.abs(nowAmount - was) <= HALF_CENT) {
      words = who + ": " + fm(was) + ", no change.";
    } else {
      cancel = openOnes.map((b) => b.bonusId);
      const rest = roundMoney(nowAmount - committed);
      const openWords = openOnes.map((b) => fm(b.amount) + " (" + stateWords(b) + ")").join(" and ");
      if (rest > HALF_CENT) {
        propose = rest;
        if (committed > HALF_CENT) {
          action = "adjust";
          words = who + ": " + fm(committed) + " already paid; the corrected sales give " + fm(nowAmount) + ": " + fm(rest) + " more is proposed for approval." + (openOnes.length ? " " + openWords + " is cancelled." : "");
        } else if (openOnes.length) {
          action = "replace";
          words = who + ": " + openWords + " is cancelled and " + fm(rest) + " is proposed for approval.";
        } else {
          action = "new";
          words = who + ": nothing was proposed; the corrected sales give " + fm(rest) + ": proposed for approval." +
            (personCancelled ? " A person had cancelled the earlier one (" + cancelledBefore.map((b) => fm(roundMoney(b.amount))).join(", ") + ")." : "");
        }
      } else if (rest < -HALF_CENT) {
        action = "overpaid";
        overpaid = roundMoney(-rest);
        words = name + " was paid " + fm(overpaid) + " more than the corrected sales give. Nothing is taken back automatically." + (openOnes.length ? " " + openWords + " is cancelled." : "");
      } else {
        action = "cancel";
        words = who + ": " + openWords + " is cancelled: the corrected sales give " + (committed > HALF_CENT ? "what was already paid (" + fm(committed) + ")." : "nothing.");
      }
    }
    if (w && propose > 0) reasons.set(k, w.reason);
    lines.push({
      staffId,
      staffName: name,
      company,
      ruleId,
      ruleName,
      ruleType: rule ? rule.ruleType : "",
      salesNow: salesNowOf(staffId, company),
      was,
      bonuses: live,
      committed,
      open,
      now: nowAmount,
      action,
      propose,
      cancel,
      overpaid,
      personCancelled,
      words,
    });
  }

  const sum = (f: (l: RecalcLine) => number): number => roundMoney(lines.reduce((s, l) => s + f(l), 0));
  const changed = lines.filter((l) => l.action !== "none");
  const cancelledTotal = roundMoney(
    changed.reduce((s, l) => s + l.bonuses.filter((b) => l.cancel.includes(b.bonusId)).reduce((t, b) => t + b.amount, 0), 0),
  );

  // What it was worked out from, blanks as blanks.
  const basis = {
    runId,
    week: [week.monday, week.sunday],
    rules: rules.map((r) => [r.ruleId, r.ruleType, r.appliesTo, r.staffId, r.company, r.threshold, r.percentage, r.fixedAmount, r.name]),
    percentageRuleIds: [...percentageRuleIds].sort(),
    people: people.map((p) => [p.staffId, p.active]),
    sales: salesRows.map((r) => [r.sales_id, r.staff_id, r.company, r.date, ...FIGURES.map((f) => (r[f] === null || r[f] === undefined ? null : String(r[f])))]),
    bonuses: rows.map((r) => [r.bonus_id, r.staff_id, r.company, ruleOf(r), roundMoney(r.amount), r.status, r.status === "pending" ? roundMoney(paidSoFar[r.bonus_id] || 0) : null]),
  };

  const preview: RecalcPreview = {
    weekStart: week.monday,
    weekEnd: week.sunday,
    runId,
    lines,
    changes: changed.length,
    totals: { proposed: sum((l) => l.propose), cancelled: cancelledTotal, overpaid: sum((l) => l.overpaid), before: sum((l) => l.was), after: sum((l) => l.now) },
    words: changed.map((l) => l.words),
    fingerprint: await sha256(JSON.stringify(basis)),
  };
  return { preview, reasons, week };
}

// ── The flag a sales change carries (card R10, ADR-0038 "Changed (Dec 6, the owner)") ──
//
// The owner: "just flag it to admin/manager when he did the correction". A till correction and a missed shift
// answer, for the week of the day they changed when a run covers it, what the recalculation preview (workOut:
// the same code, never a copy) says now, on the sales as they are after the write: who was paid more than the
// corrected sales give, and whether anything else would change. The words for each role are made here too.

/** A sales row not yet written (the missed-shift preview): as ops.sales holds it, a blank figure null. */
export type PendingSales = RawSales;

/** What a sales change did to the commission of one week, by the recalculation's own preview. */
export interface CommissionFlag {
  weekStart: string;
  /** Paid more than the corrected sales give, one entry per person (their lines of the week, summed with the engine's rounding). */
  overpaid: Array<{ staffId: string; staffName: string; amount: number }>;
  /** Anything else would change: a proposal or an unpaid bonus, a new one due, more due on a paid one. */
  needsRecalculating: boolean;
}

/** What a module answers before the role decides the words: each week that would change, or that the check failed. */
export interface FlagState {
  weeks: CommissionFlag[];
  failed: boolean;
  /** "This correction" or "This shift": what a manager's line starts with. */
  subject: string;
}

/** What the answer carries: the words; for someone who may see pay, the weeks too. */
export interface FlagAnswer {
  words: string[];
  weeks?: CommissionFlag[];
  failed?: boolean;
}

export const FLAG_FAILED = "The commission could not be checked: look at the Commissions screen.";

/** The week of `day` as a recalculation would see it now; null when nothing would change or the week has no run. Writes nothing. */
export async function flagFor(db: Db, day: string, now: Date, pending?: PendingSales): Promise<CommissionFlag | null> {
  const d = parseDate(day);
  if (!d || Number.isNaN(d.getTime())) return null;
  const monday = getMondayOf(d);
  const weekEnd = endOfDay(addDays(monday, 6));
  const week: Week = { weekStart: monday, weekEnd, monday: formatDate(monday), sunday: formatDate(weekEnd) };
  let p: RecalcPreview;
  try {
    p = (await workOut(db, week, now, pending)).preview;
  } catch (err) {
    if (err instanceof Error && err.message === NO_RUN) return null;
    throw err;
  }
  const changed = p.lines.filter((l) => l.action !== "none");
  if (changed.length === 0) return null;
  const overpaid: CommissionFlag["overpaid"] = [];
  for (const l of changed) {
    if (!(l.overpaid > 0)) continue;
    const o = overpaid.find((x) => x.staffId === l.staffId);
    if (o) o.amount = roundMoney(o.amount + l.overpaid);
    else overpaid.push({ staffId: l.staffId, staffName: l.staffName, amount: roundMoney(l.overpaid) });
  }
  return { weekStart: p.weekStart, overpaid, needsRecalculating: changed.some((l) => l.action !== "overpaid") };
}

/**
 * The flag of a sales change on `day`, for a module's answer: call it only when a run covers the day. It only
 * reads, inside `aside`: if it fails, the transaction goes on as it was and the answer says it could not be checked.
 */
export async function flagSalesChange(db: Db, day: string, now: Date, subject: string, pending?: PendingSales): Promise<FlagState> {
  try {
    const f = await aside(db, (inner) => flagFor(inner, day, now, pending));
    return { weeks: f ? [f] : [], failed: false, subject };
  } catch {
    return { weeks: [], failed: true, subject };
  }
}

/**
 * The flag in words for this viewer. Someone who may see pay: each person paid too much, by name and amount,
 * and one line when anything else would change. Anyone else (a manager): one line per week, with no figure,
 * name or rule; nothing when the check failed (the sheet's own line about the run stays).
 */
export function flagAnswer(state: FlagState | null, canSeePay: boolean): FlagAnswer | null {
  if (!state) return null;
  const words: string[] = [];
  if (canSeePay) {
    if (state.failed) words.push(FLAG_FAILED);
    for (const w of state.weeks) {
      for (const o of w.overpaid) words.push(o.staffName + " was paid " + fm(o.amount) + " more commission for the week of " + w.weekStart + " than the corrected sales give. Nothing is taken back automatically.");
      if (w.needsRecalculating) words.push("The week of " + w.weekStart + " needs recalculating: open Commissions.");
    }
    return { words, weeks: state.weeks, failed: state.failed };
  }
  for (const w of state.weeks) {
    if (w.overpaid.length) words.push(state.subject + " changes a commission for the week of " + w.weekStart + ", and one was already paid: tell an admin.");
    else if (w.needsRecalculating) words.push(state.subject + " changes a commission for the week of " + w.weekStart + ": an admin or payroll admin will recalculate it.");
  }
  return { words };
}

/** What the change's audit row keeps under `after` (the audit log is admin only: the person and amount are there), or nothing. */
export function flagAudit(state: FlagState | null): { commission?: Record<string, unknown> } {
  if (!state) return {};
  if (state.failed) return { commission: { notes: ["commission: could not be checked"], failed: true } };
  const notes: string[] = [];
  for (const w of state.weeks) {
    if (w.overpaid.length) notes.push("commission: paid too much for the week of " + w.weekStart);
    if (w.needsRecalculating) notes.push("commission: needs recalculating for the week of " + w.weekStart);
  }
  if (notes.length === 0) return {};
  return { commission: { notes, overpaid: state.weeks.flatMap((w) => w.overpaid.map((o) => ({ weekStart: w.weekStart, ...o }))) } };
}

/** What a recalculation of the week starting `weekStart` would do. Writes nothing. (rpcPreviewCommissionRecalc) */
export async function preview(db: Db, input: { weekStart?: unknown }, now: Date): Promise<RecalcPreview> {
  const week = weekOf(input.weekStart, now);
  return (await workOut(db, week, now)).preview;
}

export interface ApplyInput {
  weekStart?: unknown;
  reason?: unknown;
  fingerprint?: unknown;
}

/**
 * Apply exactly what the preview showed, in the caller's transaction: refused when anything it was worked out
 * from has changed. See the header for the locks. (rpcRecalculateCommissionWeek)
 */
export async function apply(db: Tx, input: ApplyInput, actorId: string, now: Date): Promise<RecalcResult> {
  const week = weekOf(input.weekStart, now);
  const reason = checkReason(input.reason);
  const fingerprint = typeof input.fingerprint === "string" ? input.fingerprint : "";
  if (!fingerprint) throw new Error(STALE);

  // The week first, as the engine takes it: a run, a forced run and a recalculation of one week take turns.
  await db.query("select pg_advisory_xact_lock(hashtextextended('ops.commissions.run:' || $1::text, 0))", [week.monday]);
  // Then everyone the week concerns, then the week's bonus rows: the order Payments.payBonus locks in.
  const first = await workOut(db, week, now);
  const staffIds = [...new Set(first.preview.lines.map((l) => l.staffId))].sort();
  for (const id of staffIds) await lockRow(db, "staff", id);
  await db.query(`select 1 from ops.bonuses where type = 'commission' and period_start = $1 and period_end = $2 order by bonus_id collate "C" for update`, [week.monday, week.sunday]);
  // Worked out again under the locks: this is what is applied.
  const { preview: p, reasons } = await workOut(db, week, now);
  if (p.fingerprint !== fingerprint) throw new Error(STALE);
  if (p.changes === 0) throw new Error(NOTHING);

  const today = formatDate(now);
  const cancelled: string[] = [];
  for (const l of p.lines) {
    if (l.action === "none") continue;
    const note = (l.propose > 0 ? "Replaced by the recalculation of " : "Cancelled by the recalculation of ") + today;
    for (const id of l.cancel) {
      await bonuses.cancel(db, id, actorId, note, now);
      cancelled.push(id);
    }
  }

  const made = p.lines
    .filter((l) => l.propose > 0)
    .map((l) => {
      const engineReason = reasons.get(l.ruleId + "|" + l.staffId + "|" + l.company) || "";
      const adjust = l.action === "adjust";
      return {
        line: l,
        bonusId: newId("B", { now, chars: 10 }),
        amount: roundMoney(l.propose),
        reason: adjust ? "Adjustment: " + engineReason + " (" + fm(l.committed) + " already paid)" : engineReason,
        notes: adjust
          ? "Adjustment: week of " + week.monday + " recalculated after its sales changed; " + fm(l.committed) + " already paid"
          : l.cancel.length
            ? "Replaces " + l.cancel.join(", ") + " (recalculation of " + today + ")"
            : "Proposed by the recalculation of " + today,
      };
    });
  if (made.length > 0) {
    await db.query(
      `insert into ops.bonuses (bonus_id, staff_id, date, type, amount, reason, status, period_start, period_end, company,
                                source_run_id, created_by, created_at, notes, source_rule_id)
       select u.bonus_id, u.staff_id, $1::date, 'commission', u.amount, u.reason, 'proposed', $2::date, $3::date, u.company,
              $4, $5, $6::timestamptz, u.notes, u.rule_id
         from unnest($7::text[], $8::text[], $9::numeric[], $10::text[], $11::text[], $12::text[], $13::text[]) as u(bonus_id, staff_id, amount, reason, company, rule_id, notes)`,
      [
        today,
        week.monday,
        week.sunday,
        p.runId,
        actorId,
        now,
        made.map((m) => m.bonusId),
        made.map((m) => m.line.staffId),
        made.map((m) => m.amount),
        made.map((m) => m.reason),
        made.map((m) => m.line.company),
        made.map((m) => m.line.ruleId),
        made.map((m) => m.notes),
      ],
    );
  }

  // The ordinary audit row of each proposal (bonus.proposed, as the engine's), then the recalculation's own.
  const overpaid = p.lines.filter((l) => l.overpaid > 0).map((l) => ({ staffId: l.staffId, staffName: l.staffName, ruleId: l.ruleId, company: l.company, amount: l.overpaid }));
  await audit.writeMany(
    db,
    [
      ...made.map((m) => ({
        actorId,
        action: "bonus.proposed",
        targetType: "bonuses",
        targetId: m.bonusId,
        after: { staffId: m.line.staffId, type: "commission", amount: m.amount, status: "proposed", reason: String(m.reason).substring(0, 100) },
      })),
      {
        actorId,
        action: ACTION,
        targetType: "commission_runs",
        targetId: p.runId,
        before: { bonuses: p.lines.flatMap((l) => l.bonuses.map((b) => ({ ...b, staffId: l.staffId, ruleId: l.ruleId, company: l.company }))) },
        after: {
          weekStart: week.monday,
          weekEnd: week.sunday,
          proposed: made.map((m) => ({ bonusId: m.bonusId, staffId: m.line.staffId, ruleId: m.line.ruleId, company: m.line.company, amount: m.amount, kind: m.line.action })),
          cancelled,
          overpaid,
          totals: p.totals,
          lines: p.lines.map((l) => ({ staffId: l.staffId, ruleId: l.ruleId, company: l.company, was: l.was, now: l.now, action: l.action })),
          fingerprint: p.fingerprint,
        },
        details: reason,
      },
    ],
    { now },
  );

  return { ...p, applied: true, proposedBonusIds: made.map((m) => m.bonusId), cancelledBonusIds: cancelled };
}

// ── The run list's marks ───────────────────────────────────

export interface WeekMark {
  weekStart: string;
  weekEnd: string | null;
  /** Every run of the week, in the order they were made; the first is the one a recalculation is recorded on. */
  runIds: string[];
  firstRunId: string;
  firstComputedAt: string | null;
  lastComputedAt: string | null;
  recalculatedAt: string | null;
  recalculatedBy: string;
  recalculatedByName: string;
  recalculationReason: string;
  /** Paid more than the corrected sales give, at the last recalculation; 0 when none. */
  overpaid: number;
  /** The week can be recalculated now (finished, not too old). */
  recalculable: boolean;
  /** A sale of the week was written after the last calculation AND a recalculation would change something. */
  salesChanged: boolean;
}

/**
 * For the weeks of the newest `limit` runs (the run list's): when each was first run and last recalculated, by
 * whom and why, and whether its sales changed since. Cheap first: one query finds the weeks with a sales write
 * (SALES_ACTIONS) after their last calculation; only those few are worked out in full, and marked only when the
 * recalculation would change something. (rpcGetCommissionWeekMarks)
 */
export async function weekMarks(db: Db, now: Date, limit = 12): Promise<WeekMark[]> {
  const runs = (await commissions.getAllRuns(db))
    .sort((a, b) => (b.computedAt ? b.computedAt.getTime() : 0) - (a.computedAt ? a.computedAt.getTime() : 0))
    .slice(0, limit);
  const weeks = [...new Set(runs.map((r) => r.weekStart).filter((w): w is string => !!w))];
  if (weeks.length === 0) return [];
  const all = (await commissions.getAllRuns(db)).filter((r) => r.weekStart && weeks.includes(r.weekStart));
  const firstIds = weeks.map((w) => (all.find((r) => r.weekStart === w) as commissions.RunRecord).runId);
  const recalcs = await db.query<{ target_id: string; timestamp: Date; actor_id: string | null; after: string | null; details: string | null }>(
    `select distinct on (target_id) target_id, "timestamp", actor_id, "after", details from ops.audit_log
      where target_type = 'commission_runs' and action = $1 and target_id = any($2::text[])
      order by target_id, seq desc`,
    [ACTION, firstIds],
  );
  const lastRecalc = new Map(recalcs.map((r) => [r.target_id, r]));
  const names = new Map((await staff.getAll(db)).map((s) => [s.staffId, s.name]));

  const marks: WeekMark[] = weeks.map((w, i) => {
    const mine = all.filter((r) => r.weekStart === w);
    const firstId = firstIds[i] as string;
    const rec = lastRecalc.get(firstId);
    const times = mine.map((r) => r.computedAt).filter((d): d is Date => !!d);
    const lastComputed = times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null;
    let overpaid = 0;
    if (rec && rec.after) {
      try {
        const after = JSON.parse(rec.after) as { totals?: { overpaid?: number } };
        overpaid = roundMoney(after.totals?.overpaid ?? 0);
      } catch {
        overpaid = 0;
      }
    }
    let recalculable = true;
    try {
      weekOf(w, now);
    } catch {
      recalculable = false;
    }
    return {
      weekStart: w,
      weekEnd: (mine[0] as commissions.RunRecord).weekEnd,
      runIds: mine.map((r) => r.runId),
      firstRunId: firstId,
      firstComputedAt: (mine[0] as commissions.RunRecord).computedAt ? ((mine[0] as commissions.RunRecord).computedAt as Date).toISOString() : null,
      lastComputedAt: lastComputed ? lastComputed.toISOString() : null,
      recalculatedAt: rec ? new Date(rec.timestamp).toISOString() : null,
      recalculatedBy: rec ? rec.actor_id || "" : "",
      recalculatedByName: rec ? names.get(rec.actor_id || "") || rec.actor_id || "" : "",
      recalculationReason: rec ? rec.details || "" : "",
      overpaid,
      recalculable,
      salesChanged: false,
    };
  });

  // The weeks with a sale written after their last calculation (one query), then the truth for those.
  const since = marks.map((m) => {
    const t = [m.lastComputedAt, m.recalculatedAt].filter((x): x is string => !!x).map((x) => new Date(x).getTime());
    return new Date(t.length ? Math.max(...t) : 0);
  });
  const touched = await db.query<{ ws: string }>(
    `select w.ws::text as ws from unnest($1::date[], $2::date[], $3::timestamptz[]) as w(ws, we, since)
      where exists (select 1 from ops.sales s join ops.audit_log a on a.target_id = s.session_id
                     where s.date between w.ws and w.we and a.action = any($4::text[])
                       and a.target_type in ('till_sessions', 'sales') and a."timestamp" > w.since)`,
    [marks.map((m) => m.weekStart), marks.map((m) => m.weekEnd || m.weekStart), since, SALES_ACTIONS],
  );
  const touchedWeeks = new Set(touched.map((t) => t.ws));
  for (const m of marks) {
    if (!m.recalculable || !touchedWeeks.has(m.weekStart)) continue;
    const { preview: p } = await workOut(db, weekOf(m.weekStart, now), now);
    m.salesChanged = p.changes > 0;
  }
  return marks;
}
