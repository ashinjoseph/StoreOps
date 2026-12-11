// The Shopping Helper (docs/components/shopping-helper.md; cards SH-2 to SH-5; ADR-0049). NEW in the Operations app
// (ADR-0023): these tests are its specification. Everything through the Worker's own fetch (the RPC through the
// real router and merged contract, as ops_app), against a real database holding the repo's fictional store, with
// receipts read and confirmed through the RPCs. Invented people, shops and figures only.
//
// What they hold down:
//   - products per store: a name (unique among active ones), a unit, a barcode, other names to search by;
//   - an item (a supplier's own line) linked to a product with its units per pack; a new link replaces the old
//     (kept, marked), an unlink needs a reason, a joined item cannot be linked, the other store's product cannot;
//   - the benchmark: per unit, from every counted cost of the linked items, newest first; last price, median of
//     the last three, best of six months, how many purchases; one purchase is said plainly;
//   - the verdict, in integers: GOOD BUY at 5% or more below, SKIP more than 5% above, NEUTRAL between, with the
//     working; the document's worked example (30 cans at $30 against $1.10 a can) is a GOOD BUY, 10¢ (9%) below;
//   - every check is kept, and what was decided after it;
//   - an assistant's proposal is only that: a person approves (a new product made then) or rejects it;
//   - admin and manager only: a payroll admin and an employee are refused every call.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import worker from "../src/index";
import { Config } from "../src/lib/config";
import * as products from "../src/products/products";
import * as originals from "../src/receipts/originals";
import { bucketStorage, memoryBucket } from "../src/receipts/storage";
import { createTestDb, type TestDb } from "./helpers/db";
import { loadFixture } from "./helpers/fixture";

const ORIGIN = "https://ops.test";
const ADMIN = "S_001";
const MANAGER = "S_002";
const EMPLOYEE = "S_003";
const PAYROLL = "S_009";
const T: Record<string, string> = {};

let testDb: TestDb;
let owner: Db & { close(): Promise<void> };
let app: Db & { close(): Promise<void> };
const bucket = memoryBucket();
const env = (): Record<string, unknown> => ({ OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: "sh-test-pepper-not-a-secret", RECEIPTS: bucket });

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
const as = (who: string, name: string, input: Record<string, unknown>) => ok(name, [T[who], input]);

let serial = 0;
async function original(business: "cstore" | "vape"): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional shopping helper ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(app, (tx) =>
    originals.add(tx, bucketStorage(bucket), { bytes, sha256, contentType: "application/pdf", business, source: "upload", fileName: `s${serial}.pdf`, note: null }, { staffId: MANAGER, role: "manager" }, new Date()),
  );
  return (r.record as { id: string }).id;
}
/** A receipt read with its lines and added to the books in one step. */
async function bought(business: "cstore" | "vape", supplier: string, date: string, lines: Array<Record<string, unknown>>, total: string): Promise<string> {
  const id = await original(business);
  await as(MANAGER, "rpcEnterReceiptDraft", { original_id: id, supplier: { name: supplier }, invoice_number: `SH-${serial}`, date, kind: "stock", amounts: { total }, lines });
  const r = await as(MANAGER, "rpcConfirmReading", { originalId: id, business, reason: "fictional test receipt" });
  if (!r.done) throw new Error(`not added: ${JSON.stringify(r)}`);
  return r.receipt.id;
}
const items = async (business: string, linked = false) => (await as(MANAGER, "rpcGetBuyProductItems", { business, linked, limit: 50 })).items as Array<any>;
const itemOf = async (business: string, line: string, linked = false) => (await items(business, linked)).find((i) => i.line === line);

