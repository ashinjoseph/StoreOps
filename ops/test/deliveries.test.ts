// Deliveries and the driver's run (card P5-07): the module and its calls, through the real RPC router, against a
// real database (ops_app), the fake website (its draft GET /deliveries) and a stub of Meta's WhatsApp API.
// Invented people, customers and addresses only.
//
// The owner's flow (Dec 12): the website's deliveries are copied in with the customer's details; an assistant
// proposes a run (driver and stops in order); the driver, a manager or an admin approves it; the driver records
// an ETA (the customer is messaged when a template is set), the ID check and the outcome. Details are wiped 7
// days after the delivery is done.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import * as deliveries from "../src/deliveries/deliveries";
import { wipeDeliveryDetails } from "../src/index";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { FAKE_BASE_URL, FAKE_CUSTOMERS, FAKE_DELIVERY_IDS, FAKE_STORE_ID, createFakeTill, type FakeTill } from "../src/till/fake";
import { createTestDb, type TestDb } from "./helpers/db";
import { noGlobalFetch } from "./helpers/no-network";

noGlobalFetch();

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

const ENV = { TILL_API_KEY: "dl-key-NOT-REAL-91c2", WHATSAPP_API_TOKEN: "wa-token-NOT-REAL-77" };
const NOW = new Date("2026-11-27T21:00:00Z"); // Friday 16:00 Toronto; the fake website's "today" is 2026-11-27
const DAY = "2026-11-27";
const META = "https://graph.facebook.com/v20.0/1234567890/messages";
const STAFF: Array<[string, string, string]> = [
  ["S_001", "Ada Quill", "admin"],
  ["S_002", "Bram Hale", "manager"],
  ["S_003", "Cleo Marsh", "employee"], // the driver
  ["S_004", "Dara Vance", "employee"], // someone else
];
const PEOPLE: Record<string, string> = { "tok-admin": "S_001", "tok-manager": "S_002", "tok-cleo": "S_003", "tok-dara": "S_004" };
const TOKENS: Record<string, string> = {};
const BASE_CONFIG: Record<string, string> = { till_enabled: "true", till_api_url: FAKE_BASE_URL };

