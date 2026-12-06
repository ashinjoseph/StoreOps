// Filing a receipt by hand takes fewer steps and reads in plain words (card S6, review item B8). The server's
// side, through the REAL router and merged contract against a real database (the page's side is
// tests/suites/ui-receipts.js). Invented people, shops and figures only.
//
// What they hold down:
//   - the review pre-chooses the supplier whose name is exactly the printed one, and the business (the
//     uploader's only business, else what was said at upload, else the uploader's last receipt on the books),
//     never when two candidates tie; nothing is stored until the person saves, and a choice is never counted
//     as a correction;
//   - a statement is filed, not counted, in one step: no kind, no reason, absent from the books' totals and
//     from the cost history;
//   - a receipt printing "of which HST 7.15" is entered as it reads, passes, and its HST reaches the books'
//     HST total to the cent;
//   - nothing a person reads in the review or the confirm answers names a receipt, original, supplier or
//     staff id; "N changed at review" counts only what a person corrected.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config, loadConfig } from "../src/lib/config";
import * as businesses from "../src/receipts/businesses";
import * as originals from "../src/receipts/originals";
import * as review from "../src/receipts/review";
import { bucketStorage } from "../src/receipts/storage";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { makeWorld, setConfig, setDoor, type McpWorld } from "./helpers/mcp";

// 2026-12-06 10:00 in Toronto.
const NOW = new Date("2026-12-06T15:00:00.000Z");
let w: McpWorld;
const T: Record<string, string> = {};
const ADMIN = "S_001";
const MANAGER = "S_002";
const EMPLOYEE = "S_003"; // Cleo Marsh: cstore and vape
const ONE_SHOP = "S_006"; // Fay Lin: cstore only

beforeAll(async () => {
  w = await makeWorld(NOW);
  await w.owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, 'Fay Lin', true, 'employee', 'cstore')", [ONE_SHOP]);
});
afterAll(async () => {
  await w?.close();
});
beforeEach(async () => {
  w.clock.now = NOW;
  for (const t of ["price_flags", "item_costs", "receipt_observations", "supplier_items", "business_signs", "supplier_names", "purchase_receipt_lines", "purchase_receipts", "suppliers", "receipt_upload_tickets", "receipt_originals", "assistant_calls", "audit_log", "sessions", "config"]) {
    await w.owner.query(`delete from ops.${t}`);
  }
  await setDoor(w, true);
  await setConfig(w, "cstore_business_name", "Fictional Corner Mart");
  await setConfig(w, "vape_business_name", "Fictional Vape Co");
  for (const id of [ADMIN, MANAGER, EMPLOYEE, ONE_SHOP]) T[id] = (await createSession(w.db, id, Config.fromRows([]), NOW)).token;
});

let serial = 0;
const tick = () => {
  w.clock.now = new Date(w.clock.now.getTime() + 1000);
};
async function original(opts: { business?: "cstore" | "vape" | null; by?: string } = {}): Promise<string> {
  tick();
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional receipt by hand ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(w.db, (tx) =>
    originals.add(tx, bucketStorage(w.bucket), { bytes, sha256, contentType: "application/pdf", business: opts.business ?? null, source: "photo", fileName: null, note: null }, { staffId: opts.by ?? EMPLOYEE, role: "employee" }, w.clock.now),
  );
  return (r.record as { id: string }).id;
}
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
type Answer = { ok: boolean; result?: any; error?: { message: string } };
async function rpc(name: string, args: unknown[]): Promise<Answer> {
  tick();
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(w.testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => w.clock.now, log: () => undefined });
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as Answer;
}
async function ok(name: string, args: unknown[]): Promise<any> {
  const r = await rpc(name, args);
  if (!r.ok) throw new Error(`${name}: ${r.error?.message}`);
  return r.result;
}
const reviewOf = (id: string, by = MANAGER) => ok("rpcGetReceiptReview", [T[by], { id }]);
const enter = (id: string, fields: Record<string, unknown>, by = MANAGER) => ok("rpcEnterReceiptDraft", [T[by], { original_id: id, ...fields }]);
async function save(id: string, fields: Record<string, unknown>, choice: { business?: string | null; supplierId?: string | null }, by = MANAGER): Promise<any> {
  const r = await reviewOf(id, by);
  return (await ok("rpcSaveReceiptCorrection", [T[by], { original_id: id, draft_id: r.draft.id, business: choice.business ?? null, supplier_id: choice.supplierId ?? null, ...fields }])).review;
}
async function confirm(id: string, by = MANAGER, extra: Record<string, unknown> = {}): Promise<Answer> {
  const r = await reviewOf(id, by);
  return rpc("rpcConfirmReceipt", [T[by], { originalId: id, draftId: r.draft.id, learnSigns: [], rememberSpelling: false, ...extra }]);
}
const books = async (business: string) => (await ok("rpcGetReceiptBooks", [T[MANAGER], { business }])).totals;
const newSupplier = async (name: string) => (await ok("rpcCreateReceiptSupplier", [T[MANAGER], { displayName: name }])).supplier.id as string;
const FIGURES = { supplier: { name: "Fictional Grocer" }, date: "2026-12-01", amounts: { subtotal: "10.00", hst: "1.30", total: "11.30" }, kind: "supplies" };

