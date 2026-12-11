// A slip filed in one step: the person who types it confirms it (card UI-B1; ADR-0048). NEW in the Operations app
// (ADR-0023): these tests are its specification. Through the Worker's own fetch, the real router and merged contract,
// against a real database holding the repo's fictional store. Invented people, shops and figures only.
//
// What they hold down:
//   - a quick purchase lands on the books exactly as the long path (enter, correct, confirm) would for the same
//     figures: the same books row, the same row in the bookkeeper's file, the same audit actions in the same order;
//   - the store is the person's choice (decided by "person"); HST not typed stays NULL, never 0;
//   - the supplier is matched by any known spelling (case and spaces ignored), else created; its kind of purchase is
//     that supplier's last, else stock;
//   - a failed check (a possible duplicate) stops it: nothing at all is written, the failed check is answered in
//     words; the same call with a reason confirms it, the reason kept;
//   - only admin and manager; an original already read, set aside or on the books is refused.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import worker from "../src/index";
import { Config } from "../src/lib/config";
import * as originals from "../src/receipts/originals";
import { bucketStorage, memoryBucket } from "../src/receipts/storage";
import { createTestDb, type TestDb } from "./helpers/db";
import { loadFixture } from "./helpers/fixture";

const ORIGIN = "https://ops.test";
const ADMIN = "S_001"; // Priya Nair
const MANAGER = "S_002"; // Daniel Okafor
const EMPLOYEE = "S_003"; // Maya Chen
const PAYROLL = "S_009"; // added below
const T: Record<string, string> = {};
const DAY = "2026-12-10";

let testDb: TestDb;
let owner: Db & { close(): Promise<void> };
let app: Db & { close(): Promise<void> };
const bucket = memoryBucket();
const env = (): Record<string, unknown> => ({ OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: "ub1-test-pepper-not-a-secret", RECEIPTS: bucket });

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

let serial = 0;
async function original(business: "cstore" | "vape" | null = null): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional quick purchase ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(app, (tx) =>
    originals.add(tx, bucketStorage(bucket), { bytes, sha256, contentType: "application/pdf", business, source: "upload", fileName: `q${serial}.pdf`, note: null }, { staffId: MANAGER, role: "manager" }, new Date()),
  );
  return (r.record as { id: string }).id;
}
/** The long path, as the review sheet takes it: typed, corrected with the store and supplier, confirmed. */
async function longPath(business: "cstore" | "vape", supplierId: string, supplierName: string, total: string, extra: Record<string, unknown> = {}): Promise<{ id: string; original: string }> {
  const id = await original();
  const all = { supplier: { name: supplierName }, date: DAY, kind: "stock", amounts: { total }, ...extra };
  await ok("rpcEnterReceiptDraft", [T[MANAGER], { original_id: id, ...all }]);
  const r0 = await ok("rpcGetReceiptReview", [T[MANAGER], { id }]);
  const c = await ok("rpcSaveReceiptCorrection", [T[MANAGER], { original_id: id, draft_id: r0.draft.id, business, supplier_id: supplierId, ...all }]);
  const done = await ok("rpcConfirmReceipt", [T[MANAGER], { originalId: id, draftId: c.review.draft.id, learnSigns: [], rememberSpelling: false }]);
  return { id: done.receipt.id as string, original: id };
}
const quick = (who: string, input: Record<string, unknown>) => rpc("rpcQuickPurchase", [T[who], input]);
const supplierCount = async (): Promise<number> => (await owner.one<{ n: number }>("select count(*)::int as n from ops.suppliers")).n;
const actionsFor = async (originalId: string): Promise<string[]> =>
  (
    await owner.query<{ action: string }>(
      `select a.action from ops.audit_log a
        where a.target_id = $1 or a.target_id in (select purchase_id from ops.purchase_receipts where original_id = $1)
        order by a.seq`,
      [originalId],
    )
  ).map((r) => r.action);
/** What a receipt adds to the books, without its ids, invoice key and times. */
const booksRow = async (purchaseId: string): Promise<Record<string, unknown>> =>
  owner.one(
    `select business, status, receipt_date::text as date, supplier_id, supplier_name, kind, subtotal::text as subtotal, hst::text as hst, total::text as total,
            document_kind, currency, total_cad::text as total_cad, business_decided_by, coalesce(cardinality(confirm_failed), 0) as failed, confirm_reason
       from ops.purchase_receipts where purchase_id = $1`,
    [purchaseId],
  );

const S: Record<string, string> = {};

