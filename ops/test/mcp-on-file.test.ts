// receipts_on_file (Dec 11, the owner): an assistant scanning a mailbox asks which receipts are already read into
// the app for a range of receipt dates, so it hands over only what is missing. receipts_from_email knows only
// what an assistant handed over; a slip a person typed in or photographed has no email. A real database, the
// REAL door through the SDK's own client, readings made through the app's own modules. Invented people,
// shops and figures only.
//
// What they hold down:
//   - the receipts on the books and those read and waiting for a person, by receipt date, both ends included,
//     oldest first, one business when asked; a voided one (its slip is back in review as a draft, which is
//     listed) and one dated outside the range are not listed;
//   - each with the fields an assistant needs to match an invoice: supplier, invoice number, date, total;
//   - the range is checked: real days, the last not before the first, at most 92 days;
//   - a read key may use it; an employee's key may not (the books screen is not an employee's).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import { ON_FILE_MAX_DAYS } from "../src/mcp/tools";
import * as drafts from "../src/receipts/drafts";
import * as originals from "../src/receipts/originals";
import * as review from "../src/receipts/review";
import { bucketStorage } from "../src/receipts/storage";
import { jsonOf, makeKey, makeWorld, sdkClient, setDoor, textOf, type McpWorld } from "./helpers/mcp";

// 2026-12-11 10:00 in Toronto.
const NOW = new Date("2026-12-11T15:00:00.000Z");
const ADMIN = "S_001";
const MANAGER = "S_002";
const EMPLOYEE = "S_003";
const config = Config.fromRows([]);
let w: McpWorld;

beforeAll(async () => {
  w = await makeWorld(NOW);
  await setDoor(w, true);
  await seed();
}, 120_000);
afterAll(async () => {
  await w?.close();
});

let serial = 0;
async function original(): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional on-file receipt ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(w.db, (tx) =>
    originals.add(tx, bucketStorage(w.bucket), { bytes, sha256, contentType: "application/pdf", business: null, source: "upload", fileName: `f${serial}.pdf`, note: null }, { staffId: MANAGER, role: "manager" }, NOW),
  );
  return (r.record as { id: string }).id;
}
const actor = { staffId: MANAGER, role: "manager" } as const;
const suppliers = new Map<string, string>();
const fieldsOf = (originalId: string, supplierName: string, date: string, total: string, invoice: string): Record<string, unknown> => ({
  original_id: originalId,
  supplier: { name: supplierName },
  invoice_number: invoice,
  date,
  kind: "stock",
  amounts: { total },
});
/** On the books through the app's own steps (read, corrected, confirmed), as the review screen does. */
async function onBooks(business: "cstore" | "vape", supplierName: string, date: string, total: string, invoice: string): Promise<string> {
  const id = await original();
  return withTransaction(w.db, async (tx) => {
    let sid = suppliers.get(supplierName);
    if (sid === undefined) {
      sid = (await review.createSupplier(tx, { displayName: supplierName }, actor, NOW)).supplier.id as string;
      suppliers.set(supplierName, sid);
    }
    const fields = fieldsOf(id, supplierName, date, total, invoice);
    const read = await drafts.propose(tx, fields, { kind: "person", staffId: MANAGER }, config, NOW);
    const c = await review.saveCorrection(tx, { ...fields, draft_id: read.draft.id, business, supplier_id: sid }, actor, config, NOW);
    const done = await review.confirm(tx, { originalId: id, draftId: c.review.draft?.id, reason: c.review.confirm?.reasonNeeded ? "a fictional test" : undefined, learnSigns: [], rememberSpelling: false }, actor, config, NOW);
    return done.receipt.id as string;
  });
}
/** Read by a person and not yet confirmed. */
async function draft(supplierName: string, date: string, total: string, invoice: string): Promise<void> {
  const id = await original();
  await withTransaction(w.db, (tx) => drafts.propose(tx, fieldsOf(id, supplierName, date, total, invoice), { kind: "person", staffId: MANAGER }, config, NOW));
}

async function seed(): Promise<void> {
  await onBooks("cstore", "Fictional Murray Wholesale", "2026-11-28", "80.65", "INV/2026/14774");
  await onBooks("vape", "Fictional Smoke Distro", "2026-12-04", "2572.80", "11096");
  await onBooks("cstore", "Fictional Murray Wholesale", "2026-12-05", "169.58", "INV/2026/15124");
  await draft("Fictional Murray Wholesale", "2026-12-07", "96.68", "INV/2026/15193");
  const voided = await onBooks("cstore", "Fictional Oak Grocer", "2026-12-06", "40.00", "OAK-1");
  await withTransaction(w.db, (tx) => review.voidReceipt(tx, { receiptId: voided, reason: "typed twice by mistake" }, { staffId: ADMIN, role: "admin" }, config, NOW));
  await onBooks("cstore", "Fictional Oak Grocer", "2026-10-01", "12.00", "OAK-0");
}

