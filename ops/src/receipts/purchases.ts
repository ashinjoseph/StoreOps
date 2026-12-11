// What each store spent in a month, with whom, against the month before (card UI-A1; ADR-0047). NEW in the
// Operations app (ADR-0023); ops/test/purchase-summary.test.ts is the specification.
//
// The owner asked for purchases "separately for the two stores", "in the dashboard". Two sources answer it,
// and they never overlap:
//   - the OLD LIST (receipts/legacy.ts), the owner's workbook brought in as history, for days BEFORE the
//     cut-over day: rows not superseded, with a business a person set;
//   - CONFIRMED RECEIPTS, for days FROM the cut-over day, counted by the one rule of the books
//     (review.BOOKS_JOIN_SQL), so a month's receipts equal the books and the bookkeeper's file to the cent.
// The two are only read side by side here; they are never stored together (ADR-0047). What either source
// leaves out of a month is counted and said: a receipt dated before the cut-over, an old row dated on it or
// after, a statement, a receipt waiting for its Canadian amount, an old row nobody sorted.
// Identity and role are the caller's (the session); time is the caller's `now` read in Toronto; SQL takes
// values as parameters only; amounts are summed by Postgres as exact decimals and answered in cents.
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import type { Config } from "../lib/config";
import { formatDate } from "../lib/dates";
import { BUSINESSES, displayName, isBusiness, normalise, type Business } from "./businesses";
import * as drafts from "./drafts";
import * as review from "./review";
import { BOOKS_JOIN_SQL, READ_ROLES, REVIEW_ROLES, type Actor } from "./review";

/** The day slips began (the switch to the Operations app, Dec 10, 2026): the old list counts before it, receipts from it. */
export const CUTOVER_DAY = "2026-12-10";
export const FIRST_MONTH = "2000-01";

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface SupplierTotal {
  /** `s:<supplier id>` for a supplier on the app's list, `k:<spelling key>` for an old-list spelling not linked to one, `n:<name>` otherwise. */
  key: string;
  name: string;
  cents: number;
  count: number;
  /** Of `count`, rows from the old list. */
  fromOldList: number;
}

export interface StoreMonth {
  business: Business;
  businessName: string;
  totalCents: number;
  /** Purchases counted: receipts that count on the books plus old-list rows. */
  count: number;
  receiptsCents: number;
  oldListCents: number;
  fromReceipts: number;
  fromOldList: number;
  previous: { month: string; totalCents: number; count: number };
  /** This month only: last month from its 1st to the same day as today, counted the same way. */
  sameDaysLastMonth: { toDay: number; totalCents: number } | null;
  suppliers: SupplierTotal[];
  /** Confirmed receipts dated in this month but before the cut-over day: not added (the old list covers those days). */
  earlyReceipts: number;
  /** Old-list rows dated in this month on or after the cut-over day: not added (receipts cover those days). */
  lateOldRows: number;
  statements: number;
  waiting: number;
  creditNotes: number;
  /** Everything counted otherwise or left out, each with its count and words. Nothing is left out silently. */
  notes: Array<{ about: "credit_note" | "foreign" | "waiting" | "statement" | "early_receipt" | "late_old_row"; count: number; words: string }>;
}

export interface PurchaseSummary {
  month: string;
  label: string;
  previousMonth: string;
  /** Whether `month` is this month in Toronto (then there is no next month to show). */
  current: boolean;
  cutover: string;
  stores: StoreMonth[];
  /** Old-list rows dated in this month (before the cut-over) that no person has given a store. */
  unsorted: { rows: number; cents: number };
  /** Originals waiting for their figures or read and not confirmed: they count nowhere yet. */
  toFile: number;
  canAdd: boolean;
}

