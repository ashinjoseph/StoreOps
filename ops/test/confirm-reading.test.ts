// A reading confirmed as it is, in one step (Dec 11, the owner: "the person who opens a new proposal should be able
// to confirm in the same go"). NEW in the Operations app (ADR-0023). Everything through the Worker's own fetch: the
// RPC through the real router and merged contract, against a real database holding the repo's fictional store,
// readings made through the RPCs. Invented people, shops and figures only.
//
// What they hold down:
//   - one call puts a reading on the books as read: the figures are never changed; the supplier on the list for
//     the printed name is used, else one is made from it; the business is the signs', else the person's tap, else
//     the review's own pre-choice; the kind is the supplier's last, else stock;
//   - whatever stops it (no business known, a failed check without a reason, a duplicate for a manager) is said
//     in words and NOTHING is written: no receipt, no new reading, no new supplier;
//   - the review's confirm rules hold: a reason is recorded, a duplicate of a receipt on the books is an admin's,
//     and one that may be an updated invoice goes to the full review;
//   - admin and manager only; an original not read yet, or already on the books, is refused.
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
const ADMIN = "S_001";
const MANAGER = "S_002";
const EMPLOYEE = "S_003";
const PAYROLL = "S_009";
const NEWCOMER = "S_010"; // works for both stores, has added nothing yet: no pre-choice of a store
const T: Record<string, string> = {};

let testDb: TestDb;
let owner: Db & { close(): Promise<void> };
let app: Db & { close(): Promise<void> };
const bucket = memoryBucket();
const env = (): Record<string, unknown> => ({ OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: "cr-test-pepper-not-a-secret", RECEIPTS: bucket });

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
async function original(by: string, business: "cstore" | "vape" | null): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional reading ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(app, (tx) =>
    originals.add(tx, bucketStorage(bucket), { bytes, sha256, contentType: "application/pdf", business, source: "upload", fileName: `r${serial}.pdf`, note: null }, { staffId: by, role: "employee" }, new Date()),
  );
  return (r.record as { id: string }).id;
}
/** An original read (as an assistant's reading would be), waiting for review. */
async function read(by: string, business: "cstore" | "vape" | null, fields: Record<string, unknown>): Promise<string> {
  const id = await original(by, business);
  await ok("rpcEnterReceiptDraft", [T[MANAGER], { original_id: id, date: "2026-12-04", ...fields }]);
  return id;
}
const go = (who: string, input: Record<string, unknown>) => ok("rpcConfirmReading", [T[who], input]);
const count = async (sql: string): Promise<number> => (await owner.one<{ n: number }>(`select count(*)::int as n from ${sql}`)).n;
const snapshot = async () => ({
  receipts: await count("ops.purchase_receipts"),
  confirmed: await count("ops.purchase_receipts where status = 'confirmed'"),
  suppliers: await count("ops.suppliers"),
});

beforeAll(async () => {
  testDb = await createTestDb();
  await loadFixture(testDb);
  owner = await connect(testDb.ownerUrl);
  app = await connect(testDb.appUrl);
  await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, 'Fictional Payroll Clerk', true, 'payroll_admin', 'cstore,vape'), ($2, 'Fictional Newcomer', true, 'employee', 'cstore,vape')", [PAYROLL, NEWCOMER]);
  for (const id of [ADMIN, MANAGER, EMPLOYEE, PAYROLL]) T[id] = (await createSession(app, id, Config.fromRows([]), new Date())).token;
}, 120_000);
afterAll(async () => {
  await owner?.close();
  await app?.close();
  await testDb?.drop();
});

