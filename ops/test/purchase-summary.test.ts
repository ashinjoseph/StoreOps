// What each store spent in a month, with whom, against the month before (card UI-A1; ADR-0047). NEW in the
// Operations app (ADR-0023): these tests are its specification.
// Everything through the Worker's own fetch (src/index.ts): the RPC through the real router and merged contract,
// against a real database holding the repo's fictional store plus fictional receipts made through the RPCs and
// a fictional old purchase list. Invented people, shops and figures only.
//
// What they hold down:
//   - two sources, one cut-over day: the old list counts BEFORE Dec 10, 2026, confirmed receipts FROM it, and
//     nothing is counted from both; what is left out on either side is counted and said, never dropped;
//   - the receipts' part of a month equals the books (the screen's totals and the bookkeeper's CSV) for the
//     same days, to the cent;
//   - voided receipts, superseded old rows and statements are not counted; credit notes count as minus;
//   - suppliers are grouped by the app's supplier when there is one (an old row linked to it joins its
//     receipts), else by the old list's spelling, and ranked by amount;
//   - who may read it: admin, manager, payroll admin; an employee is refused.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import worker from "../src/index";
import { Config } from "../src/lib/config";
import * as originals from "../src/receipts/originals";
import { CUTOVER_DAY, summary } from "../src/receipts/purchases";
import { bucketStorage, memoryBucket } from "../src/receipts/storage";
import { createTestDb, type TestDb } from "./helpers/db";
import { loadFixture } from "./helpers/fixture";

const ORIGIN = "https://ops.test";
const ADMIN = "S_001"; // Priya Nair
const MANAGER = "S_002"; // Daniel Okafor
const EMPLOYEE = "S_003"; // Maya Chen
const PAYROLL = "S_009"; // added below
const T: Record<string, string> = {};

let testDb: TestDb;
let owner: Db & { close(): Promise<void> };
let app: Db & { close(): Promise<void> };
const bucket = memoryBucket();
const env = (): Record<string, unknown> => ({ OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: "ua1-test-pepper-not-a-secret", RECEIPTS: bucket });

