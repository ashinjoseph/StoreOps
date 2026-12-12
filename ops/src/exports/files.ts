// The three downloads of the Operations app (card S2; ADR-0043), what each holds, who may make it, and the
// one SQL statement each is read with. NEW in the Operations app (ADR-0023): the old app has no download.
// ops/test/exports.test.ts is the specification; docs/guides/exports.md is the owner's guide, column by column.
//
//   books  Receipts, On the books: one row per receipt on the books of ONE business, by receipt date. A voided
//          or replaced receipt is not a row (it is not on the books); the option "with voided and replaced"
//          adds them, with a status. The figures that count are the books' own (BOOKS_JOIN_SQL, the one rule
//          the screen's totals use), so the file's sums are the screen's to the cent.
//   purchases  Receipts, the Purchases card (Dec 11): one row per purchase the card counts, for ONE store: the old
//          list's rows dated before CUTOVER_DAY and receipts on the books dated from it (ADR-0047). The old list
//          is never in the books file; this file is the card's, so its sum is the card's total to the cent.
//   pay    Payroll / History: one row per payment item (a worked day or a bonus paid), by the day paid, every
//          person, voided payments included and marked. Only someone who may see everyone's pay
//          (viewerCanSeePay: admin, payroll admin).
//   sales  Sales: one row per close (a till's day; the cstore's two shifts are two closes), by date, one till
//          or both, the figures in the close's own card shape, the cash counted and the variance.
//
// Every file is for a range of days (from and to, both included, at most RANGE_MAX_DAYS) and at most MAX_ROWS
// rows: beyond that the file is refused with words, never cut. Each is read by ONE select (so it is one
// consistent snapshot by itself) with values as parameters only; the number of rows is counted by the same
// statement wrapped in count(*).
import { requireRole, viewerCanSeePay, payViewerRefusal } from "../auth/roles";
import type { Session } from "../auth/types";
import type { Db } from "../db/client";
import type { Config } from "../lib/config";
import { roundMoney } from "../lib/money";
import { totalForRow } from "../modules/sales";
import { BUSINESSES, displayName, isBusiness, type Business } from "../receipts/businesses";
import { KINDS } from "../receipts/drafts";
import { CUTOVER_DAY } from "../receipts/purchases";
import { BOOKS_JOIN_SQL, READ_ROLES } from "../receipts/review";
import type { Column } from "./csv";

export const FILES = ["books", "purchases", "pay", "sales"] as const;
export type FileKind = (typeof FILES)[number];
export const isFileKind = (v: unknown): v is FileKind => typeof v === "string" && (FILES as readonly string[]).includes(v);

/** The longest range a file may cover, in days, both ends included. */
export const RANGE_MAX_DAYS = 370;
/** The most rows a file may have. More is refused, never cut. */
export const MAX_ROWS = 20_000;

/** Who may make each file (the router lets admin, manager and payroll admin call; this decides per file). */
export const SALES_ROLES: readonly string[] = ["admin", "manager", "payroll_admin"];
export const BOOKS_ROLES: readonly string[] = READ_ROLES;