let RED = "";
beforeAll(async () => {
  testDb = await createTestDb();
  await loadFixture(testDb);
  owner = await connect(testDb.ownerUrl);
  app = await connect(testDb.appUrl);
  await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, 'Fictional Payroll Clerk', true, 'payroll_admin', 'cstore,vape')", [PAYROLL]);
  for (const id of [ADMIN, MANAGER, EMPLOYEE, PAYROLL]) T[id] = (await createSession(app, id, Config.fromRows([]), new Date())).token;
  await bought("cstore", "Fictional Murray Wholesale", "2026-12-01", [{ description: "FICT ENERGY 24PK", code: "FE24", quantity: "2", unit_price: "26.40", total: "52.80" }], "52.80");
  await bought("cstore", "Fictional Big Box Club", "2026-12-05", [{ description: "FICTENERGY 30PK", quantity: "1", unit_price: "33.00", total: "33.00" }], "33.00");
  await bought("cstore", "Fictional Murray Wholesale", "2026-12-08", [
    { description: "FICT ENERGY 24PK", code: "FE24", quantity: "1", unit_price: "27.60", total: "27.60" },
    { description: "FICT CHIPS CASE", code: "FC12", quantity: "1", unit_price: "18.00", total: "18.00" },
    { description: "FICT GUM BOX", code: "FG20", quantity: "1", unit_price: "10.00", total: "10.00" },
  ], "55.60");
  await bought("vape", "Fictional Cloud Supply", "2026-12-04", [{ description: "FICT POD 4PK", quantity: "1", unit_price: "20.00", total: "20.00" }], "20.00");
}, 180_000);
afterAll(async () => {
  await owner?.close();
  await app?.close();
  await testDb?.drop();
});

describe("the pure parts: per unit and the verdict, in integers", () => {
  it("the document's worked example: 30 cans at $30 against $1.10 a can is a GOOD BUY, 10¢ (9%) below", () => {
    const shelf = products.shelfPerUnit(3000, 30_000);
    expect(products.ttText(shelf)).toBe("1.00");
    expect(products.verdictOf(shelf, 11000n, 500)).toBe("good_buy");
    expect(products.percentTenths(shelf, 11000n)).toBe(91n);
  });
  it("the edges: exactly 5% below is GOOD BUY, exactly 5% above is NEUTRAL, a cent more is SKIP", () => {
    expect(products.verdictOf(9500n, 10000n, 500)).toBe("good_buy");
    expect(products.verdictOf(9501n, 10000n, 500)).toBe("neutral");
    expect(products.verdictOf(10500n, 10000n, 500)).toBe("neutral");
    expect(products.verdictOf(10501n, 10000n, 500)).toBe("skip");
    expect(products.verdictOf(10000n, 10000n, 500)).toBe("neutral");
  });
  it("the settings: a blank or a bad value reads as 5% and 60/120 days", () => {
    const c = (rows: Array<[string, string]>) => Config.fromRows(rows.map(([key, value]) => ({ key, value })));
    expect(products.verdictHundredths(c([]))).toBe(500);
    expect(products.verdictHundredths(c([["buy_verdict_percent", "7.5"]]))).toBe(750);
    expect(products.verdictHundredths(c([["buy_verdict_percent", "five"]]))).toBe(500);
    expect([products.staleDays(c([])), products.oldDays(c([]))]).toEqual([60, 120]);
  });
  it("staleness: the age of the last purchase, getting stale at 60 days and stale at 120; one purchase said plainly", () => {
    const row = (date: string, per: string) => ({ cost_id: "c", receipt_id: "r", date, supplier: "S", supplier_id: "s", item_id: "i", line: "l", code: null, pack_price: per, how: "printed", units: "1.000", per_unit: per, quantity: "1" });
    const cfg = Config.fromRows([]);
    const one = products.benchmarkOf([row("2026-12-01", "1.1000")], "2026-12-11", cfg);
    expect(one).toMatchObject({ purchases: 1, ageDays: 10, freshness: "fresh" });
    expect(one?.caution).toContain("only one purchase");
    expect(products.benchmarkOf([row("2026-10-01", "1.1000"), row("2026-09-01", "1.2000")], "2026-12-01", cfg)).toMatchObject({ ageDays: 61, freshness: "getting_stale" });
    const old = products.benchmarkOf([row("2026-08-01", "1.1000"), row("2026-07-01", "1.2000")], "2026-12-01", cfg);
    expect(old).toMatchObject({ freshness: "stale" });
    expect(old?.caution).toContain("low confidence");
    expect(products.benchmarkOf([], "2026-12-01", cfg)).toBeNull();
  });
});