type Answer = { ok: boolean; result?: any; error?: { message: string } };
async function rpc(name: string, args: unknown[]): Promise<Answer> {
  const res = await worker.fetch(new Request(`${ORIGIN}/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }), env());
  return (await res.json()) as Answer;
}
async function ok(name: string, args: unknown[]): Promise<any> {
  const r = await rpc(name, args);
  if (!r.ok) throw new Error(`${name}: ${r.error?.message}`);
  return r.result;
}
async function refused(name: string, args: unknown[]): Promise<string> {
  const r = await rpc(name, args);
  expect(r.ok, `${name} should be refused`).toBe(false);
  return r.error?.message ?? "";
}
const cents = (v: string | number | null | undefined): number => (v === "" || v === null || v === undefined ? 0 : Math.round(Number(v) * 100));

/** RFC 4180 as a spreadsheet reads it (BOM dropped): enough for the books file. */
function parseCsv(text: string): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && s[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += c;
  }
  return rows;
}
/** The bookkeeper's books file of one business for a range, as objects by header. */
async function booksFile(business: string, from: string, to: string): Promise<Array<Record<string, string>>> {
  const t = await ok("rpcStartExport", [T[ADMIN], { file: "books", business, from, to }]);
  const res = await worker.fetch(
    new Request(`${ORIGIN}/files/export/books`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      body: new URLSearchParams({ ticket: t.ticket, token: T[ADMIN] as string }).toString(),
    }),
    env(),
  );
  expect(res.status).toBe(200);
  const text = new TextDecoder("utf-8", { ignoreBOM: true, fatal: false }).decode(await res.arrayBuffer());
  const [head, ...body] = parseCsv(text);
  return body.map((r) => Object.fromEntries((head as string[]).map((h, i) => [h, r[i] as string])));
}

// ── Fictional receipts, through the RPCs ───────────────────

let serial = 0;
async function original(): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional purchase summary receipt ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(app, (tx) =>
    originals.add(tx, bucketStorage(bucket), { bytes, sha256, contentType: "application/pdf", business: null, source: "upload", fileName: `p${serial}.pdf`, note: null }, { staffId: EMPLOYEE, role: "employee" }, new Date()),
  );
  return (r.record as { id: string }).id;
}
let inv = 0;
/** A receipt from original to the books of `business`: typed, settled, confirmed. Answers the receipt's id. */
async function onBooks(business: "cstore" | "vape", supplierId: string, fields: Record<string, unknown>, opts: { reason?: string } = {}): Promise<string> {
  const id = await original();
  const all = { invoice_number: `UA-${++inv}`, date: "2026-12-10", paid: { how: "cash" }, kind: "stock", ...fields };
  await ok("rpcEnterReceiptDraft", [T[MANAGER], { original_id: id, ...all }]);
  const r0 = await ok("rpcGetReceiptReview", [T[MANAGER], { id }]);
  const c = await ok("rpcSaveReceiptCorrection", [T[MANAGER], { original_id: id, draft_id: r0.draft.id, business, supplier_id: supplierId, ...all }]);
  const done = await ok("rpcConfirmReceipt", [T[MANAGER], { originalId: id, draftId: c.review.draft.id, reason: opts.reason, learnSigns: [], rememberSpelling: false }]);
  return done.receipt.id as string;
}
const supplier = async (name: string): Promise<string> => (await ok("rpcCreateReceiptSupplier", [T[MANAGER], { displayName: name }])).supplier.id;

// ── A fictional old purchase list, written as the import writes it ──

const hex = (k: number): string => Array.from(crypto.getRandomValues(new Uint8Array(k)), (x) => x.toString(16).padStart(2, "0")).join("");
let fileId = "";
let sheetRow = 1;
const OLD = new Date("2026-12-01T12:00:00Z");
async function oldRow(date: string, text: string, amount: string, opts: { business?: "cstore" | "vape"; supplierId?: string; superseded?: boolean } = {}): Promise<void> {
  const key = text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  await owner.query(
    `insert into ops.legacy_purchases (row_id, file_id, sheet_row, purchase_date, supplier_text, spelling_key, amount, note,
                                       business, business_set_by, business_set_at, supplier_id, linked_by, linked_at, superseded_at)
     values ($1, $2, $3, $4::date, $5, $6, $7::numeric, '', $8, $9, $10, $11, $12, $13, $14)`,
    [
      "lp" + hex(12), fileId, ++sheetRow, date, text, key, amount,
      opts.business ?? null, opts.business ? ADMIN : null, opts.business ? OLD : null,
      opts.supplierId ?? null, opts.supplierId ? ADMIN : null, opts.supplierId ? OLD : null,
      opts.superseded ? OLD : null,
    ],
  );
}

const R: Record<string, string> = {};
const S: Record<string, string> = {};

beforeAll(async () => {
  testDb = await createTestDb();
  await loadFixture(testDb);
  owner = await connect(testDb.ownerUrl);
  app = await connect(testDb.appUrl);
  await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, 'Fictional Payroll Clerk', true, 'payroll_admin', 'cstore,vape')", [PAYROLL]);
  for (const [k, v] of [["cstore_business_name", "Fictional Corner Mart"], ["vape_business_name", "Fictional Vape Co"]]) {
    await owner.query("insert into ops.config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [k, v]);
  }
  for (const id of [ADMIN, MANAGER, EMPLOYEE, PAYROLL]) T[id] = (await createSession(app, id, Config.fromRows([]), new Date())).token;

  S["harbour"] = await supplier("Fictional Harbour Wholesale");
  S["oak"] = await supplier("Fictional Oakridge Grocer");
  S["cloud"] = await supplier("Fictional Cloudline Supply");

  // Receipts. Every date is the cut-over day or before it: a date after "today in Toronto" is refused at confirm.
  R["plain"] = await onBooks("cstore", S["harbour"] as string, { amounts: { subtotal: "100.00", hst: "13.00", total: "113.00" } });
  R["oak"] = await onBooks("cstore", S["oak"] as string, { amounts: { total: "41.15" } });
  R["credit"] = await onBooks("cstore", S["harbour"] as string, { document_kind: "credit_note", amounts: { subtotal: "-10.00", hst: "-1.30", total: "-11.30" } });
  R["statement"] = await onBooks("cstore", S["harbour"] as string, { document_kind: "statement", amounts: { total: "999.99" } });
  R["voided"] = await onBooks("cstore", S["oak"] as string, { amounts: { total: "500.00" } });
  await ok("rpcVoidReceipt", [T[MANAGER], { receiptId: R["voided"], reason: "Typed twice by mistake" }]);
  // Dated before the cut-over: the old list covers those days, so it is not added to the month (and said so).
  R["early"] = await onBooks("cstore", S["oak"] as string, { date: "2026-12-05", amounts: { total: "70.00" } });
  // November, long before the cut-over: not added to November either.
  R["november"] = await onBooks("cstore", S["oak"] as string, { date: "2026-11-20", amounts: { total: "12.00" } });
  R["vape"] = await onBooks("vape", S["cloud"] as string, { amounts: { subtotal: "50.00", hst: "6.50", total: "56.50" } });

  // The old list: one file, rows as the import writes them.
  fileId = "lf" + hex(10);
  await owner.query(
    "insert into ops.legacy_purchase_files (file_id, file_sha256, file_name, tab, rows_read, rows_kept, rows_rejected, imported_by, imported_at) values ($1, $2, 'purchases.xlsx', 'Purchase Invoices', 12, 12, 0, $3, $4)",
    [fileId, Buffer.from(crypto.getRandomValues(new Uint8Array(32))), ADMIN, OLD],
  );
  // November.
  await oldRow("2026-11-03", "Maplefield Grocer", "100.00", { business: "cstore" });
  await oldRow("2026-11-14", "maplefield  grocer", "35.50", { business: "cstore" });
  await oldRow("2026-11-20", "harbour wholesale", "200.00", { business: "cstore", supplierId: S["harbour"] });
  await oldRow("2026-11-25", "Cloudline", "30.00", { business: "vape" });
  // December, before the cut-over.
  await oldRow("2026-12-02", "Maplefield Grocer", "20.00", { business: "cstore" });
  await oldRow("2026-12-09", "harbour wholesale", "5.25", { business: "cstore", supplierId: S["harbour"] });
  await oldRow("2026-12-03", "Nobody Sorted This", "9.99");
  await oldRow("2026-12-04", "Maplefield Grocer", "77.00", { business: "cstore", superseded: true });
  // On the cut-over day: slips count from it, so this old row is not added (and said so).
  await oldRow("2026-12-10", "Maplefield Grocer", "999.00", { business: "cstore" });
  // A refund, kept as typed.
  await oldRow("2026-12-08", "Maplefield Grocer", "-4.00", { business: "cstore" });
}, 120_000);
afterAll(async () => {
  await owner?.close();
  await app?.close();
  await testDb?.drop();
});

const store = (answer: any, business: string): any => answer.stores.find((s: any) => s.business === business);

describe("rpcGetPurchaseSummary: one month, both stores", () => {
  it("the cut-over day is Dec 10, 2026", () => {
    expect(CUTOVER_DAY).toBe("2026-12-10");
  });

  it("December for cstore: the old list before Dec 10 plus the receipts from it, to the cent", async () => {
    const a = await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]);
    expect(a.month).toBe("2026-12");
    expect(a.previousMonth).toBe("2026-11");
    expect(a.cutover).toBe("2026-12-10");
    const c = store(a, "cstore");
    // Old list: 20.00 + 5.25 - 4.00 = 21.25 (the superseded 77.00 and the Dec 10 999.00 are out; the unsorted 9.99 too).
    // Receipts from Dec 10: 113.00 + 41.15 - 11.30 = 142.85 (the statement, the voided one and the Dec 5 one are out).
    expect(c.oldListCents).toBe(2125);
    expect(c.receiptsCents).toBe(14285);
    expect(c.totalCents).toBe(2125 + 14285);
    expect(c.fromOldList).toBe(3);
    expect(c.fromReceipts).toBe(3);
    expect(c.count).toBe(6);
    expect(c.businessName).toBe("Fictional Corner Mart");
  });

  it("the receipts' part equals the books for the same days: the screen's totals and the bookkeeper's file", async () => {
    const a = await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]);
    for (const business of ["cstore", "vape"]) {
      const books = await ok("rpcGetReceiptBooks", [T[ADMIN], { business, from: "2026-12-10", to: "2026-12-31" }]);
      expect(store(a, business).receiptsCents, `${business}: the books' screen`).toBe(cents(books.totals.total));
      const rows = await booksFile(business, "2026-12-10", "2026-12-31");
      const fileCents = rows.reduce((s, r) => s + cents(r["Total on the books (CAD)"]), 0);
      expect(store(a, business).receiptsCents, `${business}: the bookkeeper's file`).toBe(fileCents);
    }
  });

  it("nothing is counted from both sources, and what is left out on either side is counted and said", async () => {
    const c = store(await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]), "cstore");
    expect(c.earlyReceipts).toBe(1);
    expect(c.lateOldRows).toBe(1);
    expect(c.statements).toBe(1);
    expect(c.creditNotes).toBe(1);
    const words = (c.notes as Array<{ about: string; words: string }>).map((n) => n.words).join(" | ");
    expect(words).toContain("1 receipt dated before Dec 10");
    expect(words).toContain("1 row of the old list dated Dec 10 or later");
    expect(words).toContain("1 statement");
    expect(words).toContain("1 credit note counted as minus");
  });

  it("a row of the old list nobody sorted is not counted for a store, and is counted as not sorted", async () => {
    const a = await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]);
    expect(a.unsorted).toEqual({ rows: 1, cents: 999 });
  });

  it("vape: its own receipts and its own old rows; the other store's never", async () => {
    const a = await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]);
    const v = store(a, "vape");
    expect(v.totalCents).toBe(5650);
    expect(v.fromOldList).toBe(0);
    expect(v.previous.totalCents).toBe(3000);
  });

  it("last month is the month before, counted the same way (November: the old list only; the Nov 20 receipt is before the cut-over)", async () => {
    const dec = store(await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]), "cstore");
    const nov = store(await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-11" }]), "cstore");
    expect(nov.totalCents).toBe(10000 + 3550 + 20000);
    expect(nov.receiptsCents).toBe(0);
    expect(nov.earlyReceipts).toBe(1);
    expect(dec.previous).toEqual({ month: "2026-11", totalCents: nov.totalCents, count: nov.count });
  });

  it("suppliers: an old row linked to a supplier joins its receipts; unlinked spellings group by their key; ranked by amount", async () => {
    const c = store(await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]), "cstore");
    const sup = c.suppliers as Array<{ key: string; name: string; cents: number; count: number; fromOldList: number }>;
    expect(sup.map((x) => x.name)).toEqual(["Fictional Harbour Wholesale", "Fictional Oakridge Grocer", "Maplefield Grocer"]);
    const harbour = sup[0] as (typeof sup)[number];
    // 113.00 - 11.30 from receipts, 5.25 from the linked old row.
    expect(harbour.cents).toBe(11300 - 1130 + 525);
    expect(harbour.count).toBe(3);
    expect(harbour.fromOldList).toBe(1);
    expect(harbour.key).toBe(`s:${S["harbour"]}`);
    const maple = sup[2] as (typeof sup)[number];
    expect(maple.cents).toBe(2000 - 400);
    expect(maple.count).toBe(2);
    expect(maple.key.startsWith("k:")).toBe(true);
    expect(sup.reduce((s, x) => s + x.cents, 0)).toBe(c.totalCents);
  });

  it("one store when asked: the other is not in the answer", async () => {
    const a = await ok("rpcGetPurchaseSummary", [T[MANAGER], { month: "2026-12", business: "vape" }]);
    expect(a.stores.map((s: any) => s.business)).toEqual(["vape"]);
  });

  it("slips not counted yet: originals waiting or read, not confirmed", async () => {
    await original();
    await original();
    const a = await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]);
    const n = await owner.one<{ n: number }>("select count(*)::int as n from ops.receipt_originals where status in ('waiting', 'drafted')");
    expect(a.toFile).toBe(n.n);
    expect(a.toFile).toBeGreaterThanOrEqual(2);
  });

  it("admin, manager and payroll admin read it; an employee is refused; nobody needs to name a store", async () => {
    for (const who of [ADMIN, MANAGER, PAYROLL]) expect((await ok("rpcGetPurchaseSummary", [T[who], { month: "2026-12" }])).stores).toHaveLength(2);
    expect(await refused("rpcGetPurchaseSummary", [T[EMPLOYEE], { month: "2026-12" }])).toMatch(/FORBIDDEN/);
  });

  it("refuses a month that is not one, a month not started yet, and a store that is not one", async () => {
    expect(await refused("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-13" }])).toMatch(/YYYY-MM/);
    expect(await refused("rpcGetPurchaseSummary", [T[ADMIN], { month: "2999-01" }])).toMatch(/not started/i);
    expect(await refused("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12", business: "both" }])).toMatch(/cstore or vape/i);
  });

  it("canAdd says who may add a purchase: admin and manager, not payroll admin", async () => {
    expect((await ok("rpcGetPurchaseSummary", [T[MANAGER], { month: "2026-12" }])).canAdd).toBe(true);
    expect((await ok("rpcGetPurchaseSummary", [T[PAYROLL], { month: "2026-12" }])).canAdd).toBe(false);
  });
});

