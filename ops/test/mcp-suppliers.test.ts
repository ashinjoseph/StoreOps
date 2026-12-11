// An assistant matches the supplier, a person approves what they see (Dec 11, the owner: "the human reviewer
// wouldn't have to find and match everything by hand, he could approve if what he sees on screen matches").
// A real database, the REAL door through the SDK's own client, the app's own modules. Invented people, shops and
// figures only.
//
// What they hold down:
//   - suppliers: the active suppliers on the list with their id, name, HST number, other spellings, receipts on
//     the books and the businesses they were for; q finds by name or spelling; an inactive one is not listed;
//     the books' roles only;
//   - receipt_propose's supplier.id: the reading is on that supplier although the printed name differs, and the
//     printed name is kept as printed; an unknown or inactive id is refused with words;
//   - approved in one step: no second supplier is made, the printed name is remembered as a spelling, and the
//     next invoice printed that way is matched by the app without an id.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import * as originals from "../src/receipts/originals";
import { confirmReading } from "../src/receipts/purchases";
import * as review from "../src/receipts/review";
import { bucketStorage } from "../src/receipts/storage";
import { jsonOf, makeKey, makeWorld, sdkClient, setDoor, textOf, type McpWorld } from "./helpers/mcp";

const NOW = new Date("2026-12-11T15:00:00.000Z");
const ADMIN = "S_001";
const MANAGER = "S_002";
const EMPLOYEE = "S_003";
const config = Config.fromRows([]);
const manager = { staffId: MANAGER, role: "manager" } as const;
let w: McpWorld;
const S: Record<string, string> = {};

let serial = 0;
async function original(business: "cstore" | "vape" | null): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional supplier match ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(w.db, (tx) =>
    originals.add(tx, bucketStorage(w.bucket), { bytes, sha256, contentType: "application/pdf", business, source: "upload", fileName: `m${serial}.pdf`, note: null }, manager, NOW),
  );
  return (r.record as { id: string }).id;
}
const supplier = async (displayName: string, hstNumber?: string) =>
  (await withTransaction(w.db, (tx) => review.createSupplier(tx, { displayName, hstNumber }, manager, NOW))).supplier.id as string;

beforeAll(async () => {
  w = await makeWorld(NOW);
  await setDoor(w, true);
  S["cartel"] = await supplier("Fictional Cartel", "123456789RT0001");
  S["murray"] = await supplier("Fictional Murray Wholesale");
  S["gone"] = await supplier("Fictional Closed Shop");
  await w.owner.query("update ops.suppliers set active = false where supplier_id = $1", [S["gone"]]);
}, 120_000);
afterAll(async () => {
  await w?.close();
});

describe("suppliers", () => {
  it("lists the active suppliers by name with their ids and HST numbers; q finds by name; an inactive one is not listed", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: MANAGER })).key);
    const all = jsonOf(await c.callTool({ name: "suppliers", arguments: {} })) as { suppliers: Array<Record<string, unknown>> };
    expect(all.suppliers.map((s) => [s["id"], s["name"], s["hst_number"]])).toEqual([
      [S["cartel"], "Fictional Cartel", "123456789RT0001"],
      [S["murray"], "Fictional Murray Wholesale", null],
    ]);
    const q = jsonOf(await c.callTool({ name: "suppliers", arguments: { q: "MURRAY wholesale" } })) as { suppliers: Array<Record<string, unknown>> };
    expect(q.suppliers.map((s) => s["name"])).toEqual(["Fictional Murray Wholesale"]);
    expect(textOf(await c.callTool({ name: "suppliers", arguments: { q: "50%_" } })).split("\n")[0]).toBe("0 suppliers on the list matching that.");
    await c.close();
  });

  it("an employee's key is refused it and not listed it", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: EMPLOYEE })).key);
    expect((await c.listTools()).tools.map((t) => t.name)).not.toContain("suppliers");
    expect((await c.callTool({ name: "suppliers", arguments: {} })).isError).toBe(true);
    await c.close();
  });
});

describe("receipt_propose with supplier.id, then approved in one step", () => {
  it("the reading is on the named supplier, the printed name kept; approved: no new supplier, the spelling remembered, the next one matched alone", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: ADMIN, right: "propose" })).key);
    const id = await original("vape");
    const p = await c.callTool({ name: "receipt_propose", arguments: { original_id: id, supplier: { name: "Pinnacle Commerce Inc.", id: S["cartel"] }, invoice_number: "20580", date: "2026-12-04", amounts: { total: "1225.62" } } });
    expect(p.isError, textOf(p)).toBeFalsy();
    const draft = await withTransaction(w.db, (tx) => review.getReview(tx, id, manager, config, NOW));
    expect(draft.draft?.supplier).toMatchObject({ id: S["cartel"], name: "Pinnacle Commerce Inc.", listedName: "Fictional Cartel" });

    const suppliersBefore = (await w.owner.one<{ n: number }>("select count(*)::int as n from ops.suppliers")).n;
    const done = await withTransaction(w.db, (tx) => confirmReading(tx, { originalId: id }, manager, config, NOW));
    expect(done.done).toBe(true);
    expect((await w.owner.one<{ n: number }>("select count(*)::int as n from ops.suppliers")).n).toBe(suppliersBefore);

    const listed = jsonOf(await c.callTool({ name: "suppliers", arguments: { q: "pinnacle" } })) as { suppliers: Array<Record<string, unknown>> };
    expect(listed.suppliers.map((s) => [s["name"], s["spellings"], s["receipts"], s["businesses"]])).toEqual([["Fictional Cartel", ["Pinnacle Commerce Inc."], 1, ["vape"]]]);

    // The next invoice printed the same way: matched by the app, no id given.
    const next = await original("vape");
    await c.callTool({ name: "receipt_propose", arguments: { original_id: next, supplier: { name: "PINNACLE COMMERCE INC." }, invoice_number: "20601", date: "2026-12-10", amounts: { total: "500.00" } } });
    const again = await withTransaction(w.db, (tx) => review.getReview(tx, next, manager, config, NOW));
    expect(again.draft?.supplier.id).toBe(S["cartel"]);
    await c.close();
  });

  it("an unknown or inactive supplier id is refused with words, and nothing is kept", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: ADMIN, right: "propose" })).key);
    const id = await original("cstore");
    const unknown = await c.callTool({ name: "receipt_propose", arguments: { original_id: id, supplier: { name: "Someone", id: "sp" + "0".repeat(20) }, amounts: { total: "1.00" } } });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain("ask the suppliers tool");
    const inactive = await c.callTool({ name: "receipt_propose", arguments: { original_id: id, supplier: { name: "Fictional Closed Shop", id: S["gone"] }, amounts: { total: "1.00" } } });
    expect(inactive.isError).toBe(true);
    expect(textOf(inactive)).toContain("no longer an active supplier");
    const bad = await c.callTool({ name: "receipt_propose", arguments: { original_id: id, supplier: { name: "Someone", id: "not-an-id" }, amounts: { total: "1.00" } } });
    expect(bad.isError).toBe(true);
    expect((await w.owner.one<{ n: number }>("select count(*)::int as n from ops.purchase_receipts where original_id = $1", [id])).n).toBe(0);
    await c.close();
  });
});