describe("pre-chosen when it can be, never on a tie", () => {
  it("the supplier whose name is exactly the printed one (case and spaces ignored) is pre-chosen; nothing is stored until saved", async () => {
    const id = await original();
    await enter(id, { ...FIGURES, supplier: { name: "fictional   GROCER" } });
    // The supplier is added to the list after the draft was read: the draft names none.
    const sp = await newSupplier("Fictional Grocer");
    const rv = await reviewOf(id);
    expect(rv.draft.supplier.id).toBe(null);
    expect(rv.preChosen.supplier).toEqual({ id: sp, displayName: "Fictional Grocer" });
    expect((await w.owner.one<{ supplier_id: string | null }>("select supplier_id from ops.purchase_receipts where original_id = $1 and status = 'draft'", [id])).supplier_id).toBe(null);
    // A draft that names its supplier already: nothing to pre-choose.
    const other = await original();
    await enter(other, FIGURES);
    expect((await reviewOf(other)).preChosen.supplier).toBe(null);
  });

  it("two suppliers answering to the printed name (one by its name, one by a spelling): a tie, none pre-chosen", async () => {
    const b = await newSupplier("Grocer Brothers");
    await withTransaction(w.db, (tx) => review.addSpelling(tx, { id: b, displayName: "Grocer Brothers" }, "Fictional Grocer", { staffId: MANAGER, role: "manager" }, NOW, null, (m) => new Error(m)));
    await newSupplier("Fictional Grocer");
    const id = await original();
    await enter(id, { ...FIGURES, supplier: { name: "Fictional Grocer" } });
    // The spelling matched at reading: the draft names Grocer Brothers; a new reading of a name that matches two is not pre-chosen.
    const rv = await reviewOf(id);
    expect(rv.draft.supplier.id).toBe(b);
    const tie = await review.preChoices(w.db, { ...rv.draft, supplier: { ...rv.draft.supplier, id: null } }, { business: null, added_by: EMPLOYEE }, await withTransaction(w.db, (tx) => loadConfig(tx)));
    expect(tie.supplier).toBe(null);
  });

  it("the business: the uploader's only business; else what was said at upload; the two disagreeing is a tie; the signs pointing at both is a tie", async () => {
    const fay = await original({ by: ONE_SHOP });
    await enter(fay, FIGURES);
    expect((await reviewOf(fay)).preChosen.business).toEqual({ key: "cstore", why: "Fay Lin, who added it, works for Fictional Corner Mart only" });
    const said = await original({ by: EMPLOYEE, business: "vape" });
    await enter(said, FIGURES);
    expect((await reviewOf(said)).preChosen.business).toEqual({ key: "vape", why: "Cleo Marsh said Fictional Vape Co when it was added" });
    const tie = await original({ by: ONE_SHOP, business: "vape" });
    await enter(tie, FIGURES);
    expect((await reviewOf(tie)).preChosen.business).toBe(null);
    await withTransaction(w.db, async (tx) => businesses.addSign(tx, { business: "cstore", kind: "card_last4", value: "4821" }, { staffId: ADMIN }, await loadConfig(tx), NOW));
    await withTransaction(w.db, async (tx) => businesses.addSign(tx, { business: "vape", kind: "card_last4", value: "7700" }, { staffId: ADMIN }, await loadConfig(tx), NOW));
    const both = await original({ by: ONE_SHOP });
    await enter(both, { ...FIGURES, paid: { how: "card", card_last4: "4821" }, buyer: { card_last4: "7700" } });
    expect((await reviewOf(both)).draft.business.decidedBy).toEqual(["conflict"]);
    expect((await reviewOf(both)).preChosen.business).toBe(null);
    // Decided by the signs: nothing to pre-choose.
    const signs = await original({ by: EMPLOYEE });
    await enter(signs, { ...FIGURES, buyer: { card_last4: "7700" } });
    expect((await reviewOf(signs)).preChosen.business).toBe(null);
  });

  it("else the uploader's last receipt on the books; two confirmed at the same instant for the two businesses is a tie", async () => {
    const sp = await newSupplier("Fictional Grocer");
    const first = await original({ by: EMPLOYEE });
    await enter(first, FIGURES);
    expect((await reviewOf(first)).preChosen.business).toBe(null);
    await save(first, FIGURES, { business: "vape", supplierId: sp });
    expect((await confirm(first)).ok).toBe(true);
    const next = await original({ by: EMPLOYEE });
    await enter(next, { ...FIGURES, invoice_number: "N-2", amounts: { total: "4.00" } });
    expect((await reviewOf(next)).preChosen.business).toEqual({ key: "vape", why: "the last receipt Cleo Marsh added that is on the books is Fictional Vape Co's" });
    // Two at the same instant, one for each business: a tie.
    const a = await original({ by: EMPLOYEE });
    const b = await original({ by: EMPLOYEE });
    const ta = { ...FIGURES, invoice_number: "T-1", amounts: { total: "7.00" } };
    const tb = { ...FIGURES, invoice_number: "T-2", amounts: { total: "8.00" } };
    await enter(a, ta);
    await enter(b, tb);
    await save(a, ta, { business: "cstore", supplierId: sp });
    await save(b, tb, { business: "vape", supplierId: sp });
    const at = new Date(w.clock.now.getTime() + 60_000);
    for (const id of [a, b]) {
      const rv = await reviewOf(id);
      await withTransaction(w.db, async (tx) => review.confirm(tx, { originalId: id, draftId: rv.draft.id }, { staffId: MANAGER, role: "manager" }, await loadConfig(tx), at));
    }
    w.clock.now = new Date(at.getTime() + 1000);
    expect((await reviewOf(next)).preChosen.business).toBe(null);
  });

  it("a pre-choice the person saves untouched is their choice from then on, and never counted as a correction", async () => {
    const id = await original({ by: ONE_SHOP });
    await enter(id, FIGURES);
    const sp = await newSupplier("Fictional Grocer");
    const rv = await reviewOf(id);
    // What the page sends when the person saves without touching the two pre-chosen fields.
    const saved = await save(id, FIGURES, { business: rv.preChosen.business.key, supplierId: rv.preChosen.supplier.id });
    expect(saved.draft.business).toMatchObject({ key: "cstore", decidedBy: ["person"] });
    expect(saved.draft.supplier.id).toBe(sp);
    const c = await confirm(id);
    expect(c.ok, c.error?.message).toBe(true);
    expect(c.result.receipt.changes.count).toBe(0);
    expect(c.result.receipt.changes.fields).toEqual([
      { field: "business", before: null, after: "cstore" },
      { field: "supplier", before: null, after: "Fictional Grocer" },
    ]);
    const row = (await ok("rpcGetReceiptBooks", [T[MANAGER], { business: "cstore" }])).items[0];
    expect(row.fieldsChanged).toBe(0);
  });

  it("only a figure a person corrected is counted: the total corrected and the kind chosen is one", async () => {
    const id = await original({ by: ONE_SHOP });
    await enter(id, { ...FIGURES, kind: undefined, amounts: { subtotal: "10.00", hst: "1.30", total: "11.40" } });
    const sp = await newSupplier("Fictional Grocer");
    await save(id, FIGURES, { business: "cstore", supplierId: sp });
    const c = await confirm(id);
    expect(c.ok, c.error?.message).toBe(true);
    expect(c.result.receipt.changes.count).toBe(1);
    expect(c.result.receipt.changes.fields.map((f: any) => f.field)).toEqual(["amounts.total", "kind", "business", "supplier"]);
  });
});