beforeAll(async () => {
  testDb = await createTestDb();
  await loadFixture(testDb);
  owner = await connect(testDb.ownerUrl);
  app = await connect(testDb.appUrl);
  await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, 'Fictional Payroll Clerk', true, 'payroll_admin', 'cstore,vape')", [PAYROLL]);
  for (const id of [ADMIN, MANAGER, EMPLOYEE, PAYROLL]) T[id] = (await createSession(app, id, Config.fromRows([]), new Date())).token;
  S["maple"] = (await ok("rpcCreateReceiptSupplier", [T[MANAGER], { displayName: "Fictional Maplefield Foods" }])).supplier.id;
  S["paper"] = (await ok("rpcCreateReceiptSupplier", [T[MANAGER], { displayName: "Fictional Paper Goods" }])).supplier.id;
  // Paper Goods' last receipt was supplies: a quick purchase from it takes that kind.
  await longPath("cstore", S["paper"] as string, "Fictional Paper Goods", "9.99", { kind: "supplies" });
}, 120_000);
afterAll(async () => {
  await owner?.close();
  await app?.close();
  await testDb?.drop();
});

describe("rpcQuickPurchase", () => {
  it("lands on the books exactly as the long path would, with the same audit actions in the same order", async () => {
    const long = await longPath("cstore", S["maple"] as string, "Fictional Maplefield Foods", "82.14");
    const id = await original();
    const q = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: id, business: "cstore", supplierId: S["maple"], total: "82.15", date: DAY }]);
    expect(q.done).toBe(true);
    const a = await booksRow(long.id);
    const b = await booksRow(q.receipt.id);
    expect({ ...b, total: "82.14" }).toEqual(a);
    expect(b.total).toBe("82.15");
    expect(b.business_decided_by).toEqual(["person"]);
    expect(await actionsFor(id)).toEqual(await actionsFor(long.original));
    expect(q.message).toMatch(/On the books of/);
    expect(q.undo).toEqual({ receiptId: q.receipt.id });
  });

  it("HST not typed stays NULL (never 0); typed, it is kept", async () => {
    const a = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "vape", supplierId: S["maple"], total: "11.30", date: DAY }]);
    expect((await booksRow(a.receipt.id)).hst).toBeNull();
    const b = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "vape", supplierId: S["maple"], total: "22.60", hst: "2.60", date: DAY }]);
    expect((await booksRow(b.receipt.id)).hst).toBe("2.60");
  });

  it("the supplier: matched by a known spelling, case and spaces ignored; else created once", async () => {
    const before = await supplierCount();
    const a = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "cstore", supplierName: "  fictional MAPLEFIELD   foods ", total: "3.10", date: DAY }]);
    expect((await booksRow(a.receipt.id)).supplier_id).toBe(S["maple"]);
    expect(await supplierCount()).toBe(before);
    const b = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "cstore", supplierName: "Fictional Corner Bakery", total: "4.20", date: DAY }]);
    expect(await supplierCount()).toBe(before + 1);
    const made = await owner.one<{ display_name: string }>("select display_name from ops.suppliers where supplier_id = $1", [(await booksRow(b.receipt.id)).supplier_id]);
    expect(made.display_name).toBe("Fictional Corner Bakery");
  });

  it("the kind of purchase: the supplier's last; a new supplier's is stock", async () => {
    const a = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "cstore", supplierId: S["paper"], total: "5.55", date: DAY }]);
    expect((await booksRow(a.receipt.id)).kind).toBe("supplies");
    const b = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "cstore", supplierName: "Fictional Ice Delivery", total: "6.66", date: DAY }]);
    expect((await booksRow(b.receipt.id)).kind).toBe("stock");
  });

  it("a possible duplicate stops it and writes nothing; with a reason it goes on, the reason kept", async () => {
    await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "cstore", supplierId: S["maple"], total: "47.47", date: DAY }]);
    const id = await original();
    const audits = (await owner.one<{ n: number }>("select count(*)::int as n from ops.audit_log")).n;
    const suppliers = await supplierCount();
    const stop = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: id, business: "cstore", supplierName: "Fictional Brand New Name", total: "47.47", date: DAY }]);
    // A new supplier name: no duplicate (another supplier). Same supplier next:
    expect(stop.done).toBe(true);
    const id2 = await original();
    const audits2 = (await owner.one<{ n: number }>("select count(*)::int as n from ops.audit_log")).n;
    const s2 = await supplierCount();
    const dup = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: id2, business: "cstore", supplierId: S["maple"], total: "47.47", date: DAY }]);
    expect(dup.done).toBe(false);
    expect(dup.reasonNeeded).toBe(true);
    expect(dup.failed.map((c: any) => c.check)).toContain("duplicate");
    expect(dup.failed.every((c: any) => typeof c.words === "string" && c.words.length > 0)).toBe(true);
    // Nothing at all was written: no draft, no audit row, the original still waiting.
    expect((await owner.one<{ n: number }>("select count(*)::int as n from ops.purchase_receipts where original_id = $1", [id2])).n).toBe(0);
    expect((await owner.one<{ status: string }>("select status from ops.receipt_originals where receipt_id = $1", [id2])).status).toBe("waiting");
    expect((await owner.one<{ n: number }>("select count(*)::int as n from ops.audit_log")).n).toBe(audits2);
    expect(await supplierCount()).toBe(s2);
    void audits;
    void suppliers;
    const go = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: id2, business: "cstore", supplierId: S["maple"], total: "47.47", date: DAY, reason: "Two deliveries the same day" }]);
    expect(go.done).toBe(true);
    const row = await booksRow(go.receipt.id);
    expect(row.confirm_reason).toBe("Two deliveries the same day");
    expect(row.failed).toBe(1);
  });

  it("a new supplier named on a stopped call is not left behind", async () => {
    await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "vape", supplierId: S["maple"], total: "58.58", date: DAY }]);
    const s = await supplierCount();
    // Named by a spelling that does not exist: it would be created, then the duplicate... is of Maple, not of the new one.
    // So stop by a date check instead: a day in the future is a failed check.
    const stop = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "vape", supplierName: "Fictional Never Kept Supply", total: "1.00", date: "2999-01-01" }]);
    expect(stop.done).toBe(false);
    expect(stop.failed.map((c: any) => c.check)).toContain("date");
    expect(await supplierCount()).toBe(s);
  });

  it("refuses what it cannot file: no store, no total, a total that is not money, no supplier, no date", async () => {
    const id = await original();
    expect(await refused("rpcQuickPurchase", [T[MANAGER], { originalId: id, supplierId: S["maple"], total: "1.00", date: DAY }])).toMatch(/cstore or vape/);
    expect(await refused("rpcQuickPurchase", [T[MANAGER], { originalId: id, business: "cstore", supplierId: S["maple"], date: DAY }])).toMatch(/total/i);
    expect(await refused("rpcQuickPurchase", [T[MANAGER], { originalId: id, business: "cstore", supplierId: S["maple"], total: "12.345", date: DAY }])).toMatch(/total/i);
    expect(await refused("rpcQuickPurchase", [T[MANAGER], { originalId: id, business: "cstore", total: "1.00", date: DAY }])).toMatch(/supplier/i);
    expect(await refused("rpcQuickPurchase", [T[MANAGER], { originalId: id, business: "cstore", supplierId: S["maple"], total: "1.00" }])).toMatch(/date/i);
    expect(await refused("rpcQuickPurchase", [T[MANAGER], { originalId: id, business: "cstore", supplierId: S["maple"], total: "1.00", hst: "x", date: DAY }])).toMatch(/HST/);
  });

  it("an original already read, or already on the books, is refused: its review is the place", async () => {
    const id = await original();
    await ok("rpcEnterReceiptDraft", [T[MANAGER], { original_id: id, supplier: { name: "Fictional Maplefield Foods" }, date: DAY, amounts: { total: "2.00" } }]);
    expect(await refused("rpcQuickPurchase", [T[MANAGER], { originalId: id, business: "cstore", supplierId: S["maple"], total: "2.00", date: DAY }])).toMatch(/already been read/i);
    const done = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "cstore", supplierId: S["maple"], total: "2.22", date: DAY }]);
    const onBooks = (await owner.one<{ original_id: string }>("select original_id from ops.purchase_receipts where purchase_id = $1", [done.receipt.id])).original_id;
    expect(await refused("rpcQuickPurchase", [T[MANAGER], { originalId: onBooks, business: "cstore", supplierId: S["maple"], total: "2.22", date: DAY }])).toMatch(/on the books/i);
  });

  it("only admin and manager: an employee and a payroll admin are refused", async () => {
    for (const who of [EMPLOYEE, PAYROLL]) expect((await quick(who, { originalId: await original(), business: "cstore", supplierId: S["maple"], total: "1.00", date: DAY })).ok).toBe(false);
    expect((await quick(ADMIN, { originalId: await original(), business: "cstore", supplierId: S["maple"], total: "7.77", date: DAY })).ok).toBe(true);
  });

  it("Undo is a void with its reason: the receipt is off the books", async () => {
    const q = await ok("rpcQuickPurchase", [T[MANAGER], { originalId: await original(), business: "vape", supplierId: S["maple"], total: "8.88", date: DAY }]);
    await ok("rpcVoidReceipt", [T[MANAGER], { receiptId: q.undo.receiptId, reason: "Undone right after adding" }]);
    expect((await booksRow(q.receipt.id)).status).toBe("voided");
  });
});