describe("products and links", () => {
  it("a product per store: one active name, a unit, a barcode; the same name in the other store is its own", async () => {
    const p = (await as(ADMIN, "rpcCreateBuyProduct", { business: "cstore", name: "  Fictional Energy  250ml ", unit: "can", barcode: "0612345678901" })).product;
    RED = p.id;
    expect(p).toMatchObject({ business: "cstore", name: "Fictional Energy 250ml", unit: "can", barcode: "0612345678901", items: 0, last: null });
    expect(await refused("rpcCreateBuyProduct", [T[MANAGER], { business: "cstore", name: "fictional energy 250ML", unit: "can" }])).toContain("is already on the list");
    expect(await refused("rpcCreateBuyProduct", [T[MANAGER], { business: "cstore", name: "Another", unit: "can", barcode: "0612345678901" }])).toContain("That barcode is Fictional Energy 250ml's already");
    expect(await refused("rpcCreateBuyProduct", [T[MANAGER], { business: "cstore", name: "Odd", unit: "crate" }])).toContain("The unit must be one of");
    expect(await refused("rpcCreateBuyProduct", [T[MANAGER], { business: "cstore", name: "Odd", unit: "can", barcode: "12ab" }])).toContain("6 to 14 digits");
    const vape = (await as(MANAGER, "rpcCreateBuyProduct", { business: "vape", name: "Fictional Energy 250ml", unit: "can" })).product;
    expect(vape.business).toBe("vape");
  });

  it("items with a cost and no product are listed, newest cost first; linking one moves it to the linked list", async () => {
    const before = await items("cstore");
    expect(before.map((i) => i.line).sort()).toEqual(["FICT CHIPS CASE", "FICT ENERGY 24PK", "FICT GUM BOX", "FICTENERGY 30PK"]);
    const fe = before.find((i) => i.line === "FICT ENERGY 24PK");
    expect(fe).toMatchObject({ supplier: "Fictional Murray Wholesale", code: "FE24", lastCost: "27.60", lastDate: "2026-12-08", costs: 2, link: null, proposal: null });
    const r = await as(MANAGER, "rpcLinkItem", { itemId: fe.itemId, productId: RED, unitsPerPack: "24" });
    expect(r.changed).toBe(true);
    expect(r.item.link).toEqual({ productId: RED, product: "Fictional Energy 250ml", unitsPerPack: "24" });
    const box = await itemOf("cstore", "FICTENERGY 30PK");
    await as(MANAGER, "rpcLinkItem", { itemId: box.itemId, productId: RED, unitsPerPack: 30 });
    expect((await items("cstore")).map((i) => i.line).sort()).toEqual(["FICT CHIPS CASE", "FICT GUM BOX"]);
    expect((await items("cstore", true)).map((i) => i.line).sort()).toEqual(["FICT ENERGY 24PK", "FICTENERGY 30PK"]);
  });

  it("the benchmark: per unit, newest first; last, median of three, best of six months; the history links each receipt", async () => {
    const p = await as(MANAGER, "rpcGetBuyProduct", { productId: RED });
    expect(p.history.map((h: any) => [h.date, h.supplier, h.packPrice, h.unitsPerPack, h.perUnit])).toEqual([
      ["2026-12-08", "Fictional Murray Wholesale", "27.60", "24", "1.15"],
      ["2026-12-05", "Fictional Big Box Club", "33.00", "30", "1.10"],
      ["2026-12-01", "Fictional Murray Wholesale", "26.40", "24", "1.10"],
    ]);
    expect(p.benchmark).toMatchObject({ purchases: 3, last: { perUnit: "1.15", date: "2026-12-08", supplier: "Fictional Murray Wholesale", packPrice: "27.60", unitsPerPack: "24" }, median: { perUnit: "1.10", of: 3 }, best: { perUnit: "1.10", date: "2026-12-05", supplier: "Fictional Big Box Club" } });
    expect(p.history.every((h: any) => /^pr[0-9a-f]{24}$/.test(h.receiptId))).toBe(true);
    expect(p.links.map((l: any) => [l.supplier, l.unitsPerPack, l.source])).toEqual([["Fictional Big Box Club", "30", "person"], ["Fictional Murray Wholesale", "24", "person"]]);
    expect(p.last).toEqual({ perUnit: "1.15", date: "2026-12-08", supplier: "Fictional Murray Wholesale" });
  });

  it("a check: the verdict with its working, against the last price paid, kept with what was decided", async () => {
    const good = await as(MANAGER, "rpcCheckPrice", { productId: RED, price: "30.00", units: "30" });
    expect(good).toMatchObject({ verdict: "good_buy", shelf: { price: "30.00", units: "30", perUnit: "1.00" }, difference: { perUnit: "0.15", percent: "13.0", direction: "below" }, perPack: "4.50", thresholdPercent: "5" });
    expect(good.words).toBe("GOOD BUY: 15¢ a can (13%) below the last price paid, 2026-12-08 from Fictional Murray Wholesale.");
    const neutral = await as(MANAGER, "rpcCheckPrice", { productId: RED, price: "1.20" });
    expect(neutral).toMatchObject({ verdict: "neutral", difference: { perUnit: "0.05", percent: "4.3", direction: "above" } });
    const skip = await as(MANAGER, "rpcCheckPrice", { productId: RED, price: "1.25" });
    expect(skip.verdict).toBe("skip");
    expect(skip.words).toMatch(/^SKIP: 10¢ a can \(9%\) above the last price paid/);
    const row = await owner.one<{ verdict: string; shelf_unit: string; benchmark_unit: string; via: string; staff_id: string; outcome: string | null }>(
      "select verdict, shelf_unit::text, benchmark_unit::text, via, staff_id, outcome from ops.price_lookups where lookup_id = $1",
      [good.lookupId],
    );
    expect(row).toEqual({ verdict: "good_buy", shelf_unit: "1.0000", benchmark_unit: "1.1500", via: "app", staff_id: MANAGER, outcome: null });
    expect(await as(MANAGER, "rpcSetPriceCheckOutcome", { lookupId: good.lookupId, outcome: "bought" })).toEqual({ lookupId: good.lookupId, outcome: "bought" });
    expect((await owner.one<{ outcome: string }>("select outcome from ops.price_lookups where lookup_id = $1", [good.lookupId])).outcome).toBe("bought");
    expect(await refused("rpcCheckPrice", [T[MANAGER], { productId: RED, price: "free" }])).toContain("shelf price");
    expect(await refused("rpcSetPriceCheckOutcome", [T[MANAGER], { lookupId: good.lookupId, outcome: "maybe" }])).toContain("bought or skipped");
  });

  it("a product with nothing linked: no verdict, said in words, still kept", async () => {
    const gum = (await as(MANAGER, "rpcCreateBuyProduct", { business: "cstore", name: "Fictional Gum", unit: "pack" })).product;
    const r = await as(MANAGER, "rpcCheckPrice", { productId: gum.id, price: "1.00" });
    expect(r).toMatchObject({ verdict: "no_history", difference: null, benchmark: null });
    expect(r.words).toContain("has no purchase linked to it yet");
  });

  it("unlink with a reason, then link again: the history follows the live link; old links are kept, marked", async () => {
    const fe = await itemOf("cstore", "FICT ENERGY 24PK", true);
    expect(await refused("rpcUnlinkItem", [T[MANAGER], { itemId: fe.itemId, reason: "" }])).toContain("3 to 300");
    await as(MANAGER, "rpcUnlinkItem", { itemId: fe.itemId, reason: "checking the pack size" });
    const one = await as(MANAGER, "rpcGetBuyProduct", { productId: RED });
    expect(one.benchmark).toMatchObject({ purchases: 1, last: { perUnit: "1.10", supplier: "Fictional Big Box Club" } });
    expect(one.benchmark.caution).toContain("only one purchase");
    await as(MANAGER, "rpcLinkItem", { itemId: fe.itemId, productId: RED, unitsPerPack: "12" });
    await as(MANAGER, "rpcLinkItem", { itemId: fe.itemId, productId: RED, unitsPerPack: "24" });
    expect((await as(MANAGER, "rpcLinkItem", { itemId: fe.itemId, productId: RED, unitsPerPack: "24.000" })).changed).toBe(false);
    expect((await as(MANAGER, "rpcGetBuyProduct", { productId: RED })).benchmark.last.perUnit).toBe("1.15");
    const rows = await owner.query<{ units: string; unlinked: boolean; reason: string | null }>(
      "select units_per_pack::text as units, unlinked_at is not null as unlinked, unlink_reason as reason from ops.item_products where item_id = $1 order by linked_at, link_id",
      [fe.itemId],
    );
    expect(rows.map((r) => [r.units, r.unlinked, r.reason])).toEqual([
      ["24.000", true, "checking the pack size"],
      ["12.000", true, "replaced by a new link"],
      ["24.000", false, null],
    ]);
  });

  it("other names and the barcode find a product; a removed name no longer does; the other store's product cannot be linked", async () => {
    const withAlias = (await as(MANAGER, "rpcAddBuyProductAlias", { productId: RED, alias: "Redbullish" })).product;
    expect(withAlias.aliases.map((a: any) => a.alias)).toEqual(["Redbullish"]);
    const find = async (q: string) => (await as(MANAGER, "rpcSearchBuyProducts", { business: "cstore", q })).products.map((p: any) => p.name);
    expect(await find("redbull")).toEqual(["Fictional Energy 250ml"]);
    expect(await find("0612345678901")).toEqual(["Fictional Energy 250ml"]);
    expect(await find("energy")).toEqual(["Fictional Energy 250ml"]);
    expect(await refused("rpcAddBuyProductAlias", [T[MANAGER], { productId: RED, alias: "Fictional Gum" }])).toContain("already finds Fictional Gum");
    await as(MANAGER, "rpcRemoveBuyProductAlias", { aliasId: withAlias.aliases[0].id });
    expect(await find("redbull")).toEqual([]);
    const vapeProduct = (await as(MANAGER, "rpcSearchBuyProducts", { business: "vape", q: "energy" })).products[0];
    const chips = await itemOf("cstore", "FICT CHIPS CASE");
    expect(await refused("rpcLinkItem", [T[MANAGER], { itemId: chips.itemId, productId: vapeProduct.id, unitsPerPack: "1" }])).toContain("the other store");
    expect(await refused("rpcLinkItem", [T[MANAGER], { itemId: chips.itemId, productId: RED, unitsPerPack: "0" }])).toContain("Units per pack");
  });

  it("renamed and made inactive: never deleted; an inactive product is not found, checked or linked", async () => {
    const gum = (await as(MANAGER, "rpcSearchBuyProducts", { business: "cstore", q: "gum" })).products[0];
    const renamed = (await as(MANAGER, "rpcUpdateBuyProduct", { productId: gum.id, name: "Fictional Gum Pack", notes: "the 10-stick pack" })).product;
    expect(renamed).toMatchObject({ name: "Fictional Gum Pack", notes: "the 10-stick pack", unit: "pack", active: true });
    await as(ADMIN, "rpcUpdateBuyProduct", { productId: gum.id, active: false });
    expect((await as(MANAGER, "rpcSearchBuyProducts", { business: "cstore", q: "gum" })).products).toEqual([]);
    expect(await refused("rpcCheckPrice", [T[MANAGER], { productId: gum.id, price: "1.00" }])).toContain("no longer active");
    expect((await owner.one<{ n: number }>("select count(*)::int as n from ops.products where product_id = $1", [gum.id])).n).toBe(1);
  });
});