/** "2026-12" → { y: 2026, m: 12 }. */
function parts(month: string): { y: number; m: number } {
  const x = MONTH.exec(month) as RegExpExecArray;
  return { y: Number(x[1]), m: Number(x[2]) };
}
const pad = (k: number): string => String(k).padStart(2, "0");
const monthOf = (y: number, m: number): string => `${y}-${pad(m)}`;
/** The month `k` months after (k may be negative). */
export function addMonths(month: string, k: number): string {
  const { y, m } = parts(month);
  const i = y * 12 + (m - 1) + k;
  return monthOf(Math.floor(i / 12), (i % 12) + 1);
}
const firstDay = (month: string): string => `${month}-01`;
export const monthLabel = (month: string): string => `${MONTH_NAMES[parts(month).m - 1]} ${parts(month).y}`;
/** "Dec 10" for a YYYY-MM-DD. */
const shortDay = (day: string): string => `${SHORT_MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
const plural = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`;

function notesOf(s: Pick<StoreMonth, "creditNotes" | "waiting" | "statements" | "earlyReceipts" | "lateOldRows">, foreign: number): StoreMonth["notes"] {
  const cut = shortDay(CUTOVER_DAY);
  const notes: StoreMonth["notes"] = [];
  if (s.creditNotes > 0) notes.push({ about: "credit_note", count: s.creditNotes, words: `${plural(s.creditNotes, "credit note", "credit notes")} counted as minus` });
  if (foreign > 0) notes.push({ about: "foreign", count: foreign, words: `${plural(foreign, "receipt", "receipts")} in another currency counted by the Canadian amount paid` });
  if (s.waiting > 0) notes.push({ about: "waiting", count: s.waiting, words: `${plural(s.waiting, "receipt", "receipts")} in another currency waiting for the Canadian amount paid: not counted until it is added` });
  if (s.statements > 0) notes.push({ about: "statement", count: s.statements, words: `${plural(s.statements, "statement", "statements")} kept on file and not counted (the invoices on a statement are counted themselves)` });
  if (s.earlyReceipts > 0)
    notes.push({ about: "early_receipt", count: s.earlyReceipts, words: `${plural(s.earlyReceipts, "receipt", "receipts")} dated before ${cut} not added: the old list covers the days before ${cut}` });
  if (s.lateOldRows > 0)
    notes.push({ about: "late_old_row", count: s.lateOldRows, words: `${plural(s.lateOldRows, "row", "rows")} of the old list dated ${cut} or later not added: receipts cover the days from ${cut}` });
  return notes;
}

/**
 * One month for both stores (or one, with `business`): admin, manager, payroll admin. `{ month?: "YYYY-MM",
 * business?: "cstore" | "vape" }`; no month is this month in Toronto. Four statements, whatever the month.
 */
