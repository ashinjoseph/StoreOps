// The Shopping Helper through an assistant (card SH-6; docs/components/shopping-helper.md). "Red Bull 30-pack is
// $30 at the club, good buy?": the assistant finds the product, checks the price against the store's own last
// price, and says the verdict with its working. A real database, the REAL door through the SDK's own client, the
// app's own modules. Invented people, shops and figures only.
//
// What they hold down:
//   - search_products: candidates of one store by name, other name or barcode, with the last price per unit;
//   - get_benchmark and get_price_history: the same figures as the app's screen, per unit, newest first;
//   - check_price: the same verdict and words as the app, kept as a check made through an assistant (its key);
//   - unlinked_items and product_link_propose: a proposal waits for a person; a read key has no propose tool;
//   - an employee's key is refused them all (the screens are an admin's and a manager's).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import * as products from "../src/products/products";
import * as drafts from "../src/receipts/drafts";
import * as originals from "../src/receipts/originals";
import { confirmReading } from "../src/receipts/purchases";
import { bucketStorage } from "../src/receipts/storage";
import { jsonOf, makeKey, makeWorld, sdkClient, setDoor, textOf, type McpWorld } from "./helpers/mcp";

const NOW = new Date("2026-12-11T15:00:00.000Z");
const config = Config.fromRows([]);
const manager = { staffId: "S_002", role: "manager" } as const;
let w: McpWorld;
let FIZZ = "";

let serial = 0;
async function bought(supplier: string, date: string, lines: Array<Record<string, unknown>>, total: string): Promise<void> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional shopping ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const o = await withTransaction(w.db, (tx) =>
    originals.add(tx, bucketStorage(w.bucket), { bytes, sha256, contentType: "application/pdf", business: "cstore", source: "upload", fileName: `b${serial}.pdf`, note: null }, manager, NOW),
  );
  const id = (o.record as { id: string }).id;
  await withTransaction(w.db, (tx) => drafts.propose(tx, { original_id: id, supplier: { name: supplier }, invoice_number: `B-${serial}`, date, kind: "stock", amounts: { total }, lines }, { kind: "person", staffId: "S_002" }, config, NOW));
  const r = await withTransaction(w.db, (tx) => confirmReading(tx, { originalId: id, reason: "fictional" }, manager, config, NOW));
  if (!r.done) throw new Error(JSON.stringify(r));
}
const itemId = async (line: string): Promise<string> => (await w.owner.one<{ item_id: string }>("select item_id from ops.supplier_items where item_name = $1", [line])).item_id;

beforeAll(async () => {
  w = await makeWorld(NOW);
  await setDoor(w, true);
  await bought("Fictional Murray Wholesale", "2026-12-01", [{ description: "FICT FIZZ 24PK", code: "FZ24", quantity: "1", unit_price: "26.40", total: "26.40" }], "26.40");
  await bought("Fictional Big Box Club", "2026-12-05", [
    { description: "FICTFIZZ 30PK", quantity: "1", unit_price: "33.00", total: "33.00" },
    { description: "FICT CHIPS CASE", quantity: "1", unit_price: "18.00", total: "18.00" },
  ], "51.00");
  FIZZ = (await withTransaction(w.db, (tx) => products.createProduct(tx, { business: "cstore", name: "Fictional Fizz 250ml", unit: "can", barcode: "0612345000001" }, manager, NOW))).id;
  await withTransaction(w.db, async (tx) => products.linkItem(tx, { itemId: await itemId("FICT FIZZ 24PK"), productId: FIZZ, unitsPerPack: 24 }, manager, NOW));
  await withTransaction(w.db, async (tx) => products.linkItem(tx, { itemId: await itemId("FICTFIZZ 30PK"), productId: FIZZ, unitsPerPack: 30 }, manager, NOW));
}, 180_000);
afterAll(async () => {
  await w?.close();
});