describe("rpcConfirmReading: a reading to the books in one step", () => {
  it("as read: a new supplier made from the printed name, the store the person said at upload, stock, the figures unchanged", async () => {
    const id = await read(EMPLOYEE, "vape", { supplier: { name: "Fictional Cartel Supply" }, invoice_number: "20580", amounts: { subtotal: "1084.62", hst: "141.00", total: "1225.62" } });
    const before = await snapshot();
    const r = await go(MANAGER, { originalId: id });
    expect(r.done).toBe(true);
    expect(r.receipt).toMatchObject({ business: "vape", supplier: "Fictional Cartel Supply", total: "1225.62", date: "2026-12-04" });
    const after = await snapshot();
    expect(after.confirmed).toBe(before.confirmed + 1);
    expect(after.suppliers).toBe(before.suppliers + 1);
    const row = await owner.one<{ business: string; kind: string; invoice_number: string; subtotal: string; hst: string; total: string; confirmed_by: string }>(
      "select business, kind, invoice_number, subtotal::text, hst::text, total::text, confirmed_by from ops.purchase_receipts where purchase_id = $1",
      [r.receipt.id],
    );
    expect(row).toEqual({ business: "vape", kind: "stock", invoice_number: "20580", subtotal: "1084.62", hst: "141.00", total: "1225.62", confirmed_by: MANAGER });
    expect((await owner.one<{ status: string }>("select status from ops.receipt_originals where receipt_id = $1", [id])).status).toBe("confirmed");
  });

  it("a supplier already on the list by that name is used, not made again", async () => {
    const id = await read(EMPLOYEE, "vape", { supplier: { name: "fictional  cartel supply" }, invoice_number: "20577", amounts: { total: "2414.97" } });
    const before = await snapshot();
    const r = await go(MANAGER, { originalId: id });
    expect(r.done).toBe(true);
    expect(r.receipt.supplier).toBe("Fictional Cartel Supply");
    expect((await snapshot()).suppliers).toBe(before.suppliers);
  });

  it("no store known: it asks for one and writes nothing; with the person's tap it goes on that store's books", async () => {
    const id = await read(NEWCOMER, null, { supplier: { name: "Fictional Murray Wholesale" }, invoice_number: "INV-15193", amounts: { total: "96.68" } });
    const before = await snapshot();
    const r = await go(MANAGER, { originalId: id });
    expect(r).toMatchObject({ done: false, needBusiness: true });
    expect(await snapshot()).toEqual(before);
    const done = await go(MANAGER, { originalId: id, business: "cstore" });
    expect(done.done).toBe(true);
    expect(done.receipt.business).toBe("cstore");
  });

  it("a failed check: it asks for a reason and writes nothing; with one, the reason is recorded", async () => {
    const id = await read(EMPLOYEE, "cstore", { supplier: { name: "Fictional Oak Grocer" }, invoice_number: "OAK-9", amounts: { subtotal: "100.00", hst: "13.00", total: "120.00" } });
    const before = await snapshot();
    const r = await go(MANAGER, { originalId: id });
    expect(r.done).toBe(false);
    expect(r.reasonNeeded).toBe(true);
    expect(r.failed.length).toBeGreaterThan(0);
    expect(await snapshot()).toEqual(before);
    const done = await go(MANAGER, { originalId: id, reason: "Deposit printed separately" });
    expect(done.done).toBe(true);
    expect((await owner.one<{ confirm_reason: string }>("select confirm_reason from ops.purchase_receipts where purchase_id = $1", [done.receipt.id])).confirm_reason).toBe("Deposit printed separately");
  });

  it("a duplicate of a receipt on the books: a manager is told only an admin may; anyone is sent to the full review to say whether it replaces it; nothing is written", async () => {
    const id = await read(EMPLOYEE, "vape", { supplier: { name: "Fictional Cartel Supply" }, invoice_number: "20580", amounts: { total: "1225.62" } });
    const before = await snapshot();
    const m = await go(MANAGER, { originalId: id, reason: "Same invoice sent twice?" });
    expect(m.done).toBe(false);
    expect(m.adminOnly).toBe(true);
    expect(await snapshot()).toEqual(before);
    // The same supplier and number is also what an updated invoice looks like: whether it replaces the one on
    // the books is said in the full review, so even an admin is sent there, and nothing is written.
    const a = await go(ADMIN, { originalId: id, reason: "A second delivery under the same number" });
    expect(a.done).toBe(false);
    expect(a.why.join(" ")).toContain("updated invoice");
    expect(await snapshot()).toEqual(before);
  });

  it("admin and manager only; an original not read yet, or on the books, is refused", async () => {
    const id = await read(EMPLOYEE, "cstore", { supplier: { name: "Fictional Oak Grocer" }, invoice_number: "OAK-10", amounts: { total: "12.00" } });
    expect(await refused("rpcConfirmReading", [T[EMPLOYEE], { originalId: id }])).toMatch(/FORBIDDEN/);
    expect(await refused("rpcConfirmReading", [T[PAYROLL], { originalId: id }])).toMatch(/FORBIDDEN/);
    const unread = await original(EMPLOYEE, "cstore");
    expect(await refused("rpcConfirmReading", [T[MANAGER], { originalId: unread }])).toContain("has not been read yet");
    expect((await go(MANAGER, { originalId: id })).done).toBe(true);
    expect(await refused("rpcConfirmReading", [T[MANAGER], { originalId: id }])).toContain("already on the books");
    expect(await refused("rpcConfirmReading", [T[MANAGER], { originalId: id, business: "both" }])).toContain("Choose the store");
  });
});