export async function summary(db: Db, input: Record<string, unknown>, actor: Actor, config: Config, now: Date): Promise<PurchaseSummary> {
  if (!READ_ROLES.includes(actor.role)) throw new Error("Only an admin, a manager or a payroll admin can see what the stores bought.");
  const today = formatDate(now);
  const thisMonth = today.slice(0, 7);
  const raw = input["month"];
  const month = raw === undefined || raw === null || raw === "" ? thisMonth : typeof raw === "string" && MONTH.test(raw) ? raw : null;
  if (month === null) throw new Error("month must be a month written YYYY-MM.");
  if (month > thisMonth) throw new Error(`${monthLabel(month)} has not started yet.`);
  if (month < FIRST_MONTH) throw new Error("There is nothing before the year 2000.");
  const b = input["business"];
  if (b !== undefined && b !== null && b !== "" && !isBusiness(b)) throw new Error("business must be cstore or vape, or left out for both.");
  const only: Business | null = isBusiness(b) ? b : null;

  const prev = addMonths(month, -1);
  const prevStart = firstDay(prev);
  const start = firstDay(month);
  const next = firstDay(addMonths(month, 1));
  const current = month === thisMonth;
  // Last month from its 1st to today's day of the month (a 31st compared with a 30-day month is the whole month).
  const toDay = Number(today.slice(8, 10));
  const { y: py, m: pm } = parts(prev);
  const prevDays = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const sameEnd = current ? `${prev}-${pad(Math.min(toDay, prevDays))}` : start;
  const params = [only, prevStart, start, next, CUTOVER_DAY, sameEnd, current];

  const receipts = await db.query<{
    business: Business;
    this_month: boolean;
    early: boolean;
    supplier_id: string | null;
    name: string;
    cents: string;
    same_cents: string;
    counted: number;
    waiting: number;
    statements: number;
    credit_notes: number;
    foreign: number;
  }>(
    `select p.business, (p.receipt_date >= $3::date) as this_month, (p.receipt_date < $5::date) as early,
            p.supplier_id, coalesce(s.display_name, p.supplier_name, '') as name,
            round(coalesce(sum(b.total), 0) * 100)::bigint::text as cents,
            round(coalesce(sum(b.total) filter (where $7::boolean and p.receipt_date < $3::date and p.receipt_date <= $6::date), 0) * 100)::bigint::text as same_cents,
            count(*) filter (where g.grp in ('counted', 'credit_note', 'foreign'))::int as counted,
            count(*) filter (where g.grp = 'waiting')::int as waiting,
            count(*) filter (where g.grp = 'statement')::int as statements,
            count(*) filter (where g.grp = 'credit_note' or (g.grp = 'foreign' and p.document_kind is not distinct from 'credit_note'))::int as credit_notes,
            count(*) filter (where g.grp = 'foreign')::int as foreign
       from ops.purchase_receipts p
       ${BOOKS_JOIN_SQL}
       left join ops.suppliers s on s.supplier_id = p.supplier_id
      where p.status = 'confirmed' and p.receipt_date >= $2::date and p.receipt_date < $4::date
        and ($1::text is null or p.business = $1::text)
      group by 1, 2, 3, 4, 5`,
    params,
  );
  const old = await db.query<{ business: Business | null; this_month: boolean; late: boolean; supplier_id: string | null; display_name: string | null; spelling_key: string; text: string; cents: string; same_cents: string; n: number }>(
    `select p.business, (p.purchase_date >= $3::date) as this_month, (p.purchase_date >= $5::date) as late,
            p.supplier_id, s.display_name, p.spelling_key, mode() within group (order by p.supplier_text) as text,
            round(sum(p.amount) * 100)::bigint::text as cents,
            round(coalesce(sum(p.amount) filter (where $7::boolean and p.purchase_date < $3::date and p.purchase_date <= $6::date), 0) * 100)::bigint::text as same_cents,
            count(*)::int as n
       from ops.legacy_purchases p
       left join ops.suppliers s on s.supplier_id = p.supplier_id
      where p.superseded_at is null and p.purchase_date >= $2::date and p.purchase_date < $4::date
        and ($1::text is null or p.business = $1::text or p.business is null)
      group by 1, 2, 3, 4, 5, 6`,
    params,
  );
  const toFile = await db.one<{ n: number }>("select count(*)::int as n from ops.receipt_originals where status in ('waiting', 'drafted')");

  const stores: StoreMonth[] = [];
  let unsortedRows = 0;
  let unsortedCents = 0;
  for (const r of old) {
    if (r.business === null && r.this_month && !r.late) {
      unsortedRows += r.n;
      unsortedCents += Number(r.cents);
    }
  }
  for (const business of BUSINESSES) {
    if (only !== null && business !== only) continue;
    const suppliers = new Map<string, SupplierTotal>();
    const add = (key: string, name: string, cents: number, count: number, fromOld: number): void => {
      const s = suppliers.get(key) ?? { key, name, cents: 0, count: 0, fromOldList: 0 };
      s.cents += cents;
      s.count += count;
      s.fromOldList += fromOld;
      suppliers.set(key, s);
    };
    const st = { receiptsCents: 0, oldListCents: 0, fromReceipts: 0, fromOldList: 0, earlyReceipts: 0, lateOldRows: 0, statements: 0, waiting: 0, creditNotes: 0, foreign: 0 };
    const pv = { cents: 0, count: 0 };
    let sameCents = 0;
    for (const r of receipts) {
      if (r.business !== business) continue;
      if (r.early) {
        // Before the cut-over: the old list covers those days. Counted in this month's words only.
        if (r.this_month) st.earlyReceipts += r.counted + r.waiting + r.statements;
        continue;
      }
      if (r.this_month) {
        st.receiptsCents += Number(r.cents);
        st.fromReceipts += r.counted;
        st.statements += r.statements;
        st.waiting += r.waiting;
        st.creditNotes += r.credit_notes;
        st.foreign += r.foreign;
        if (r.counted > 0) add(r.supplier_id ? `s:${r.supplier_id}` : `n:${r.name.trim().toLowerCase()}`, r.name || "Supplier not written", Number(r.cents), r.counted, 0);
      } else {
        pv.cents += Number(r.cents);
        pv.count += r.counted;
        sameCents += Number(r.same_cents);
      }
    }
    for (const r of old) {
      if (r.business !== business) continue;
      if (r.late) {
        if (r.this_month) st.lateOldRows += r.n;
        continue;
      }
      if (r.this_month) {
        st.oldListCents += Number(r.cents);
        st.fromOldList += r.n;
        const key = r.supplier_id ? `s:${r.supplier_id}` : `k:${r.spelling_key}`;
        const name = r.supplier_id ? (r.display_name ?? r.text) : r.text.trim() === "" ? "Supplier not written" : r.text.trim().replace(/\s+/g, " ");
        add(key, name, Number(r.cents), r.n, r.n);
      } else {
        pv.cents += Number(r.cents);
        pv.count += r.n;
        sameCents += Number(r.same_cents);
      }
    }
    // A name from a receipt (the supplier's own) wins over an old-list spelling for the same supplier.
    for (const r of receipts) if (r.business === business && r.supplier_id && suppliers.has(`s:${r.supplier_id}`) && r.name) (suppliers.get(`s:${r.supplier_id}`) as SupplierTotal).name = r.name;
    const list = [...suppliers.values()].sort((x, y) => y.cents - x.cents || x.name.localeCompare(y.name) || x.key.localeCompare(y.key));
    stores.push({
      business,
      businessName: displayName(config, business),
      totalCents: st.receiptsCents + st.oldListCents,
      count: st.fromReceipts + st.fromOldList,
      receiptsCents: st.receiptsCents,
      oldListCents: st.oldListCents,
      fromReceipts: st.fromReceipts,
      fromOldList: st.fromOldList,
      previous: { month: prev, totalCents: pv.cents, count: pv.count },
      sameDaysLastMonth: current ? { toDay, totalCents: sameCents } : null,
      suppliers: list,
      earlyReceipts: st.earlyReceipts,
      lateOldRows: st.lateOldRows,
      statements: st.statements,
      waiting: st.waiting,
      creditNotes: st.creditNotes,
      notes: notesOf(st, st.foreign),
    });
  }
  return {
    month,
    label: monthLabel(month),
    previousMonth: prev,
    current,
    cutover: CUTOVER_DAY,
    stores,
    unsorted: { rows: unsortedRows, cents: unsortedCents },
    toFile: toFile.n,
    canAdd: REVIEW_ROLES.includes(actor.role),
  };
}