describe("an assistant's proposals", () => {
  it("a proposal waits for a person: listed first; approved, a new product is made and linked; another is rejected", async () => {
    const chips = await itemOf("cstore", "FICT CHIPS CASE");
    const gum = await itemOf("cstore", "FICT GUM BOX");
    const key = { keyId: "ak" + "0".repeat(22), staffId: ADMIN };
    const a = await withTransaction(app, (tx) => products.proposeLink(tx, { itemId: chips.itemId, newProduct: { name: "Fictional Chips 40g", unit: "bag" }, unitsPerPack: "12", note: "case of 12 bags printed" }, key, new Date()));
    await withTransaction(app, (tx) => products.proposeLink(tx, { itemId: gum.itemId, productId: RED, unitsPerPack: "20" }, key, new Date()));
    const list = await items("cstore");
    // Both have a proposal and the same last date: their order between them is by id, so compared as a set.
    expect(list.every((i) => i.proposal !== null)).toBe(true);
    expect(list.map((i) => [i.line, i.proposal?.product, i.proposal?.isNew, i.proposal?.unitsPerPack]).sort()).toEqual([
      ["FICT CHIPS CASE", "Fictional Chips 40g", true, "12"],
      ["FICT GUM BOX", "Fictional Energy 250ml", false, "20"],
    ]);
    const approved = await as(MANAGER, "rpcDecideProductLink", { proposalId: a.proposalId, approve: true });
    expect(approved.status).toBe("approved");
    expect(approved.item.link).toMatchObject({ product: "Fictional Chips 40g", unitsPerPack: "12" });
    const made = await as(MANAGER, "rpcGetBuyProduct", { productId: approved.productId });
    expect(made).toMatchObject({ name: "Fictional Chips 40g", unit: "bag", benchmark: { last: { perUnit: "1.50" } } });
    expect(made.links[0].source).toBe("assistant");
    const gumProposal = (await items("cstore")).find((i) => i.line === "FICT GUM BOX").proposal.id;
    const rejected = await as(MANAGER, "rpcDecideProductLink", { proposalId: gumProposal, approve: false, reason: "gum is not the energy drink" });
    expect(rejected.status).toBe("rejected");
    expect((await itemOf("cstore", "FICT GUM BOX")).proposal).toBeNull();
    expect(await refused("rpcDecideProductLink", [T[MANAGER], { proposalId: gumProposal, approve: true }])).toContain("rejected already");
  });

  it("an assistant cannot propose for a linked item, nor a product of the other store", async () => {
    const fe = await itemOf("cstore", "FICT ENERGY 24PK", true);
    const key = { keyId: "ak" + "1".repeat(22), staffId: ADMIN };
    await expect(withTransaction(app, (tx) => products.proposeLink(tx, { itemId: fe.itemId, productId: RED, unitsPerPack: "24" }, key, new Date()))).rejects.toThrow("linked to a product already");
    const gum = await itemOf("cstore", "FICT GUM BOX");
    const vapeProduct = (await as(MANAGER, "rpcSearchBuyProducts", { business: "vape", q: "energy" })).products[0];
    await expect(withTransaction(app, (tx) => products.proposeLink(tx, { itemId: gum.itemId, productId: vapeProduct.id, unitsPerPack: "1" }, key, new Date()))).rejects.toThrow("the other store");
  });
});

