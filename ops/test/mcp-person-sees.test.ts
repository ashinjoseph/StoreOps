// An assistant's key sees what its person sees (card S6, review item B7; ADR-0042). A real database, the
// REAL door (handleMcp, through the SDK's own client and as raw JSON-RPC), and the page's own rule of who
// may see which receipt original (originals.seeWindow / maySee). Invented people, shops and figures only.
//
// What they hold down:
//   - receipts_to_read and receipt_original answer an employee's key with that employee's own uploads of the
//     last 7 days only; a manager's, an admin's and a payroll admin's key with every one, as the app does;
//   - a colleague's original answers byte for byte as one that does not exist, and the call is recorded as
//     refused (not_yours); so does one's own original once it is older than the app shows;
//   - the role and the on/off switch are read at each call: a person switched off, or a role changed in the
//     middle of the day, takes effect on the next call;
//   - every other tool: a key whose person may not see a tool's screen in the app is refused it (not_for_role)
//     and is not listed it; the tools that were already right stay as they were;
//   - receipt_propose says a check the assistant cannot fix is for a person to settle, never a failure to
//     retry; my_proposals says an upload kept is kept, waiting for a person, never confirmed.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withTransaction } from "../src/db/tx";
import { loadConfig } from "../src/lib/config";
import { TOOLS } from "../src/mcp/tools";
import * as businesses from "../src/receipts/businesses";
import * as originals from "../src/receipts/originals";
import { bucketStorage } from "../src/receipts/storage";
import { MCP_URL, TOOLS_CALL, calls, jsonOf, makeKey, makeWorld, rawPost, sdkClient, setDoor, textOf, type McpWorld } from "./helpers/mcp";

// 2026-12-06 10:00 in Toronto.
const NOW = new Date("2026-12-06T15:00:00.000Z");
const DAY = 86_400_000;
const ADMIN = "S_001";
const MANAGER = "S_002";
const EMPLOYEE = "S_003"; // Cleo Marsh
const PAYROLL = "S_004";
const COLLEAGUE = "S_006"; // Fay Lin, another employee
let w: McpWorld;

beforeAll(async () => {
  w = await makeWorld(NOW);
  await w.owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, 'Fay Lin', true, 'employee', 'cstore')", [COLLEAGUE]);
});
afterAll(async () => {
  await w?.close();
});
beforeEach(async () => {
  w.clock.now = NOW;
  for (const t of ["purchase_receipt_lines", "purchase_receipts", "receipt_emails", "receipt_upload_tickets", "receipt_originals", "assistant_calls", "audit_log", "config"]) await w.owner.query(`delete from ops.${t}`);
  await w.owner.query("update ops.staff set active = (staff_id <> 'S_005')");
  await w.owner.query("update ops.staff set role = 'manager' where staff_id = $1", [MANAGER]);
  await setDoor(w, true);
});

let serial = 0;
/** An original added through the page's own module, by `by`, `ago` milliseconds before now. */
async function original(by: string, ago = 0): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional receipt ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const at = new Date(NOW.getTime() - ago);
  const r = await withTransaction(w.db, (tx) =>
    originals.add(tx, bucketStorage(w.bucket), { bytes, sha256, contentType: "application/pdf", business: null, source: "upload", fileName: `r${serial}.pdf`, note: null }, { staffId: by, role: "employee" }, at),
  );
  return (r.record as { id: string }).id;
}

/** The world every test starts from: Cleo's new and 8-day-old uploads, Fay's, Bram's (a manager's), and one of Cleo's set aside. */
async function world(): Promise<{ cleoNew: string; cleoOld: string; fay: string; bram: string; aside: string }> {
  const cleoOld = await original(EMPLOYEE, 8 * DAY);
  const fay = await original(COLLEAGUE, 3 * DAY);
  const bram = await original(MANAGER, 2 * DAY);
  const cleoNew = await original(EMPLOYEE, DAY);
  const aside = await original(EMPLOYEE, DAY / 2);
  await withTransaction(w.db, (tx) => originals.setAside(tx, { id: aside, aside: true, reason: "not a receipt" }, { staffId: MANAGER, role: "manager" }, NOW));
  return { cleoNew, cleoOld, fay, bram, aside };
}

const listed = async (client: Awaited<ReturnType<typeof sdkClient>>, args: Record<string, unknown> = {}) => jsonOf(await client.callTool({ name: "receipts_to_read", arguments: args })) as { waiting: number; receipts: Array<{ id: string }>; next: string | null };