describe("a statement is filed, not counted, in one step", () => {
  it("no kind of purchase, no reason; out of the books' totals and the cost history", async () => {
    const sp = await newSupplier("Fictional Wholesale");
    const id = await original({ by: ONE_SHOP });
    const lines = [{ description: "Cola 24", code: "C24", quantity: "2", unit_price: "15.00", total: "30.00" }];
    await enter(id, { supplier: { name: "Fictional Wholesale" }, date: "2026-11-30", document_kind: "statement", amounts: { total: "312.40" }, lines });
    const rv = await save(id, { supplier: { name: "Fictional Wholesale" }, date: "2026-11-30", document_kind: "statement", amounts: { total: "312.40" }, lines }, { business: "cstore", supplierId: sp });
    expect(rv.draft.kind).toBe(null);
    expect(rv.confirm).toMatchObject({ allowed: true, missing: [], reasonNeeded: false, fileNotCounted: true });
    expect(rv.confirm.counts.words).toBe("Kept on file, not counted: a statement.");
    const c = await confirm(id);
    expect(c.ok, c.error?.message).toBe(true);
    expect(c.result.message).toBe("Filed with Fictional Corner Mart's receipts, not counted: a statement.");
    expect(c.result.receipt.confirmed).toMatchObject({ reason: null, failed: [] });
    expect(c.result.receipt.confirmed.checks.find((x: any) => x.check === "statement")).toMatchObject({ passed: false });
    expect(await books("cstore")).toMatchObject({ count: 0, total: "0.00", statements: 1 });
    // The cost history: nothing (the confirm records that it looked, and observed none of its lines).
    for (const t of ["item_costs", "supplier_items", "price_flags"]) expect((await w.owner.one<{ n: number }>(`select count(*)::int as n from ops.${t}`)).n, t).toBe(0);
    expect(await w.owner.query("select lines, lines_observed from ops.receipt_observations")).toEqual([{ lines: 1, lines_observed: 0 }]);
    // Anything but a statement still needs its kind.
    const plain = await original({ by: ONE_SHOP });
    await enter(plain, { supplier: { name: "Fictional Wholesale" }, date: "2026-11-30", amounts: { total: "5.00" } });
    const p = await save(plain, { supplier: { name: "Fictional Wholesale" }, date: "2026-11-30", amounts: { total: "5.00" } }, { business: "cstore", supplierId: sp });
    expect(p.confirm.missing).toEqual(["the kind of purchase"]);
  });
});