// ── A slip filed in one step (card UI-B1; ADR-0048) ────────
// The long path is: enter the figures (a person's reading), correct it with the store and the supplier, confirm. A
// person who adds a slip and types its figures at once is the person confirming it (ADR-0029), so this takes the
// same three steps, in one transaction, through the same code: the same rows, checks and audit actions. The store
// is the person's choice (ADR-0048 is the exception to ADR-0027 point 2, for this path only); the signs still run,
// and a check that fails (a possible duplicate, a date in the future, the signs pointing at the other store)
// stops it with nothing written, so the person can say why and send it again with a reason.

export interface QuickInput {
  originalId?: unknown;
  business?: unknown;
  supplierId?: unknown;
  supplierName?: unknown;
  total?: unknown;
  hst?: unknown;
  date?: unknown;
  reason?: unknown;
}
export type QuickResult =
  | { done: true; receipt: { id: string; business: Business; businessName: string; supplier: string; total: string; date: string }; message: string; undo: { receiptId: string } }
  | { done: false; reasonNeeded: boolean; adminOnly: boolean; failed: Array<{ check: string; words: string }>; why: string[] };

const ORIGINAL = /^ro[0-9a-f]{24}$/;
const SUPPLIER = /^sp[0-9a-f]{20}$/;
const SAVEPOINT = "quick_purchase";