let till: FakeTill;
let sent: Array<{ to: string; body: any }> = [];
const fetchBoth: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://graph.facebook.com/")) {
    sent.push({ to: url, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify({ messages: [{ id: "wamid.fake" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return till.fetch(input, init);
};

const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
async function call(name: string, token: string, input?: unknown, at: Date = NOW): Promise<{ ok: boolean; result?: any; message?: string }> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, fetch: fetchBoth, now: () => at, log: () => undefined });
  const args = input === undefined ? [TOKENS[token] ?? token] : [TOKENS[token] ?? token, input];
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  const body = (await res.json()) as any;
  return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
}
const ok = async (name: string, token: string, input?: unknown, at?: Date) => {
  const r = await call(name, token, input, at);
  expect(r.ok, r.message).toBe(true);
  return r.result;
};
/** A proposal as an assistant of the admin's key would make it (the tool calls this with the key's person and id). */
const propose = (stops: string[], driver = "S_003", keyId: string | null = "ak_fictional") =>
  withTransaction(db, (tx) => deliveries.propose(tx, { day: DAY, driverStaffId: driver, stops: stops.map((id) => ({ delivery_id: id })) }, { staffId: "S_001", keyId }, NOW));
const customer = (id: string) => db.one<any>("select * from ops.delivery_customers where delivery_id = $1", [id]);
const delivery = (id: string) => db.one<any>("select * from ops.deliveries where delivery_id = $1", [id]);

beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  owner = await connect(testDb.ownerUrl);
});
afterAll(async () => {
  await db?.close();
  await owner?.close();
  await testDb?.drop();
});
beforeEach(async () => {
  for (const t of ["delivery_run_stops", "delivery_runs", "delivery_customers", "deliveries", "audit_log", "sessions", "till_staff_links", "till_stores", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const [id, name, role] of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,18,true,$3,'cstore,vape')", [id, name, role]);
  for (const [k, v] of Object.entries(BASE_CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  await owner.query("insert into ops.till_stores (store_id, till_store_id, till_name, matched_by, matched_at) values ('store_main', $1, 'Fictional Vape', 'S_001', '2026-11-20T15:00:00Z')", [FAKE_STORE_ID]);
  for (const [name, staffId] of Object.entries(PEOPLE)) TOKENS[name] = (await createSession(db, staffId, Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
  till = createFakeTill({ key: ENV.TILL_API_KEY });
  sent = [];
});

describe("1. the website's deliveries are copied in, with the customer's details", () => {
  it("a refresh reads yesterday to a week ahead and writes each delivery and its customer; a second one updates, never duplicates", async () => {
    const r = await ok("rpcRefreshDeliveries", "tok-manager");
    expect(r).toMatchObject({ state: "ok", read: 4, from: "2026-11-26", to: "2026-12-04" });
    const d = await delivery(FAKE_DELIVERY_IDS.rowanToday);
    expect([d.order_number, d.website_state, Number(d.collect_amount), d.collect_method, d.id_required, d.postal_code, Number(d.lat)]).toEqual(["W-1041", "waiting", 44.07, "cash", true, "M1B 0A1", 43.8061]);
    expect(await customer(FAKE_DELIVERY_IDS.rowanToday)).toMatchObject({ name: FAKE_CUSTOMERS.rowan.name, phone: FAKE_CUSTOMERS.rowan.phone, address_line: "12 Example Street", note: "Side door, please", wiped_at: null });
    till.state.data.deliveries[0]!.state = "out";
    await ok("rpcRefreshDeliveries", "tok-manager");
    expect((await db.one<{ n: number }>("select count(*)::int as n from ops.deliveries")).n).toBe(4);
    expect((await delivery(FAKE_DELIVERY_IDS.rowanToday)).website_state).toBe("out");
  });

  it("the day's view: deliveries, runs and the people who can drive; an employee may not see it", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    const v = await ok("rpcGetDeliveries", "tok-manager", { day: DAY });
    // A delivery with a promised window first, by its window; then the rest by when they were placed.
    expect(v.deliveries.map((d: any) => d.orderNumber)).toEqual(["W-1041", "W-1039", "W-1042"]);
    expect(v.drivers.map((p: any) => p.staffId)).toEqual(["S_001", "S_002", "S_003", "S_004"]);
    expect((await call("rpcGetDeliveries", "tok-cleo", { day: DAY })).message).toMatch(/FORBIDDEN/);
    expect((await call("rpcRefreshDeliveries", "tok-cleo")).message).toMatch(/FORBIDDEN/);
  });

  it("an order the website sends without a readable date is left out and said; the rest are read; a quantity not given is blank, never 0", async () => {
    (till.state.data.deliveries[1] as any).placed_at = null;
    (till.state.data.deliveries[2] as any).business_day = "2026-11-31";
    delete (till.state.data.deliveries[0]!.items[1] as any).quantity;
    const r = await ok("rpcRefreshDeliveries", "tok-admin");
    expect([r.state, r.read]).toEqual(["ok", 2]);
    expect(r.message).toMatch(/^The website gave 4 deliveries for .*\. 2 could not be read \(a date or a field missing\) and were left out\.$/); // 4 given: 2 read, 2 left out
    const d = (await ok("rpcGetDeliveries", "tok-admin", { day: DAY })).deliveries.find((x: any) => x.orderNumber === "W-1041");
    expect(d.items).toEqual([{ name: "Mango Ice 10ml", quantity: 2, barcode: "0628504000017" }, { name: "Cool Mint 10ml", quantity: null, barcode: null }]);
  });

  it("the link off, or the website down: said, nothing written", async () => {
    till.down();
    expect(await ok("rpcRefreshDeliveries", "tok-admin")).toMatchObject({ state: "unreachable", read: 0 });
    await owner.query("update ops.config set value = 'false' where key = 'till_enabled'");
    expect((await ok("rpcRefreshDeliveries", "tok-admin")).state).toBe("off");
    expect((await db.one<{ n: number }>("select count(*)::int as n from ops.deliveries")).n).toBe(0);
  });
});

describe("3–4. an assistant proposes a run; the driver, a manager or an admin approves it", () => {
  beforeEach(async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
  });

  it("a proposal keeps the stops in order and says it came from an assistant; a newer one for the same driver and day replaces it", async () => {
    const first = await propose([FAKE_DELIVERY_IDS.rowanToday, FAKE_DELIVERY_IDS.ilseToday]);
    const second = await propose([FAKE_DELIVERY_IDS.ilseToday, FAKE_DELIVERY_IDS.rowanToday]);
    expect(second.replaced).toEqual([first.runId]);
    const runs = (await ok("rpcGetDeliveries", "tok-admin", { day: DAY })).runs;
    const live = runs.find((r: any) => r.id === second.runId);
    expect([live.status, live.driver.name, live.proposedBy.byAssistant, live.stops.map((s: any) => s.delivery.orderNumber)]).toEqual(["proposed", "Cleo Marsh", true, ["W-1042", "W-1041"]]);
    expect(runs.find((r: any) => r.id === first.runId).status).toBe("replaced");
  });

  it("refused: a delivery already delivered, one of another day, the same one twice, a driver who is not active", async () => {
    await expect(propose([FAKE_DELIVERY_IDS.theoDelivered])).rejects.toThrow(/not waiting to go out \(the website says delivered\)/);
    await expect(propose([FAKE_DELIVERY_IDS.rowanTomorrow])).rejects.toThrow(/is for 2026-11-28, not 2026-11-27/);
    await expect(propose([FAKE_DELIVERY_IDS.rowanToday, FAKE_DELIVERY_IDS.rowanToday])).rejects.toThrow(/in the run twice/);
    await owner.query("update ops.staff set active = false where staff_id = 'S_004'");
    await expect(propose([FAKE_DELIVERY_IDS.rowanToday], "S_004")).rejects.toThrow(/No active person/);
  });

  it("the driver approves their own run; someone else may not; a rejection needs a reason; a stop in an approved run cannot be planned again", async () => {
    const { runId } = await propose([FAKE_DELIVERY_IDS.rowanToday, FAKE_DELIVERY_IDS.ilseToday]);
    expect((await call("rpcDecideDeliveryRun", "tok-dara", { runId, approve: true })).message).toMatch(/FORBIDDEN/);
    expect((await call("rpcDecideDeliveryRun", "tok-cleo", { runId, approve: false })).message).toMatch(/3 to 300 characters/);
    const r = await ok("rpcDecideDeliveryRun", "tok-cleo", { runId, approve: true });
    expect([r.status, r.decided.by]).toEqual(["approved", "S_003"]);
    expect((await call("rpcDecideDeliveryRun", "tok-admin", { runId, approve: true })).message).toMatch(/already approved/);
    await expect(propose([FAKE_DELIVERY_IDS.rowanToday], "S_004")).rejects.toThrow(/already in an approved run/);
    const audit = await db.query<any>("select action, actor_id from ops.audit_log where target_type = 'delivery_runs' order by seq");
    expect(audit.map((a) => [a.action, a.actor_id])).toEqual([["delivery.run_proposed", "S_001"], ["delivery.run_approved", "S_003"]]);
  });

  it("a manager rejects with a reason", async () => {
    const { runId } = await propose([FAKE_DELIVERY_IDS.rowanToday]);
    expect((await ok("rpcDecideDeliveryRun", "tok-manager", { runId, approve: false, reason: "Cleo is off tonight" })).status).toBe("rejected");
  });

  it("approving is refused when a stop is no longer waiting (the website says it was cancelled)", async () => {
    const { runId } = await propose([FAKE_DELIVERY_IDS.rowanToday]);
    till.state.data.deliveries[0]!.state = "cancelled";
    await ok("rpcRefreshDeliveries", "tok-admin");
    expect((await call("rpcDecideDeliveryRun", "tok-cleo", { runId, approve: true })).message).toMatch(/W-1041 is no longer waiting \(the website says cancelled\)/);
  });
});

describe("the driver's run: ETA, ID check, delivered, could not deliver", () => {
  let runId: string;
  beforeEach(async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    runId = (await propose([FAKE_DELIVERY_IDS.rowanToday, FAKE_DELIVERY_IDS.ilseToday])).runId;
    await ok("rpcDecideDeliveryRun", "tok-cleo", { runId, approve: true });
  });

  it("the driver sees their run, its stops in order, with the items, the address, the phone and what to collect", async () => {
    const mine = await ok("rpcGetMyDeliveryRuns", "tok-cleo", { day: DAY });
    expect(mine.runs).toHaveLength(1);
    const first = mine.runs[0].stops[0].delivery;
    expect([first.orderNumber, first.customer.address, first.customer.phone, first.collect, first.idRequired, first.items[0]]).toEqual([
      "W-1041", "12 Example Street", FAKE_CUSTOMERS.rowan.phone, { amount: 44.07, method: "cash" }, true, { name: "Mango Ice 10ml", quantity: 2, barcode: "0628504000017" },
    ]);
    expect((await ok("rpcGetMyDeliveryRuns", "tok-dara", { day: DAY })).runs).toEqual([]);
  });

  it("an ETA with no message template: recorded, and the driver is told the customer was not messaged", async () => {
    const d = await ok("rpcSetDeliveryEta", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.rowanToday, eta: "2026-11-27T21:40:00Z" });
    expect(d.eta.at).toBe("2026-11-27T21:40:00.000Z");
    expect(d.eta.message).toMatch(/not messaged: no ETA message template is set/);
    expect(sent).toEqual([]);
  });

  it("an ETA with the template set: the customer gets it on WhatsApp, three parameters, at their own number", async () => {
    for (const [k, v] of [["notifier_enabled", "true"], ["whatsapp_api_url", META], ["whatsapp_target_number", "15550100"], ["whatsapp_template_delivery_eta", "delivery_eta_v1"]]) {
      await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
    }
    const d = await ok("rpcSetDeliveryEta", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.rowanToday, eta: "2026-11-27T21:40:00Z" });
    expect(d.eta.message).toBe("Customer messaged: arriving about 4:40 p.m."); // one full stop, not two
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body.to).toBe("14165550142"); // the customer's number, not the store's
    expect(sent[0]!.body.template).toEqual({ name: "delivery_eta_v1", language: { code: "en" }, components: [{ type: "body", parameters: [{ type: "text", text: "Rowan" }, { type: "text", text: "W-1041" }, { type: "text", text: "4:40 p.m." }] }] });
  });

  it("Delivered is refused until the ID is ticked; then recorded; someone else may not act on the stop", async () => {
    expect((await call("rpcMarkDelivered", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.rowanToday })).message).toMatch(/Check the customer's ID and tick it first/);
    expect((await call("rpcCheckDeliveryId", "tok-dara", { deliveryId: FAKE_DELIVERY_IDS.rowanToday })).message).toMatch(/FORBIDDEN/);
    await ok("rpcCheckDeliveryId", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.rowanToday });
    const d = await ok("rpcMarkDelivered", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.rowanToday });
    expect([d.outcome.kind, d.outcome.by, d.idChecked.by]).toEqual(["delivered", "S_003", "S_003"]);
    expect((await call("rpcMarkDelivered", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.rowanToday })).message).toMatch(/already recorded as delivered/);
  });

  it("an order the website has since cancelled: no ETA, no ID check, no Delivered; Could not deliver is still allowed", async () => {
    till.state.data.deliveries[0]!.state = "cancelled";
    await ok("rpcRefreshDeliveries", "tok-admin");
    for (const m of ["rpcSetDeliveryEta", "rpcCheckDeliveryId", "rpcMarkDelivered"]) {
      expect((await call(m, "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.rowanToday, eta: "2026-11-27T21:40:00Z" })).message, m).toMatch(/The website says order W-1041 was cancelled/);
    }
    expect(sent).toEqual([]);
    expect((await ok("rpcMarkDeliveryFailed", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.rowanToday, reason: "Cancelled by the customer" })).outcome.kind).toBe("failed");
  });

  it("Could not deliver needs a reason; a manager may record it on any stop", async () => {
    expect((await call("rpcMarkDeliveryFailed", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.ilseToday, reason: "no" })).message).toMatch(/3 to 300 characters/);
    const d = await ok("rpcMarkDeliveryFailed", "tok-manager", { deliveryId: FAKE_DELIVERY_IDS.ilseToday, reason: "Nobody home, buzzer broken" });
    expect([d.outcome.kind, d.outcome.reason]).toEqual(["failed", "Nobody home, buzzer broken"]);
  });
});