describe("tax inside the total", () => {
  it("'of which HST 7.15' entered as it reads passes, and its HST reaches the books' HST total to the cent", async () => {
    const sp = await newSupplier("Fictional Diner");
    const id = await original({ by: ONE_SHOP });
    const fields = { supplier: { name: "Fictional Diner" }, date: "2026-12-02", tax_included: true, amounts: { hst: "7.15", total: "62.15" }, kind: "supplies" };
    await enter(id, fields);
    const rv = await save(id, fields, { business: "cstore", supplierId: sp });
    expect(rv.draft.checks.find((x: any) => x.check === "hst_plausible")).toEqual({
      check: "hst_plausible",
      passed: true,
      words: "HST $7.15 is inside the total, as printed: the most HST inside the total ($62.15) can be is about $7.15 (13%, every line taxed), plus $0.02 for rounding.",
    });
    expect(rv.confirm).toMatchObject({ allowed: true, reasonNeeded: false, failed: [] });
    expect((await confirm(id)).ok).toBe(true);
    expect(await books("cstore")).toMatchObject({ count: 1, total: "62.15", hst: "7.15" });
    // A subtotal printed with the HST inside it adds up too.
    const sub = await original({ by: ONE_SHOP });
    const withSub = { ...fields, date: "2026-12-03", invoice_number: "D-2", amounts: { subtotal: "62.15", hst: "7.15", total: "62.15" } };
    await enter(sub, withSub);
    const r2 = await save(sub, withSub, { business: "cstore", supplierId: sp });
    expect(r2.draft.checks.find((x: any) => x.check === "parts_add_up")).toMatchObject({ passed: true });
    expect((await confirm(sub)).ok).toBe(true);
    expect(await books("cstore")).toMatchObject({ count: 2, total: "124.30", hst: "14.30" });
  });
});