/** Admin or manager: one slip from a waiting original to the books of the store the person chose. */
export async function quickPurchase(tx: Tx, input: QuickInput, actor: Actor, config: Config, now: Date): Promise<QuickResult> {
  if (!REVIEW_ROLES.includes(actor.role)) throw new Error("Only an admin or a manager can add a purchase to the books.");
  const originalId = typeof input.originalId === "string" && ORIGINAL.test(input.originalId) ? input.originalId : null;
  if (originalId === null) throw new Error("No receipt original with that id.");
  if (!isBusiness(input.business)) throw new Error("Choose the store: cstore or vape.");
  const business: Business = input.business;
  const total = typeof input.total === "string" || typeof input.total === "number" ? String(input.total).trim() : "";
  if (total === "" || drafts.parseMoney(total) === null) throw new Error("Type the total paid, in dollars and cents (for example 82.14).");
  const hstRaw = input.hst === undefined || input.hst === null ? "" : String(input.hst).trim();
  if (hstRaw !== "" && drafts.parseMoney(hstRaw) === null) throw new Error("The HST must be in dollars and cents (for example 9.45), or left blank.");
  const date = typeof input.date === "string" ? drafts.realDay(input.date.trim()) : null;
  if (date === null) throw new Error("Give the date on the slip, written YYYY-MM-DD.");
  const sid = typeof input.supplierId === "string" && SUPPLIER.test(input.supplierId) ? input.supplierId : null;
  const typed = typeof input.supplierName === "string" ? input.supplierName.trim().replace(/\s+/g, " ") : "";
  if (sid === null && typed === "") throw new Error("Choose the supplier, or type its name.");

  const orig = await tx.maybeOne<{ status: string }>("select status from ops.receipt_originals where receipt_id = $1", [originalId]);
  if (orig === null) throw new Error("No receipt original with that id.");
  if (orig.status === "confirmed") throw new Error("That slip is already on the books.");
  if (orig.status === "set_aside") throw new Error("That original is set aside (it is not a receipt). Put it back first.");
  if (orig.status !== "waiting") throw new Error("That slip has already been read: open it on the Receipts screen to review it.");

  // Everything below is undone when a check stops it: nothing at all is written then (a new supplier included).
  await tx.query(`savepoint ${SAVEPOINT}`);
  let supplier: { id: string; displayName: string };
  if (sid !== null) {
    const s = await drafts.supplierById(tx, sid);
    if (s === null) throw new Error("No supplier with that id.");
    if (!s.active) throw new Error(`${s.displayName} is no longer an active supplier: choose another, or make it active again on the supplier list.`);
    supplier = { id: s.id, displayName: s.displayName };
  } else {
    const key = normalise(typed);
    const rows = await tx.query<{ supplier_id: string; display_name: string }>(
      `select distinct s.supplier_id, s.display_name
         from ops.suppliers s left join ops.supplier_names n on n.supplier_id = s.supplier_id and n.removed_at is null
        where s.active and (s.display_key = $1 or n.name_key = $1)`,
      [key],
    );
    if (rows.length > 1) throw new Error(`More than one supplier on the list is called "${typed}": choose one from the list.`);
    const one = rows[0];
    supplier = one !== undefined ? { id: one.supplier_id, displayName: one.display_name } : (await review.createSupplier(tx, { displayName: typed }, actor, now)).supplier;
  }
  const last = await tx.maybeOne<{ kind: string }>(
    "select kind from ops.purchase_receipts where supplier_id = $1 and status = 'confirmed' and kind is not null order by confirmed_at desc, purchase_id desc limit 1",
    [supplier.id],
  );
  const fields: Record<string, unknown> = {
    original_id: originalId,
    supplier: { name: typed !== "" ? typed : supplier.displayName },
    date,
    kind: last?.kind ?? "stock",
    amounts: hstRaw === "" ? { total } : { total, hst: hstRaw },
  };
  const read = await drafts.propose(tx, fields, { kind: "person", staffId: actor.staffId }, config, now);
  const corrected = await review.saveCorrection(tx, { ...fields, draft_id: read.draft.id, business, supplier_id: supplier.id }, actor, config, now);
  const state = corrected.review.confirm;
  const draft = corrected.review.draft;
  if (state === null || draft === null) throw new Error("The slip could not be read back.");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const stop = state.missing.length > 0 || state.why.length > 0 || (state.reasonNeeded && reason === "");
  if (stop) {
    await tx.query(`rollback to savepoint ${SAVEPOINT}`);
    return {
      done: false,
      reasonNeeded: state.reasonNeeded,
      adminOnly: state.adminOnly,
      failed: state.failed.map((c) => ({ check: c.check, words: c.words })),
      why: [...state.why, ...(state.missing.length > 0 ? [`To add it, settle ${state.missing.join(", ")}.`] : [])],
    };
  }
  const done = await review.confirm(tx, { originalId, draftId: draft.id, reason: state.reasonNeeded ? reason : undefined, learnSigns: [], rememberSpelling: false }, actor, config, now);
  await tx.query(`release savepoint ${SAVEPOINT}`);
  return {
    done: true,
    receipt: { id: done.receipt.id, business, businessName: displayName(config, business), supplier: supplier.displayName, total: drafts.centsText(drafts.parseMoney(total) as number), date },
    message: done.message,
    undo: { receiptId: done.receipt.id },
  };
}