describe("receipts_to_read and receipt_original apply the page's own rule", () => {
  it("an employee's key lists only that employee's own uploads of the last 7 days; a manager's, an admin's and a payroll admin's every one", async () => {
    const o = await world();
    const page = await withTransaction(w.db, (tx) => originals.inbox(tx, { staffId: EMPLOYEE, role: "employee" }, {}, NOW));
    // What the page shows Cleo: her own two of the last 7 days (the one set aside too: the page lists every status).
    expect(page.items.map((i) => i.id).sort()).toEqual([o.cleoNew, o.aside].sort());
    const cleo = await sdkClient(w, (await makeKey(w, { staffId: EMPLOYEE })).key);
    const mine = await listed(cleo);
    expect(mine.receipts.map((r) => r.id)).toEqual([o.cleoNew]);
    expect(mine.waiting).toBe(1);
    expect(textOf(await cleo.callTool({ name: "receipts_to_read", arguments: {} })).split("\n")[0]).toBe("1 original waiting to be read; 1 in this page, oldest first.");
    await cleo.close();
    for (const who of [MANAGER, ADMIN, PAYROLL]) {
      const c = await sdkClient(w, (await makeKey(w, { staffId: who })).key);
      const all = await listed(c);
      expect(all.receipts.map((r) => r.id), who).toEqual([o.cleoOld, o.fay, o.bram, o.cleoNew]);
      expect(all.waiting, who).toBe(4);
      await c.close();
    }
  });

  it("a colleague's original, and one's own past the 7 days, answer byte for byte as one that does not exist; the call is recorded as refused, not_yours", async () => {
    const o = await world();
    const { key, keyId } = await makeKey(w, { staffId: EMPLOYEE });
    const auth = { authorization: `Bearer ${key}` };
    const answer = async (id: string) => {
      const res = await rawPost(w, TOOLS_CALL("receipt_original", { id }, 7), auth);
      return { status: res.status, body: await res.text() };
    };
    const missing = await answer("ro" + "0".repeat(24));
    expect(missing.status).toBe(200);
    expect(JSON.parse(missing.body).result).toEqual({ content: [{ type: "text", text: "No receipt original with that id is waiting to be read or read already. Ask receipts_to_read for the ids." }], isError: true });
    for (const id of [o.fay, o.bram, o.cleoOld]) expect(await answer(id), id).toEqual(missing);
    // Her own new one is shown, as the page shows it.
    const own = await rawPost(w, TOOLS_CALL("receipt_original", { id: o.cleoNew }, 7), auth);
    expect(JSON.parse(await own.text()).result.content.map((c: { type: string }) => c.type)).toEqual(["text", "resource"]);
    const rows = (await calls(w)).filter((c) => c.key_id === keyId);
    expect(rows.map((c) => [c.tool, c.allowed, c.refusal])).toEqual([
      ["receipt_original", true, null],
      ["receipt_original", false, "not_yours"],
      ["receipt_original", false, "not_yours"],
      ["receipt_original", false, "not_yours"],
      ["receipt_original", true, null],
    ]);
    // The same original, through a manager's key: shown.
    const m = await sdkClient(w, (await makeKey(w, { staffId: MANAGER })).key);
    expect((await m.callTool({ name: "receipt_original", arguments: { id: o.fay } })).isError).toBeFalsy();
    await m.close();
  });

  it("a colleague's id as the page cursor answers as an unknown one: an empty page, nothing told", async () => {
    const o = await world();
    const cleo = await sdkClient(w, (await makeKey(w, { staffId: EMPLOYEE })).key);
    const unknown = await listed(cleo, { after: "ro" + "0".repeat(24) });
    expect(unknown).toEqual({ waiting: 1, receipts: [], next: null });
    expect(await listed(cleo, { after: o.fay })).toEqual(unknown);
    expect(await listed(cleo, { after: o.cleoOld })).toEqual(unknown);
    await cleo.close();
  });

  it("a person switched off: the key stops at once (401), and is recorded as person_inactive", async () => {
    await world();
    const { key, keyId } = await makeKey(w, { staffId: EMPLOYEE });
    expect((await rawPost(w, TOOLS_CALL("receipts_to_read"), { authorization: `Bearer ${key}` })).status).toBe(200);
    await w.owner.query("update ops.staff set active = false where staff_id = $1", [EMPLOYEE]);
    expect((await rawPost(w, TOOLS_CALL("receipts_to_read"), { authorization: `Bearer ${key}` })).status).toBe(401);
    expect((await calls(w)).filter((c) => c.key_id === keyId).map((c) => c.refusal)).toEqual([null, "person_inactive"]);
  });

  it("a role changed in the middle of the day takes effect on the next call: a manager made an employee sees only their own", async () => {
    const o = await world();
    const { key } = await makeKey(w, { staffId: MANAGER });
    const bram = await sdkClient(w, key);
    expect((await listed(bram)).receipts.map((r) => r.id)).toEqual([o.cleoOld, o.fay, o.bram, o.cleoNew]);
    expect((await bram.callTool({ name: "businesses", arguments: {} })).isError).toBeFalsy();
    await w.owner.query("update ops.staff set role = 'employee' where staff_id = $1", [MANAGER]);
    // The same client, the same key: the next call reads the role as it is now.
    expect((await listed(bram)).receipts.map((r) => r.id)).toEqual([o.bram]);
    expect((await bram.callTool({ name: "receipt_original", arguments: { id: o.fay } })).isError).toBe(true);
    expect((await bram.callTool({ name: "businesses", arguments: {} })).isError).toBe(true);
    await bram.close();
    // And back: everything again.
    await w.owner.query("update ops.staff set role = 'manager' where staff_id = $1", [MANAGER]);
    const again = await sdkClient(w, key);
    expect((await listed(again)).waiting).toBe(4);
    await again.close();
  });
});