describe("the 7-day wipe", () => {
  it("details of a delivery done more than 7 days ago are blanked (order, postal code and outcome stay); a later refresh does not bring them back", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    const { runId } = await propose([FAKE_DELIVERY_IDS.ilseToday]);
    await ok("rpcDecideDeliveryRun", "tok-cleo", { runId, approve: true });
    await ok("rpcMarkDeliveryFailed", "tok-cleo", { deliveryId: FAKE_DELIVERY_IDS.ilseToday, reason: "Nobody home" });

    const six = new Date(NOW.getTime() + 6 * 86_400_000);
    expect(await wipeDeliveryDetails(() => connect(testDb.appUrl), six)).toBe(0);
    const eight = new Date(NOW.getTime() + 8 * 86_400_000);
    // ours recorded "failed" today; the website already said "delivered" for W-1039 today: both are done.
    expect(await wipeDeliveryDetails(() => connect(testDb.appUrl), eight)).toBe(3); // ours failed; the website's delivered W-1039; W-1041, still waiting, its day past
    expect(await customer(FAKE_DELIVERY_IDS.ilseToday)).toMatchObject({ name: null, phone: null, address_line: null, note: null });
    expect((await customer(FAKE_DELIVERY_IDS.ilseToday)).wiped_at).not.toBeNull();
    expect((await customer(FAKE_DELIVERY_IDS.rowanTomorrow)).name).toBe(FAKE_CUSTOMERS.rowan.name); // its day is not yet 7 days past: kept
    const d = await delivery(FAKE_DELIVERY_IDS.ilseToday);
    expect([d.order_number, d.postal_code, d.outcome]).toEqual(["W-1042", "M1E 0B2", "failed"]);
    await ok("rpcRefreshDeliveries", "tok-admin");
    expect((await customer(FAKE_DELIVERY_IDS.ilseToday)).name).toBeNull();
    expect((await ok("rpcGetDeliveries", "tok-admin", { day: DAY })).deliveries.find((x: any) => x.id === FAKE_DELIVERY_IDS.ilseToday).customer).toBeNull();
    expect((await db.one<any>("select action, \"after\" from ops.audit_log where action = 'delivery.details_wiped'")).after).toMatch(/"count":3/);
  });

  it("an order nobody closed here, last read as waiting, is wiped once its day is 7 days past", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    const eight = new Date(NOW.getTime() + 8 * 86_400_000);
    await wipeDeliveryDetails(() => connect(testDb.appUrl), eight);
    expect((await delivery(FAKE_DELIVERY_IDS.rowanToday)).website_state).toBe("waiting");
    expect((await customer(FAKE_DELIVERY_IDS.rowanToday)).name).toBeNull();
    expect((await customer(FAKE_DELIVERY_IDS.rowanTomorrow)).name).toBe(FAKE_CUSTOMERS.rowan.name); // its day is 7 days past only tomorrow
  });

  it("ops_app may not delete a delivery, a customer row or a run", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    for (const t of ["deliveries", "delivery_customers", "delivery_runs", "delivery_run_stops"]) await expect(db.query(`delete from ops.${t}`)).rejects.toThrow(/permission denied/);
  });
});