describe("plain words: no id in what a person reads", () => {
  const ID = /\b(?:ro[0-9a-f]{24}|pr[0-9a-f]{24}|sp[0-9a-f]{20}|sn[0-9a-f]{20}|ak[0-9a-f]{16}|S_\d{3})\b/;
  /** Every person-facing sentence of a review or confirm answer: the words, the reasons, the messages, the changes as shown. */
  function sentences(x: unknown, key = ""): string[] {
    if (typeof x === "string") return ["words", "why", "missing", "message", "before", "after", "reason", "void_reason"].includes(key) || /words|message/i.test(key) ? [x] : [];
    if (Array.isArray(x)) return x.flatMap((v) => sentences(v, key));
    if (x !== null && typeof x === "object") return Object.entries(x as Record<string, unknown>).flatMap(([k, v]) => sentences(v, k));
    return [];
  }

  it("a duplicate on the books, an updated invoice, choices at review, the confirm and the void: every sentence is free of ids", async () => {
    const sp = await newSupplier("Fictional Wholesale");
    const inv = { supplier: { name: "Fictional Wholesale" }, invoice_number: "FW-1", date: "2026-11-30", amounts: { subtotal: "100.00", hst: "13.00", total: "113.00" }, kind: "stock" };
    const first = await original({ by: ONE_SHOP });
    await enter(first, inv);
    await save(first, inv, { business: "cstore", supplierId: sp });
    const one = await confirm(first);
    expect(one.ok).toBe(true);
    const again = await original({ by: ONE_SHOP });
    const upd = { ...inv, amounts: { subtotal: "110.00", hst: "14.30", total: "124.30" } };
    await enter(again, upd);
    const rv = await save(again, upd, { business: "cstore", supplierId: sp });
    const dup = rv.draft.checks.find((x: any) => x.check === "duplicate");
    expect(dup.words).toBe("Duplicate: invoice FW-1 from Fictional Wholesale is already on file (on the books of cstore: Fictional Wholesale, 2026-11-30, $113.00).");
    expect(dup.ref).toBe(one.result.receipt.id);
    const c = await confirm(again, MANAGER, { replaces: rv.confirm.revision.purchaseId });
    expect(c.ok, c.error?.message).toBe(true);
    const voided = await ok("rpcVoidReceipt", [T[MANAGER], { receiptId: c.result.receipt.id, reason: "Wrong figures" }]);
    const old = (await ok("rpcGetReceiptBooks", [T[MANAGER], { receiptId: one.result.receipt.id }])).receipt;
    const all = [...sentences(rv), ...sentences(c.result), ...sentences(voided), ...sentences(old), old.voided.reason];
    expect(all.length).toBeGreaterThan(10);
    for (const s of all) expect(s).not.toMatch(ID);
    expect(old.voided.reason).toBe("Replaced by an updated invoice: Fictional Wholesale, 2026-11-30, $124.30.");
  });
});