describe("every other tool: what it answers, the screen that shows it, who sees that screen", () => {
  // The table of the card (also in ADR-0042): the tool, the app's call whose screen shows the same thing, and that call's roles.
  const TABLE: Array<[string, string | undefined, string[]]> = [
    ["whoami", undefined, ["admin", "manager", "payroll_admin", "employee"]],
    ["businesses", "rpcGetBusinesses", ["admin", "manager", "payroll_admin"]],
    ["my_proposals", undefined, ["admin", "manager", "payroll_admin", "employee"]],
    ["receipts_to_read", undefined, ["admin", "manager", "payroll_admin", "employee"]],
    ["receipt_original", undefined, ["admin", "manager", "payroll_admin", "employee"]],
    ["receipt_upload_start", undefined, ["admin", "manager", "payroll_admin", "employee"]],
    ["receipts_from_email", "rpcGetReceiptEmails", ["admin", "manager", "payroll_admin"]],
    ["receipts_on_file", "rpcGetReceiptBooks", ["admin", "manager", "payroll_admin"]],
    ["suppliers", "rpcGetReceiptSuppliers", ["admin", "manager", "payroll_admin"]],
    ["receipt_email_done", "rpcGetReceiptEmails", ["admin", "manager", "payroll_admin"]],
    ["receipt_propose", "rpcEnterReceiptDraft", ["admin", "manager"]],
    ["search_products", "rpcSearchBuyProducts", ["admin", "manager"]],
    ["get_benchmark", "rpcGetBuyProduct", ["admin", "manager"]],
    ["get_price_history", "rpcGetBuyProduct", ["admin", "manager"]],
    ["check_price", "rpcCheckPrice", ["admin", "manager"]],
    ["unlinked_items", "rpcGetBuyProductItems", ["admin", "manager"]],
    ["product_link_propose", "rpcLinkItem", ["admin", "manager"]],
  ];
  // The two planning tools (1.3.0): only a key made for planning sees them, whatever its person's role (test/delivery-planning.test.ts).
  const PLAN_TOOLS: Array<[string, string]> = [
    ["deliveries_to_plan", "rpcGetDeliveries"],
    ["delivery_plan_propose", "rpcGetDeliveries"],
  ];
  it("each tool names its screen; the list covers every tool", () => {
    expect(TOOLS.map((t) => [t.name, t.screen])).toEqual([...TABLE.map(([n, s]) => [n, s]), ...PLAN_TOOLS]);
  });

  const PEOPLE: Array<[string, string]> = [
    [ADMIN, "admin"],
    [MANAGER, "manager"],
    [PAYROLL, "payroll_admin"],
    [EMPLOYEE, "employee"],
  ];
  it("tools/list shows a propose key only the tools its person's role may use; a call to another is refused, not_for_role, in plain words", async () => {
    for (const [who, role] of PEOPLE) {
      const { key, keyId } = await makeKey(w, { staffId: who, right: "propose" });
      const c = await sdkClient(w, key);
      const names = (await c.listTools()).tools.map((t) => t.name);
      expect(names, role).toEqual(TABLE.filter(([, , roles]) => roles.includes(role)).map(([n]) => n));
      for (const [name, , roles] of TABLE) {
        if (roles.includes(role)) continue;
        const r = await c.callTool({ name, arguments: {} });
        expect([r.isError, textOf(r)], `${role} ${name}`).toEqual([true, expect.stringMatching(new RegExp(`^${name} answers what the app shows only to some people, and .+ cannot see it in the app, so this key cannot either\\. A key sees what its person sees\\.$`))]);
      }
      const refused = (await calls(w)).filter((x) => x.key_id === keyId && x.refusal !== null);
      expect(refused.map((x) => x.refusal), role).toEqual(TABLE.filter(([, , roles]) => !roles.includes(role)).map(() => "not_for_role"));
      await c.close();
    }
  });

  it("an employee's propose key may still hand over a receipt, as the employee may in the app, and is told what became of it in its own key's list", async () => {
    const { key } = await makeKey(w, { staffId: EMPLOYEE, right: "propose" });
    const c = await sdkClient(w, key);
    const start = await c.callTool({ name: "receipt_upload_start", arguments: { source: "assistant" } });
    expect(start.isError).toBeFalsy();
    expect((jsonOf(await c.callTool({ name: "whoami", arguments: {} })) as { name: string }).name).toBe("Cleo Marsh");
    expect((jsonOf(await c.callTool({ name: "my_proposals", arguments: {} })) as { proposals: Array<{ status: string }> }).proposals.map((p) => p.status)).toEqual(["waiting"]);
    await c.close();
  });

  it("my_proposals shows a draft's fate only to a person who may see drafts in the app: a manager's draft, then the manager made an employee", async () => {
    const id = await original(EMPLOYEE);
    const { key } = await makeKey(w, { staffId: MANAGER, right: "propose" });
    const c = await sdkClient(w, key);
    expect((await c.callTool({ name: "receipt_propose", arguments: { original_id: id, amounts: { total: "5.00" } } })).isError).toBeFalsy();
    const kinds = async () => ((jsonOf(await c.callTool({ name: "my_proposals", arguments: {} })) as { proposals: Array<{ kind: string }> }).proposals ?? []).map((p) => p.kind);
    expect(await kinds()).toEqual(["receipt_draft"]);
    await w.owner.query("update ops.staff set role = 'employee' where staff_id = $1", [MANAGER]);
    expect(await kinds()).toEqual([]);
    await c.close();
  });
});