describe("receipts_on_file", () => {
  it("lists what is on the books and what is read and waiting, by receipt date, oldest first; never a voided one or one outside the range", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: MANAGER, right: "read" })).key);
    const r = await c.callTool({ name: "receipts_on_file", arguments: { from: "2026-11-28", to: "2026-12-11" } });
    const a = jsonOf(r) as { from: string; to: string; business: string | null; receipts: Array<Record<string, unknown>> };
    expect(a.from).toBe("2026-11-28");
    expect(a.business).toBeNull();
    expect(a.receipts.map((x) => [x["date"], x["business"], x["supplier"], x["invoice_number"], x["total"], x["status"]])).toEqual([
      ["2026-11-28", "cstore", "Fictional Murray Wholesale", "INV/2026/14774", "80.65", "confirmed"],
      ["2026-12-04", "vape", "Fictional Smoke Distro", "11096", "2572.80", "confirmed"],
      ["2026-12-05", "cstore", "Fictional Murray Wholesale", "INV/2026/15124", "169.58", "confirmed"],
      // The voided one is not listed; voiding sends its slip back to review as a new draft, and that is.
      ["2026-12-06", "cstore", "Fictional Oak Grocer", "OAK-1", "40.00", "draft"],
      ["2026-12-07", null, "Fictional Murray Wholesale", "INV/2026/15193", "96.68", "draft"],
    ]);
    expect(a.receipts[0]?.["confirmed_at"]).toBe(NOW.toISOString());
    expect(a.receipts[4]?.["confirmed_at"]).toBeNull();
    expect(a.receipts.some((x) => x["status"] === "voided")).toBe(false);
    expect(a.receipts.every((x) => /^pr[0-9a-f]{24}$/.test(String(x["id"])))).toBe(true);
    expect(textOf(r).split("\n")[0]).toBe("5 receipts dated 2026-11-28 to 2026-12-11: 3 on the books, 2 read and waiting for a person.");
    await c.close();
  });

  it("one business when asked; both ends of the range are included", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: ADMIN })).key);
    const vape = jsonOf(await c.callTool({ name: "receipts_on_file", arguments: { from: "2026-12-04", to: "2026-12-04", business: "vape" } })) as { receipts: Array<Record<string, unknown>> };
    expect(vape.receipts.map((x) => x["invoice_number"])).toEqual(["11096"]);
    const cstore = jsonOf(await c.callTool({ name: "receipts_on_file", arguments: { from: "2026-11-28", to: "2026-12-05", business: "cstore" } })) as { receipts: Array<Record<string, unknown>> };
    expect(cstore.receipts.map((x) => x["invoice_number"])).toEqual(["INV/2026/14774", "INV/2026/15124"]);
    await c.close();
  });

  it("the range is checked: real days, the last not before the first, at most 92 days", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: ADMIN })).key);
    const ask = (args: Record<string, unknown>) => c.callTool({ name: "receipts_on_file", arguments: args });
    expect(ON_FILE_MAX_DAYS).toBe(92);
    const bad = await ask({ from: "2026-02-30", to: "2026-03-01" });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("real days");
    expect(textOf(await ask({ from: "2026-12-05", to: "2026-12-04" }))).toContain("to is before from");
    expect(textOf(await ask({ from: "2026-09-01", to: "2026-12-02" }))).toContain("at most 92 days"); // 93 days
    expect((await ask({ from: "2026-09-01", to: "2026-12-01" })).isError).toBeFalsy(); // 92 days
    expect(textOf(await ask({ from: "12/05/2026", to: "2026-12-06" }))).toMatch(/Bad input for receipts_on_file/);
    expect(textOf(await ask({ from: "2026-12-01", to: "2026-12-06", business: "both" }))).toMatch(/Bad input for receipts_on_file/);
    await c.close();
  });

  it("a payroll admin's read key may use it; an employee's key is refused and not listed it", async () => {
    const pay = await sdkClient(w, (await makeKey(w, { staffId: "S_004" })).key);
    expect((await pay.callTool({ name: "receipts_on_file", arguments: { from: "2026-12-01", to: "2026-12-11" } })).isError).toBeFalsy();
    await pay.close();
    const emp = await sdkClient(w, (await makeKey(w, { staffId: EMPLOYEE })).key);
    expect((await emp.listTools()).tools.map((t) => t.name)).not.toContain("receipts_on_file");
    const r = await emp.callTool({ name: "receipts_on_file", arguments: { from: "2026-12-01", to: "2026-12-11" } });
    expect(r.isError).toBe(true);
    await emp.close();
  });
});