// ── A reading confirmed as it is (Dec 11, the owner) ──
// An assistant's reading waits in "Read, waiting for review". The owner found the review too many steps for a
// reading that is right: open it, check the figures, confirm. This takes the live draft AS IT WAS READ, settles
// only what the review itself would pre-choose (the supplier on the list for the printed name, or a new one made
// from it; the business the signs decided, else the person's tap, else the review's pre-choice; the kind of the
// supplier's last receipt, else stock), runs the same checks, and confirms, remembering the printed name as a
// spelling of the supplier when the review would offer that. Anything the checks or the confirm
// rule stop is answered in words and NOTHING is written (a new supplier included): the person then checks every
// field in the full review. The confirm rules are the review's own (ADR-0029): a failed check needs a reason, a
// duplicate of a receipt on the books is an admin's, a copy is refused.

export interface ReadingInput {
  originalId?: unknown;
  business?: unknown;
  reason?: unknown;
}
export type ReadingResult =
  | { done: true; receipt: { id: string; business: Business; businessName: string; supplier: string; total: string; date: string | null }; message: string; next: { originalId: string } | null; undo: { receiptId: string } }
  | { done: false; needBusiness: boolean; reasonNeeded: boolean; adminOnly: boolean; failed: Array<{ check: string; words: string }>; why: string[] };

const READING_SAVEPOINT = "confirm_reading";