/** Exactly one export: what the ticket is for, and nothing else. */
export interface ExportSpec {
  file: FileKind;
  from: string;
  to: string;
  /** books: the business (required). sales: one till, or null for both. pay: always null. */
  business: Business | null;
  /** books only: the kind of purchase the screen is filtered by, or null. */
  kind: string | null;
  /** books only: voided and replaced receipts added, with a status. */
  withVoided: boolean;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Days since the epoch of a real "YYYY-MM-DD", or null. */
function dayNumber(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = DAY.exec(v);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t / 86_400_000;
}

/** The page's request, checked: a spec, or the reason in words (thrown as a plain Error by the caller). */
export function parseSpec(input: unknown): { ok: true; spec: ExportSpec } | { ok: false; error: string } {
  const o = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const file = o["file"];
  if (!isFileKind(file)) return { ok: false, error: "Choose a file: books, purchases, pay or sales." };
  const from = dayNumber(o["from"]);
  const to = dayNumber(o["to"]);
  if (from === null || to === null) return { ok: false, error: "Give the first and the last day of the file as dates (YYYY-MM-DD)." };
  if (to < from) return { ok: false, error: "The last day is before the first day." };
  if (to - from + 1 > RANGE_MAX_DAYS) return { ok: false, error: `A file covers at most ${RANGE_MAX_DAYS} days. Choose a shorter range, or make two files.` };
  const b = o["business"];
  let business: Business | null = null;
  if (file === "books" || file === "purchases") {
    if (!isBusiness(b)) return { ok: false, error: "Choose one business: cstore or vape. The two are never in one file." };
    business = b;
  } else if (file === "sales") {
    if (b !== undefined && b !== null && b !== "") {
      if (!isBusiness(b)) return { ok: false, error: "Choose a till: cstore, vape, or both." };
      business = b;
    }
  }
  const k = o["kind"];
  let kind: string | null = null;
  if (file === "books" && k !== undefined && k !== null && k !== "") {
    if (typeof k !== "string" || !(KINDS as readonly string[]).includes(k)) return { ok: false, error: `kind must be one of ${KINDS.join(", ")}.` };
    kind = k;
  }
  const withVoided = file === "books" && o["withVoided"] === true;
  return { ok: true, spec: { file, from: o["from"] as string, to: o["to"] as string, business, kind, withVoided } };
}

/** Throws the router's own FORBIDDEN (or NOT_LOGGED_IN) unless this person may make this file now. */
export function requireMayMake(session: Session | null | undefined, file: FileKind): Session {
  if (file === "pay") {
    if (!session) throw new Error("NOT_LOGGED_IN");
    if (!viewerCanSeePay(session)) throw new Error(payViewerRefusal(session.role));
    return session;
  }
  requireRole(session, file === "books" || file === "purchases" ? BOOKS_ROLES : SALES_ROLES);
  return session as Session;
}

/** May this person make this file now (the same rule, as a yes or no). */
export function mayMake(session: Session | null | undefined, file: FileKind): boolean {
  try {
    requireMayMake(session, file);
    return true;
  } catch {
    return false;
  }
}

/** The file's name: plain letters, digits and dashes only. */
export function fileName(spec: ExportSpec): string {
  if (spec.file === "books") return `books-${spec.business}${spec.withVoided ? "-with-voided" : ""}-${spec.from}-${spec.to}.csv`;
  if (spec.file === "purchases") return `purchases-${spec.business}-${spec.from}-${spec.to}.csv`;
  if (spec.file === "pay") return `pay-${spec.from}-${spec.to}.csv`;
  return `sales-${spec.business ?? "both"}-${spec.from}-${spec.to}.csv`;
}

/** The export as written to the audit log: what was asked, never what was in it. */
export function auditOf(spec: ExportSpec, rows: number): Record<string, unknown> {
  return { file: spec.file, from: spec.from, to: spec.to, business: spec.business, ...(spec.kind ? { kind: spec.kind } : {}), ...(spec.file === "books" ? { withVoided: spec.withVoided } : {}), rows };
}

// ── The statements ─────────────────────────────────────────

interface Statement {
  sql: string;
  params: unknown[];
}

// What the Purchases card counts (receipts/purchases.ts summary): the old list's rows not superseded, of this
// store, dated before the cut-over; and receipts confirmed, of this store, dated from it, counted by the books'
// one rule (a statement and one waiting for its Canadian amount are not counted; a credit note is minus).
function purchasesStatement(spec: ExportSpec): Statement {
  return {
    sql: `select * from (
            select p.receipt_date as day, p.business, coalesce(s.display_name, p.supplier_name) as supplier,
                   b.total::numeric(14, 2)::text as amount, 2 as source, p.invoice_number as note, p.purchase_id as ref, p.confirmed_at as at
              from ops.purchase_receipts p
              ${BOOKS_JOIN_SQL}
              left join ops.suppliers s on s.supplier_id = p.supplier_id
             where p.status = 'confirmed' and g.grp in ('counted', 'credit_note', 'foreign') and p.business = $1
               and p.receipt_date >= greatest($2::date, $4::date) and p.receipt_date <= $3::date
            union all
            select l.purchase_date, l.business, coalesce(s.display_name, l.supplier_text), l.amount::numeric(14, 2)::text, 1, nullif(l.note, ''), l.row_id, null::timestamptz
              from ops.legacy_purchases l
              left join ops.suppliers s on s.supplier_id = l.supplier_id
             where l.superseded_at is null and l.business = $1
               and l.purchase_date >= $2::date and l.purchase_date <= $3::date and l.purchase_date < $4::date
          ) q order by day, source, at, ref`,
    params: [spec.business, spec.from, spec.to, CUTOVER_DAY],
  };
}

function booksStatement(spec: ExportSpec): Statement {
  return {
    sql: `select p.purchase_id, p.receipt_date, p.business, coalesce(s.display_name, p.supplier_name) as supplier, p.invoice_number, p.kind, p.document_kind, g.grp,
                 b.subtotal::numeric(14, 2)::text as books_subtotal, b.hst::numeric(14, 2)::text as books_hst, b.total::numeric(14, 2)::text as books_total,
                 p.other_total::text as other_total, p.total::text as printed_total, p.currency, p.paid_how,
                 coalesce(c.name, p.confirmed_by) as confirmed_by, p.confirmed_at, p.status,
                 coalesce(v.name, p.voided_by) as voided_by, p.voided_at, p.void_reason,
                 (select r.purchase_id from ops.purchase_receipts r where r.replaces = p.purchase_id and r.status in ('confirmed', 'voided') order by r.confirmed_at, r.purchase_id limit 1) as replaced_by
            from ops.purchase_receipts p
            ${BOOKS_JOIN_SQL}
            left join ops.suppliers s on s.supplier_id = p.supplier_id
            left join ops.staff c on c.staff_id = p.confirmed_by
            left join ops.staff v on v.staff_id = p.voided_by
           where p.business = $1 and p.status = any($2::text[])
             and p.receipt_date >= $3::date and p.receipt_date <= $4::date
             and ($5::text is null or p.kind = $5)
           order by p.receipt_date, p.confirmed_at, p.purchase_id`,
    params: [spec.business, spec.withVoided ? ["confirmed", "voided"] : ["confirmed"], spec.from, spec.to, spec.kind],
  };
}

function payStatement(spec: ExportSpec): Statement {
  return {
    sql: `select p.payment_id, p.paid_on, coalesce(st.name, p.staff_id) as person, i.item_id, i.item_type, i.amount::text as item_amount, p.total_amount::text as payment_total,
                 a.date as worked_day, a.hours_worked::text as hours, a.rate_at_attendance::text as rate,
                 bo.type as bonus_type, bo.date as bonus_date, bo.reason as bonus_reason, i.notes as item_notes,
                 p.method, coalesce(r.name, p.recorded_by) as paid_by, p.voided_at, p.void_reason
            from ops.payments p
            left join ops.payment_items i on i.payment_id = p.payment_id
            left join ops.staff st on st.staff_id = p.staff_id
            left join ops.attendance a on i.item_type = 'shift' and a.attendance_id = i.ref_id
            left join ops.bonuses bo on i.item_type = 'bonus' and bo.bonus_id = i.ref_id
            left join ops.staff r on r.staff_id = p.recorded_by
           where p.paid_on >= $1::date and p.paid_on <= $2::date
           order by p.paid_on, p.seq, i.ref_id collate "C", i.item_id collate "C"`,
    params: [spec.from, spec.to],
  };
}

function salesStatement(spec: ExportSpec): Statement {
  return {
    sql: `select s.sales_id, s.date, s.company, coalesce(st.name, s.staff_id) as cashier,
                 s.cash_sales, s.credit_card_sales, s.debit_card_sales, s.card_total_sales,
                 s.misc_cash_sales, s.misc_credit_sales, s.misc_debit_sales, s.misc_card_sales, s.etransfer_sales, s.cashback_paid,
                 t.closing_cash_counted, t.expected_cash, t.closing_variance, t.variance_status
            from ops.sales s
            left join ops.till_sessions t on t.session_id = s.session_id
            left join ops.staff st on st.staff_id = s.staff_id
           where s.date >= $1::date and s.date <= $2::date and ($3::text is null or s.company = $3)
           order by s.date, s.company, s.seq`,
    params: [spec.from, spec.to, spec.business],
  };
}

function statementOf(spec: ExportSpec): Statement {
  return spec.file === "books" ? booksStatement(spec) : spec.file === "purchases" ? purchasesStatement(spec) : spec.file === "pay" ? payStatement(spec) : salesStatement(spec);
}

/** How many rows the file would have now. One statement. */
export async function countRows(db: Db, spec: ExportSpec): Promise<number> {
  const s = statementOf(spec);
  return (await db.one<{ n: number }>(`select count(*)::int as n from (${s.sql}) q`, s.params)).n;
}

/** The refusal of a file over MAX_ROWS, in words (the same from the call and from the route). */
export const TOO_MANY_ROWS = "This file would have more than 20,000 rows, more than one file holds (20,000). Choose a shorter range and make two files. Nothing was made.";

// ── The rows ───────────────────────────────────────────────

const KIND_WORDS: Readonly<Record<string, string>> = { stock: "Stock for resale", supplies: "Supplies", equipment: "Equipment", licences_fees: "Licences and fees", other: "Other" };
const DOCUMENT_WORDS: Readonly<Record<string, string>> = { receipt: "Receipt", invoice: "Invoice", credit_note: "Credit note", statement: "Statement", other: "Other" };
const COUNTS_WORDS: Readonly<Record<string, string>> = {
  counted: "Counted",
  credit_note: "Credit note: counted as minus",
  foreign: "Other currency: counted as the Canadian amount paid",
  waiting: "Other currency: waiting for the Canadian amount paid, not counted",
  statement: "Statement: kept on file, not counted",
  voided: "Voided: not counted",
  not_on_books: "Not on the books",
};
const PAID_HOW_WORDS: Readonly<Record<string, string>> = { cash: "Cash", card: "Card", account: "On account", other: "Other" };
const METHOD_WORDS: Readonly<Record<string, string>> = { cash: "Cash", bank: "Bank", etransfer: "e-Transfer", other: "Other" };
const BONUS_WORDS: Readonly<Record<string, string>> = { bonus: "Bonus", commission: "Commission", incentive: "Incentive", deduction: "Deduction", tip: "Tip", adjustment: "Adjustment" };
const VARIANCE_WORDS: Readonly<Record<string, string>> = { OK: "OK", minor: "Minor", investigate: "Investigate", pending_validation: "Waiting for validation" };
const words = (map: Readonly<Record<string, string>>, v: string | null): string | null => (v === null || v === undefined ? null : (map[v] ?? v));

export const BOOKS_COLUMNS: readonly Column[] = [
  { name: "Date", type: "date" },
  { name: "Business", type: "text" },
  { name: "Supplier", type: "text" },
  { name: "Invoice number", type: "text" },
  { name: "Kind of purchase", type: "text" },
  { name: "Document", type: "text" },
  { name: "How it counts", type: "text" },
  { name: "Subtotal on the books (CAD)", type: "money" },
  { name: "HST on the books (CAD)", type: "money" },
  { name: "Total on the books (CAD)", type: "money" },
  { name: "Other charges as printed", type: "money" },
  { name: "Total as printed", type: "money" },
  { name: "Currency as printed", type: "text" },
  { name: "Paid how", type: "text" },
  { name: "Confirmed by", type: "text" },
  { name: "Confirmed at", type: "when" },
  { name: "Reference", type: "text" },
];
export const BOOKS_VOIDED_COLUMNS: readonly Column[] = [
  { name: "Status", type: "text" },
  { name: "Voided by", type: "text" },
  { name: "Voided at", type: "when" },
  { name: "Why voided", type: "text" },
  { name: "Replaced by", type: "text" },
];
export const PURCHASES_COLUMNS: readonly Column[] = [
  { name: "Date", type: "date" },
  { name: "Store", type: "text" },
  { name: "Supplier", type: "text" },
  { name: "Amount (CAD)", type: "money" },
  { name: "From", type: "text" },
  { name: "Invoice or note", type: "text" },
  { name: "Reference", type: "text" },
];
export const PAY_COLUMNS: readonly Column[] = [
  { name: "Paid on", type: "date" },
  { name: "Person", type: "text" },
  { name: "Paid for", type: "text" },
  { name: "Day", type: "date" },
  { name: "Hours", type: "number" },
  { name: "Rate", type: "rate" },
  { name: "Amount", type: "money" },
  { name: "Method", type: "text" },
  { name: "Paid by", type: "text" },
  { name: "Note", type: "text" },
  { name: "Voided", type: "text" },
  { name: "Voided at", type: "when" },
  { name: "Why voided", type: "text" },
  { name: "Payment reference", type: "text" },
];
export const SALES_COLUMNS: readonly Column[] = [
  { name: "Date", type: "date" },
  { name: "Till", type: "text" },
  { name: "Cashier", type: "text" },
  { name: "Cash sales", type: "money" },
  { name: "Credit", type: "money" },
  { name: "Debit", type: "money" },
  { name: "Card total", type: "money" },
  { name: "Misc cash", type: "money" },
  { name: "Misc credit", type: "money" },
  { name: "Misc debit", type: "money" },
  { name: "Misc card", type: "money" },
  // Card P5-03: e-transfer from the till's close; blank on every typed close.
  { name: "E-transfer", type: "money" },
  { name: "Total", type: "money" },
  { name: "Cashback paid", type: "money" },
  { name: "Cash counted", type: "money" },
  { name: "Expected cash", type: "money" },
  { name: "Variance", type: "money" },
  { name: "Variance status", type: "text" },
  { name: "Close reference", type: "text" },
];

type Row = Record<string, any>;

function purchasesRow(r: Row, config: Config): unknown[] {
  return [r["day"], displayName(config, r["business"] as Business), r["supplier"], r["amount"], r["source"] === 1 ? "Old list (no slip)" : "Receipt", r["note"], r["ref"]];
}

function booksRow(r: Row, spec: ExportSpec, config: Config): unknown[] {
  const base = [
    r["receipt_date"],
    displayName(config, r["business"] as Business),
    r["supplier"],
    r["invoice_number"],
    words(KIND_WORDS, r["kind"]),
    words(DOCUMENT_WORDS, r["document_kind"]),
    words(COUNTS_WORDS, r["grp"]),
    r["books_subtotal"],
    r["books_hst"],
    r["books_total"],
    r["other_total"],
    r["printed_total"],
    r["currency"],
    words(PAID_HOW_WORDS, r["paid_how"]),
    typeof r["confirmed_by"] === "string" ? r["confirmed_by"].trim() : r["confirmed_by"],
    r["confirmed_at"],
    r["purchase_id"],
  ];
  if (!spec.withVoided) return base;
  const voided = r["status"] === "voided";
  const replaced = voided && r["replaced_by"] !== null;
  return [
    ...base,
    voided ? (replaced ? "Replaced by an updated invoice" : "Voided") : "On the books",
    voided && typeof r["voided_by"] === "string" ? r["voided_by"].trim() : null,
    voided ? r["voided_at"] : null,
    voided ? r["void_reason"] : null,
    replaced ? r["replaced_by"] : null,
  ];
}

function payRow(r: Row): unknown[] {
  const type = r["item_type"] as string | null;
  const paidFor = type === "shift" ? "Worked day" : type === "bonus" ? (BONUS_WORDS[r["bonus_type"] as string] ?? "Bonus") : "Payment with no items recorded";
  const note = [type === "bonus" ? r["bonus_reason"] : null, r["item_notes"]].filter((x) => typeof x === "string" && x.trim() !== "").join(" · ");
  return [
    r["paid_on"],
    r["person"],
    paidFor,
    type === "shift" ? r["worked_day"] : type === "bonus" ? r["bonus_date"] : null,
    type === "shift" ? r["hours"] : null,
    type === "shift" ? r["rate"] : null,
    type === null ? r["payment_total"] : r["item_amount"],
    words(METHOD_WORDS, r["method"]),
    r["paid_by"],
    note,
    r["voided_at"] === null ? "No" : "Yes",
    r["voided_at"],
    r["void_reason"],
    typeof r["payment_id"] === "string" ? r["payment_id"].trim() : r["payment_id"],
  ];
}

function salesRow(r: Row): unknown[] {
  const n = (k: string): number | null => (r[k] === null || r[k] === undefined ? null : Number(r[k]));
  // The row's total as the Sales screen adds it (sales.ts totalForRow: a blank adds nothing).
  const total = totalForRow({
    cashSales: n("cash_sales") ?? 0,
    creditCardSales: n("credit_card_sales"),
    debitCardSales: n("debit_card_sales"),
    cardTotalSales: n("card_total_sales"),
    miscCashSales: n("misc_cash_sales") ?? 0,
    miscCreditSales: n("misc_credit_sales"),
    miscDebitSales: n("misc_debit_sales"),
    miscCardSales: n("misc_card_sales"),
    etransferSales: n("etransfer_sales"),
  });
  return [
    r["date"],
    r["company"],
    r["cashier"],
    n("cash_sales"),
    n("credit_card_sales"),
    n("debit_card_sales"),
    n("card_total_sales"),
    n("misc_cash_sales"),
    n("misc_credit_sales"),
    n("misc_debit_sales"),
    n("misc_card_sales"),
    n("etransfer_sales"),
    roundMoney(total),
    n("cashback_paid"),
    n("closing_cash_counted"),
    n("expected_cash"),
    n("closing_variance"),
    words(VARIANCE_WORDS, r["variance_status"]),
    typeof r["sales_id"] === "string" ? r["sales_id"].trim() : r["sales_id"],
  ];
}

export interface FileRows {
  columns: readonly Column[];
  rows: unknown[][];
}

/** The file's columns and rows (at most MAX_ROWS + 1 are read, so the caller can tell that it is over). One statement. */
export async function readRows(db: Db, spec: ExportSpec, config: Config): Promise<FileRows> {
  const s = statementOf(spec);
  const raw = await db.query<Row>(`${s.sql} limit ${MAX_ROWS + 1}`, s.params);
  if (spec.file === "books") return { columns: spec.withVoided ? [...BOOKS_COLUMNS, ...BOOKS_VOIDED_COLUMNS] : BOOKS_COLUMNS, rows: raw.map((r) => booksRow(r, spec, config)) };
  if (spec.file === "purchases") return { columns: PURCHASES_COLUMNS, rows: raw.map((r) => purchasesRow(r, config)) };
  if (spec.file === "pay") return { columns: PAY_COLUMNS, rows: raw.map(payRow) };
  return { columns: SALES_COLUMNS, rows: raw.map(salesRow) };
}

/** The businesses a file can be for (the page offers them; the books need one). */
export const EXPORT_BUSINESSES = BUSINESSES;