/** The Purchases card's own file (Dec 11): one store, a range, the old list before Dec 10 and receipts from it. */
async function purchasesFile(by: string, business: string, from: string, to: string): Promise<{ name: string; rows: Array<Record<string, string>> }> {
  const t = await ok("rpcStartExport", [T[by], { file: "purchases", business, from, to }]);
  const res = await worker.fetch(
    new Request(`${ORIGIN}/files/export/purchases`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      body: new URLSearchParams({ ticket: t.ticket, token: T[by] as string }).toString(),
    }),
    env(),
  );
  expect(res.status).toBe(200);
  const text = new TextDecoder("utf-8", { ignoreBOM: true, fatal: false }).decode(await res.arrayBuffer());
  const [head, ...body] = parseCsv(text);
  expect(head).toEqual(["Date", "Store", "Supplier", "Amount (CAD)", "From", "Invoice or note", "Reference"]);
  return { name: t.fileName as string, rows: body.map((r) => Object.fromEntries((head as string[]).map((h, i) => [h, r[i] as string]))) };
}

// The owner pressed the card's download for September and got a file with no rows: the card counted the old
// list, the books file never holds it. The card's download is now this file, which holds what the card counts.
describe("the purchases file: what the card counts, row by row", () => {
  it("December for cstore: the old list's rows before Dec 10 and the receipts from it; its sum is the card's total to the cent", async () => {
    const a = store(await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-12" }]), "cstore");
    const f = await purchasesFile(ADMIN, "cstore", "2026-12-01", "2026-12-31");
    expect(f.name).toBe("purchases-cstore-2026-12-01-2026-12-31.csv");
    const days = f.rows.map((r) => r["Date"] as string);
    expect(days).toEqual([...days].sort());
    expect(f.rows.map((r) => [r["Date"], r["From"], r["Amount (CAD)"]].join(" ")).sort()).toEqual([
      "2026-12-02 Old list (no slip) 20.00",
      "2026-12-08 Old list (no slip) -4.00",
      "2026-12-09 Old list (no slip) 5.25",
      "2026-12-10 Receipt -11.30",
      "2026-12-10 Receipt 113.00",
      "2026-12-10 Receipt 41.15",
    ]);
    expect(f.rows.reduce((s, r) => s + cents(r["Amount (CAD)"]), 0)).toBe(a.totalCents);
    expect(new Set(f.rows.map((r) => r["Store"]))).toEqual(new Set(["Fictional Corner Mart"]));
    // A linked old row is named by its supplier, an unlinked one as typed; a receipt by its supplier.
    expect(f.rows.find((r) => r["Date"] === "2026-12-09")?.["Supplier"]).toBe("Fictional Harbour Wholesale");
    expect(f.rows.find((r) => r["Date"] === "2026-12-02")?.["Supplier"]).toBe("Maplefield Grocer");
    // Left out, as the card leaves them out: the superseded row, the Dec 10 old row, the unsorted row, the
    // statement, the voided receipt, the receipt dated Dec 5, and every vape row.
    for (const v of ["77.00", "999.00", "9.99", "999.99", "500.00", "70.00", "56.50"]) expect(f.rows.map((r) => r["Amount (CAD)"])).not.toContain(v);
  });

  it("a month wholly before the cut-over (November): the old list only, never empty when the card is not", async () => {
    const a = store(await ok("rpcGetPurchaseSummary", [T[ADMIN], { month: "2026-11" }]), "cstore");
    const f = await purchasesFile(MANAGER, "cstore", "2026-11-01", "2026-11-30");
    expect(f.rows.length).toBe(3);
    expect(f.rows.every((r) => r["From"] === "Old list (no slip)")).toBe(true);
    expect(f.rows.reduce((s, r) => s + cents(r["Amount (CAD)"]), 0)).toBe(a.totalCents);
  });

  it("vape: its own rows only; a payroll admin may make it; an employee is refused", async () => {
    const f = await purchasesFile(PAYROLL, "vape", "2026-11-01", "2026-12-31");
    expect(f.rows.map((r) => r["Amount (CAD)"]).sort()).toEqual(["30.00", "56.50"]);
    expect(await refused("rpcStartExport", [T[EMPLOYEE], { file: "purchases", business: "vape", from: "2026-12-01", to: "2026-12-31" }])).toMatch(/FORBIDDEN/);
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "purchases", from: "2026-12-01", to: "2026-12-31" }])).toContain("Choose one business");
  });
});