describe("who may", () => {
  it("admin and manager only: a payroll admin and an employee are refused every call", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [
      ["rpcSearchBuyProducts", { business: "cstore" }],
      ["rpcGetBuyProduct", { productId: RED }],
      ["rpcGetBuyProductItems", { business: "cstore" }],
      ["rpcCreateBuyProduct", { business: "cstore", name: "X Y", unit: "can" }],
      ["rpcUpdateBuyProduct", { productId: RED, name: "X Y" }],
      ["rpcAddBuyProductAlias", { productId: RED, alias: "xy" }],
      ["rpcRemoveBuyProductAlias", { aliasId: "pa" + "0".repeat(20) }],
      ["rpcLinkItem", { itemId: "it" + "0".repeat(20), productId: RED, unitsPerPack: 1 }],
      ["rpcUnlinkItem", { itemId: "it" + "0".repeat(20), reason: "no" }],
      ["rpcDecideProductLink", { proposalId: "pp" + "0".repeat(20), approve: true }],
      ["rpcCheckPrice", { productId: RED, price: "1.00" }],
      ["rpcSetPriceCheckOutcome", { lookupId: "lk" + "0".repeat(20), outcome: "bought" }],
    ];
    for (const who of [PAYROLL, EMPLOYEE]) for (const [name, input] of calls) expect(await refused(name, [T[who], input]), `${who} ${name}`).toMatch(/FORBIDDEN/);
  });
});