/** Admin or manager: the live draft of an original, confirmed as read, in one step. */
export async function confirmReading(tx: Tx, input: ReadingInput, actor: Actor, config: Config, now: Date): Promise<ReadingResult> {
  if (!REVIEW_ROLES.includes(actor.role)) throw new Error("Only an admin or a manager can add a purchase to the books.");
  const originalId = typeof input.originalId === "string" && ORIGINAL.test(input.originalId) ? input.originalId : null;
  if (originalId === null) throw new Error("No receipt original with that id.");
  const chosen = input.business === undefined || input.business === null || input.business === "" ? null : input.business;
  if (chosen !== null && !isBusiness(chosen)) throw new Error("Choose the store: cstore or vape.");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";

  const before = await review.getReview(tx, originalId, actor, config, now);
  if (before.onBooks !== null) throw new Error("That slip is already on the books.");
  const d = before.draft;
  if (d === null) throw new Error("That slip has not been read yet: enter its figures by hand.");

  await tx.query(`savepoint ${READING_SAVEPOINT}`);
  const stop = async (r: Omit<Extract<ReadingResult, { done: false }>, "done">): Promise<ReadingResult> => {
    await tx.query(`rollback to savepoint ${READING_SAVEPOINT}`);
    return { done: false, ...r };
  };

  // The business: the person's tap wins; else what the signs decided; else the review's pre-choice.
  const business: Business | null = (chosen as Business | null) ?? d.business.key ?? before.preChosen.business?.key ?? null;
  if (business === null) return stop({ needBusiness: true, reasonNeeded: false, adminOnly: false, failed: [], why: ["Choose the store it was bought for."] });

  // The supplier: the one the reading matched, else the one the review would pre-choose, else a new one made from the printed name.
  let supplier: { id: string; displayName: string } | null = null;
  if (d.supplier.id !== null) supplier = { id: d.supplier.id, displayName: d.supplier.listedName ?? d.supplier.name ?? "" };
  else if (before.preChosen.supplier !== null) supplier = before.preChosen.supplier;
  else if (d.supplier.name !== null && d.supplier.name.trim() !== "") supplier = (await review.createSupplier(tx, { displayName: d.supplier.name.trim().replace(/\s+/g, " ") }, actor, now)).supplier;
  if (supplier === null) return stop({ needBusiness: false, reasonNeeded: false, adminOnly: false, failed: [], why: ["The supplier's name was not read: check every field and choose it."] });

  let kind = d.kind;
  if (kind === null && d.document.kind !== "statement") {
    const last = await tx.maybeOne<{ kind: string }>(
      "select kind from ops.purchase_receipts where supplier_id = $1 and status = 'confirmed' and kind is not null order by confirmed_at desc, purchase_id desc limit 1",
      [supplier.id],
    );
    kind = last?.kind ?? "stock";
  }

  // A new reading only when something had to be settled: the figures themselves are never changed here.
  let after = before;
  if (d.supplier.id !== supplier.id || d.business.key !== business || d.kind !== kind) {
    const fields = drafts.readFields({ ...drafts.inputOf(d), kind });
    await drafts.writeReading(tx, fields, { kind: "person", staffId: actor.staffId }, { mode: "correct", draftId: d.id, business, supplierId: supplier.id }, config, now);
    after = await review.getReview(tx, originalId, actor, config, now);
  }
  const state = after.confirm;
  const draft = after.draft;
  if (state === null || draft === null) throw new Error("The slip could not be read back.");
  const why = [...state.why];
  if (state.missing.length > 0) why.push(`To add it, settle ${state.missing.join(", ")}: check every field.`);
  if (state.revision !== null) why.push("It looks like an updated invoice of a receipt already on the books: check every field to say whether it replaces it.");
  if (why.length > 0 || (state.reasonNeeded && reason === "")) {
    return stop({ needBusiness: false, reasonNeeded: state.reasonNeeded, adminOnly: state.adminOnly, failed: state.failed.map((c) => ({ check: c.check, words: c.words })), why });
  }
  // The printed name remembered as a spelling of the supplier, as the review offers it (ticked) when the name is
  // not yet anyone's: an invoice printed the same way is then matched without anyone choosing.
  const remember = after.spelling !== null && after.spelling.offered && after.spelling.ticked;
  const done = await review.confirm(tx, { originalId, draftId: draft.id, reason: state.reasonNeeded ? reason : undefined, learnSigns: [], rememberSpelling: remember }, actor, config, now);
  await tx.query(`release savepoint ${READING_SAVEPOINT}`);
  return {
    done: true,
    receipt: { id: done.receipt.id, business, businessName: displayName(config, business), supplier: supplier.displayName, total: draft.amounts.total, date: draft.date },
    message: done.message,
    next: done.next,
    undo: { receiptId: done.receipt.id },
  };
}