describe("the Shopping Helper through an assistant", () => {
  it("search_products finds candidates by name or barcode, with the last price per unit; the other store has none", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: "S_002" })).key);
    const byName = jsonOf(await c.callTool({ name: "search_products", arguments: { business: "cstore", q: "fizz" } })) as any;
    expect(byName.products.map((p: any) => [p.name, p.unit, p.items_linked, p.last])).toEqual([["Fictional Fizz 250ml", "can", 2, { per_unit: "1.10", date: "2026-12-05", supplier: "Fictional Big Box Club" }]]);
    expect((jsonOf(await c.callTool({ name: "search_products", arguments: { business: "cstore", q: "0612345000001" } })) as any).products.map((p: any) => p.id)).toEqual([FIZZ]);
    expect((jsonOf(await c.callTool({ name: "search_products", arguments: { business: "vape", q: "fizz" } })) as any).products).toEqual([]);
    await c.close();
  });

  it("get_benchmark and get_price_history: the screen's figures, per unit, newest first; the supplier filter", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: "S_001" })).key);
    const b = await c.callTool({ name: "get_benchmark", arguments: { product_id: FIZZ } });
    expect(textOf(b).split("\n")[0]).toBe("Fictional Fizz 250ml: last paid 1.10 a can on 2026-12-05 from Fictional Big Box Club (2 purchases, fresh).");
    expect((jsonOf(b) as any).benchmark).toMatchObject({ purchases: 2, last: { per_unit: "1.10", pack_price: "33.00", units_per_pack: "30" }, median_of_last: { per_unit: "1.10", of: 2 } });
    const h = jsonOf(await c.callTool({ name: "get_price_history", arguments: { product_id: FIZZ, supplier: "murray" } })) as any;
    expect(h.purchases.map((p: any) => [p.date, p.supplier, p.pack_price, p.units_per_pack, p.per_unit])).toEqual([["2026-12-01", "Fictional Murray Wholesale", "26.40", "24", "1.10"]]);
    const unknown = await c.callTool({ name: "get_benchmark", arguments: { product_id: "pd" + "0".repeat(20) } });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain("No product with that id");
    await c.close();
  });

  it("check_price: the verdict and its working, the same as the app's; kept as an assistant's check", async () => {
    const { key, keyId } = await makeKey(w, { staffId: "S_002" });
    const c = await sdkClient(w, key);
    const r = await c.callTool({ name: "check_price", arguments: { product_id: FIZZ, price: "30.00", units: 30 } });
    const d = jsonOf(r) as any;
    expect(d).toMatchObject({ verdict: "good_buy", shelf: { per_unit: "1.00" }, difference: { per_unit: "0.10", percent: "9.1", direction: "below" }, per_pack: "3.00" });
    expect(textOf(r).split("\n")[0]).toBe("GOOD BUY: 10¢ a can (9%) below the last price paid, 2026-12-05 from Fictional Big Box Club.");
    const kept = await w.owner.one<{ via: string; key_id: string; verdict: string; staff_id: string }>("select via, key_id, verdict, staff_id from ops.price_lookups where lookup_id = $1", [d.check_id]);
    expect(kept).toEqual({ via: "assistant", key_id: keyId, verdict: "good_buy", staff_id: "S_002" });
    expect((await c.callTool({ name: "check_price", arguments: { product_id: FIZZ, price: "nothing" } })).isError).toBe(true);
    await c.close();
  });

  it("unlinked_items and product_link_propose: the proposal waits; a person approves it; a read key has no propose tool", async () => {
    const read = await sdkClient(w, (await makeKey(w, { staffId: "S_002", right: "read" })).key);
    expect((await read.listTools()).tools.map((t) => t.name)).not.toContain("product_link_propose");
    const list = jsonOf(await read.callTool({ name: "unlinked_items", arguments: { business: "cstore" } })) as any;
    expect(list.items.map((i: any) => [i.line, i.last_pack_price, i.proposal])).toEqual([["FICT CHIPS CASE", "18.00", null]]);
    await read.close();
    const c = await sdkClient(w, (await makeKey(w, { staffId: "S_002", right: "propose" })).key);
    const p = await c.callTool({ name: "product_link_propose", arguments: { item_id: list.items[0].id, new_product: { name: "Fictional Chips 40g", unit: "bag" }, units_per_pack: 12, note: "case of 12 printed" } });
    expect(p.isError, textOf(p)).toBeFalsy();
    expect(textOf(p).split("\n")[0]).toMatch(/^Proposal pp[0-9a-f]{20} kept for a person to approve\. Nothing changes until they do\.$/);
    const linked = await c.callTool({ name: "product_link_propose", arguments: { item_id: await itemId("FICT FIZZ 24PK"), product_id: FIZZ, units_per_pack: 24 } });
    expect(linked.isError).toBe(true);
    expect(textOf(linked)).toContain("linked to a product already");
    const pending = (jsonOf(await c.callTool({ name: "unlinked_items", arguments: { business: "cstore" } })) as any).items[0].proposal;
    expect(pending).toMatchObject({ product: "Fictional Chips 40g", new_product: true, units_per_pack: "12" });
    expect((await w.owner.one<{ n: number }>("select count(*)::int as n from ops.item_products where unlinked_at is null")).n).toBe(2);
    const done = await withTransaction(w.db, (tx) => products.decideProposal(tx, { proposalId: pending.id, approve: true }, manager, NOW));
    expect(done.status).toBe("approved");
    await c.close();
  });

  it("an employee's key is refused every Shopping Helper tool, and is not listed them", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: "S_003", right: "propose" })).key);
    const listed = (await c.listTools()).tools.map((t) => t.name);
    for (const name of ["search_products", "get_benchmark", "get_price_history", "check_price", "unlinked_items", "product_link_propose"]) {
      expect(listed, name).not.toContain(name);
      expect((await c.callTool({ name, arguments: {} })).isError, name).toBe(true);
    }
    await c.close();
  });
});
