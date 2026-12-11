// The Shopping Helper, step 1 (Dec 11): an assistant reads every product line, because the store's price history is
// built from them. receipt_propose answers how many lines it read and how many give a cost, and says when the price
// history would get nothing. A real database, the REAL door through the SDK's own client, the app's own modules.
// Invented people, shops and figures only.
//
// What they hold down:
//   - lines_for_costs: the lines read and those that give a cost by the cost history's own rule (a unit price, or a
//     quantity and a line total, above zero), with a sentence when none or not all do; a statement or a credit note
//     gives no cost and is not nagged;
//   - the summary says it last, so "Nothing counts until a person confirms it" is never the part that is cut;
//   - the count is what the cost history really records once a person adds the reading to the books.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import * as originals from "../src/receipts/originals";
import { confirmReading } from "../src/receipts/purchases";
import { bucketStorage } from "../src/receipts/storage";
import { jsonOf, makeKey, makeWorld, sdkClient, setDoor, textOf, type McpWorld } from "./helpers/mcp";

const NOW = new Date("2026-12-11T15:00:00.000Z");
const config = Config.fromRows([]);
const manager = { staffId: "S_002", role: "manager" } as const;
let w: McpWorld;
let key = "";

let serial = 0;
async function original(): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional lines ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(w.db, (tx) =>
    originals.add(tx, bucketStorage(w.bucket), { bytes, sha256, contentType: "application/pdf", business: "cstore", source: "upload", fileName: `l${serial}.pdf`, note: null }, manager, NOW),
  );
  return (r.record as { id: string }).id;
}
async function propose(fields: Record<string, unknown>): Promise<{ id: string; text: string; data: any }> {
  const c = await sdkClient(w, key);
  const id = await original();
  const r = await c.callTool({ name: "receipt_propose", arguments: { original_id: id, supplier: { name: "Fictional Cash and Carry" }, invoice_number: `L-${serial}`, date: "2026-12-09", ...fields } });
  await c.close();
  expect(r.isError, textOf(r)).toBeFalsy();
  return { id, text: textOf(r).split("\n")[0] as string, data: jsonOf(r) };
}

beforeAll(async () => {
  w = await makeWorld(NOW);
  await setDoor(w, true);
  key = (await makeKey(w, { staffId: "S_001", right: "propose" })).key;
}, 120_000);
afterAll(async () => {
  await w?.close();
});

describe("receipt_propose says how many lines give a cost", () => {
  it("no lines: nothing for the price history, said in the answer and last in the summary", async () => {
    const r = await propose({ amounts: { total: "96.68" } });
    expect(r.data.lines_for_costs).toEqual({ lines: 0, with_a_cost: 0, note: "no product lines read: nothing from it goes into the price history. Read every product line and propose again" });
    expect(r.text).toMatch(/\. Nothing counts until a person confirms it\. No lines read: read every line\.$/);
  });

  it("three lines, one with no cost: counted by the cost history's rule; the count is what the history records once added", async () => {
    const r = await propose({
      amounts: { subtotal: "45.00", total: "45.00" },
      lines: [
        { description: "FICTIONAL COLA 24PK", code: "CK24", quantity: "2", unit_price: "12.50", total: "25.00" },
        { description: "FICTIONAL CHIPS CASE", quantity: "4", total: "16.00" },
        { description: "FICTIONAL SUNDRY", total: "4.00" },
      ],
    });
    expect(r.data.lines_for_costs).toEqual({ lines: 3, with_a_cost: 2, note: "1 of 3 lines give no cost (no unit price, and no quantity with a line total): read those figures if they are printed and propose again" });
    expect(r.text).toMatch(/\. Nothing counts until a person confirms it\. 3 lines read, 1 with no cost\.$/);
    const done = await withTransaction(w.db, (tx) => confirmReading(tx, { originalId: r.id }, manager, config, NOW));
    expect(done.done).toBe(true);
    const costs = await w.owner.one<{ n: number }>("select count(*)::int as n from ops.item_costs where receipt_id = $1 and counted", [(done as { receipt: { id: string } }).receipt.id]);
    expect(costs.n).toBe(2);
  });

  it("every line with a cost: just the count", async () => {
    const r = await propose({ amounts: { total: "30.00" }, lines: [{ description: "FICTIONAL ENERGY 30PK", quantity: "1", unit_price: "30.00", total: "30.00" }] });
    expect(r.data.lines_for_costs).toEqual({ lines: 1, with_a_cost: 1, note: null });
    expect(r.text).toMatch(/\. Nothing counts until a person confirms it\. 1 line read\.$/);
  });

  it("a statement gives no cost whatever its lines, and is not asked for lines", async () => {
    const r = await propose({ document_kind: "statement", amounts: { total: "500.00" } });
    expect(r.data.lines_for_costs).toEqual({ lines: 0, with_a_cost: 0, note: null });
  });
});