describe("what receipt_propose and my_proposals say is true (receipts finding 5)", () => {
  it("perfect figures with the business not known: no check failed; the business is for a person to settle, not a reason to propose again", async () => {
    const id = await original(EMPLOYEE);
    const c = await sdkClient(w, (await makeKey(w, { staffId: ADMIN, right: "propose" })).key);
    const r = await c.callTool({
      name: "receipt_propose",
      arguments: { original_id: id, supplier: { name: "Fictional Grocer" }, date: "2026-12-01", amounts: { subtotal: "10.00", hst: "1.30", total: "11.30" } },
    });
    const line = textOf(r).split("\n")[0] as string;
    expect(line).toMatch(/: business not known \(not known: nothing printed matched\); 1 for a person to settle \(business\), not to retry\. Nothing counts until a person confirms it\. No lines read: read every line\.$/);
    expect(line).not.toMatch(/failed/);
    const data = jsonOf(r) as { look_again: string[]; for_a_person: string[]; checks: Array<{ check: string; result: string }> };
    expect([data.look_again, data.for_a_person]).toEqual([[], ["business"]]);
    expect(data.checks.find((x) => x.check === "business")?.result).toBe("for a person to settle");
    expect(data.checks.filter((x) => x.result === "failed")).toEqual([]);
    // With the buyer's card a sign of cstore, every check passes.
    await withTransaction(w.db, async (tx) => businesses.addSign(tx, { business: "cstore", kind: "card_last4", value: "4821" }, { staffId: ADMIN }, await loadConfig(tx), NOW));
    const again = await c.callTool({
      name: "receipt_propose",
      arguments: { original_id: id, supplier: { name: "Fictional Grocer" }, date: "2026-12-01", amounts: { subtotal: "10.00", hst: "1.30", total: "11.30" }, buyer: { card_last4: "4821" } },
    });
    expect(textOf(again).split("\n")[0]).toMatch(/; all checks passed\. Nothing counts/);
    await c.close();
  });

  it("an upload kept is kept, waiting for a person: never confirmed", async () => {
    const c = await sdkClient(w, (await makeKey(w, { staffId: EMPLOYEE, right: "propose" })).key);
    const url = (jsonOf(await c.callTool({ name: "receipt_upload_start", arguments: { source: "assistant" } })) as { upload: { url: string } }).upload.url;
    const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional kept upload ${Math.random()}\n%%EOF\n`);
    const { handleTicketUpload } = await import("../src/receipts/routes");
    const { connect } = await import("../src/db/client");
    const res = await handleTicketUpload(new Request(url, { method: "PUT", headers: { "content-length": String(bytes.byteLength) }, body: bytes }), {
      openDb: () => connect(w.testDb.appUrl),
      storage: bucketStorage(w.bucket),
      now: () => NOW,
      log: () => undefined,
    });
    expect(res.status).toBe(201);
    const [p] = (jsonOf(await c.callTool({ name: "my_proposals", arguments: {} })) as { proposals: Array<{ status: string; note: string }> }).proposals;
    expect(p?.status).toBe("kept");
    expect(p?.note).toMatch(/^Kept, waiting for a person: receipt original ro[0-9a-f]{24}\. Nothing counts until a person reads and confirms it\.$/);
    expect((jsonOf(await c.callTool({ name: "my_proposals", arguments: { status: "confirmed" } })) as { proposals: unknown[] }).proposals).toEqual([]);
    await c.close();
  });
});

void MCP_URL;