describe("the month, from the injected clock", () => {
  const actor = { staffId: ADMIN, role: "admin" };
  const config = Config.fromRows([]);

  it("no month given: the Toronto month of now (Dec 1, 02:00 UTC is still November in Toronto)", async () => {
    const a = await summary(app, {}, actor, config, new Date("2026-12-01T02:00:00Z"));
    expect(a.month).toBe("2026-11");
    expect(a.current).toBe(true);
  });

  it("this month: last month to the same day is given; another month: it is not", async () => {
    const now = new Date("2026-12-09T17:00:00Z"); // Dec 9, noon in Toronto
    const dec = await summary(app, { month: "2026-12" }, actor, config, now);
    const c = store(dec, "cstore");
    // November 1 to 9 of the old list: the Nov 3 row only.
    expect(c.sameDaysLastMonth).toEqual({ toDay: 9, totalCents: 10000 });
    const nov = await summary(app, { month: "2026-11" }, actor, config, now);
    expect(store(nov, "cstore").sameDaysLastMonth).toBeNull();
    expect(nov.current).toBe(false);
  });

  it("the read itself refuses an employee, whatever the contract says", async () => {
    await expect(summary(app, { month: "2026-12" }, { staffId: EMPLOYEE, role: "employee" }, config, new Date("2026-12-09T17:00:00Z"))).rejects.toThrow(/admin, a manager or a payroll admin/i);
  });

  it("a month after this one is refused by the clock, not the computer's", async () => {
    await expect(summary(app, { month: "2027-01" }, actor, config, new Date("2026-12-31T23:30:00Z"))).rejects.toThrow(/not started/i);
    // Jan 1, 2027 at 00:30 in Toronto is 05:30 UTC: January has started.
    expect((await summary(app, { month: "2027-01" }, actor, config, new Date("2027-01-01T05:30:00Z"))).month).toBe("2027-01");
  });
});
