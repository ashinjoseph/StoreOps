// Deliveries, read and marked (card P5-07; ADR-0056, the till side's answer and the owner's decision, Dec 15): the
// module and its calls, through the real RPC router, against a real database (ops_app) and the fake till answering
// Operations' reading of GET /deliveries 1.2.0. Invented addresses only; the answer has no name, phone or location.
//
// What must hold: the till's deliveries are copied in (address, note, what to collect, items, the expected time);
// whoever holds the Deliveries tick marks the arrival time, out for delivery, delivered with what was collected
// (after out, as on the till), or could not deliver; nothing is sent to the till or anyone else; the address is
// wiped 7 days after the delivery is done.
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
import { FAKE_ADDRESSES, FAKE_BASE_URL, FAKE_DELIVERY_IDS, FAKE_STORE_ID, createFakeTill, type FakeTill } from "../src/till/fake";
import { createTestDb, type TestDb } from "./helpers/db";
import { noGlobalFetch } from "./helpers/no-network";

noGlobalFetch();

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

const ENV = { TILL_API_KEY: "dl-key-NOT-REAL-91c2" };
const NOW = new Date("2026-11-27T21:00:00Z"); // Friday 16:00 Toronto; the fake website's "today" is 2026-11-27
const DAY = "2026-11-27";
const STAFF: Array<[string, string, string]> = [
  ["S_001", "Ada Quill", "admin"],
  ["S_002", "Bram Hale", "manager"],
  ["S_003", "Cleo Marsh", "employee"], // a driver given the Deliveries tick in one case
  ["S_004", "Dara Vance", "employee"],
];
const PEOPLE: Record<string, string> = { "tok-admin": "S_001", "tok-manager": "S_002", "tok-cleo": "S_003", "tok-dara": "S_004" };
const TOKENS: Record<string, string> = {};
const BASE_CONFIG: Record<string, string> = { till_enabled: "true", till_api_url: FAKE_BASE_URL };

let till: FakeTill;
/** Every request that left the app: only the till's address may appear. */
let outbound: string[] = [];
/** When set, the till answers 404 for /deliveries: it does not offer the call yet. */
let notOffered = false;
const fetchBoth: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  outbound.push(url);
  if (notOffered && new URL(url).pathname.endsWith("/deliveries")) return new Response(JSON.stringify({ error: { code: "not_found", message: "no such endpoint" } }), { status: 404, headers: { "content-type": "application/json" } });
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
  for (const t of ["delivery_customers", "deliveries", "audit_log", "sessions", "till_staff_links", "till_stores", "staff_access", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const [id, name, role] of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,18,true,$3,'cstore,vape')", [id, name, role]);
  for (const [k, v] of Object.entries(BASE_CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  await owner.query("insert into ops.till_stores (store_id, till_store_id, till_name, matched_by, matched_at) values ('store_main', $1, 'Fictional Vape', 'S_001', '2026-11-20T15:00:00Z')", [FAKE_STORE_ID]);
  for (const [name, staffId] of Object.entries(PEOPLE)) TOKENS[name] = (await createSession(db, staffId, Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
  till = createFakeTill({ key: ENV.TILL_API_KEY });
  outbound = [];
  notOffered = false;
});

const R = FAKE_DELIVERY_IDS.rowanToday; // W-1041: collect $44.07 in cash, 3 items, expected 6:30 p.m.
const I = FAKE_DELIVERY_IDS.ilseToday; // W-1042: paid online, 3 items, no expected time

describe("1. the till's deliveries are copied in: address, note, what to collect, items, the expected time", () => {
  it("a refresh reads yesterday to a week ahead and writes each delivery and its address; a second one updates, never duplicates", async () => {
    const r = await ok("rpcRefreshDeliveries", "tok-manager");
    expect(r).toMatchObject({ state: "ok", read: 4, from: "2026-11-26", to: "2026-12-04", message: "The till gave 4 deliveries for 2026-11-26 to 2026-12-04." });
    const d = await delivery(R);
    expect([d.order_number, d.website_state, Number(d.collect_amount), d.collect_method, d.paid, d.item_count, d.postal_code, new Date(d.arrival_at).toISOString()]).toEqual([
      "W-1041", "waiting", 44.07, "cash", false, 3, "M1B 0A1", "2026-11-27T23:30:00.000Z",
    ]);
    expect(await customer(R)).toMatchObject({ name: null, phone: null, address_line: FAKE_ADDRESSES.rowan.street, unit: null, city: "Toronto", note: "Side door, please", wiped_at: null });
    till.state.data.deliveries[0]!.state = "out";
    await ok("rpcRefreshDeliveries", "tok-manager");
    expect((await db.one<{ n: number }>("select count(*)::int as n from ops.deliveries")).n).toBe(4);
    expect((await delivery(R)).website_state).toBe("out");
    // Nothing but the till was asked.
    expect(outbound.every((u) => u.startsWith(FAKE_BASE_URL))).toBe(true);
  });

  it("the day's view, by expected time: what to collect, items, the address; no name, phone, location or run; an employee may not see it", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    const v = await ok("rpcGetDeliveries", "tok-manager", { day: DAY });
    expect(Object.keys(v).sort()).toEqual(["day", "deliveries"]);
    expect(v.deliveries.map((d: any) => d.orderCode)).toEqual(["W-1039", "W-1041", "W-1042"]); // by expected time, then by when placed
    const w = v.deliveries.find((d: any) => d.id === I);
    expect(w).toMatchObject({ orderCode: "W-1042", paid: true, itemCount: 3, collect: { amount: 0, method: "none" }, address: { street: "480 Placeholder Avenue", unit: "1203", city: "Toronto", note: null }, eta: null, out: null, outcome: null, sentToTill: false });
    expect(JSON.stringify(v)).not.toMatch(/"(name|phone|location|lat|lng|runId|idRequired)"/);
    expect((await call("rpcGetDeliveries", "tok-cleo", { day: DAY })).message).toMatch(/FORBIDDEN/);
    expect((await call("rpcRefreshDeliveries", "tok-cleo")).message).toMatch(/FORBIDDEN/);
  });

  it("an order the till sends without a readable date is left out and said; an item count not given is blank, never 0", async () => {
    (till.state.data.deliveries[1] as any).placed_at = null;
    (till.state.data.deliveries[2] as any).business_day = "2026-11-31";
    (till.state.data.deliveries[0] as any).item_count = null;
    const r = await ok("rpcRefreshDeliveries", "tok-admin");
    expect([r.state, r.read]).toEqual(["ok", 2]);
    expect(r.message).toMatch(/^The till gave 4 deliveries for .*\. 2 could not be read \(a date or a field missing\) and were left out\.$/);
    expect((await delivery(R)).item_count).toBeNull();
  });

  it("the till not offering the call yet, the link off, or the till down: said, nothing written", async () => {
    notOffered = true;
    expect(await ok("rpcRefreshDeliveries", "tok-admin")).toMatchObject({ state: "refused", read: 0, message: "The till does not offer its deliveries yet. Deliveries start once it does." });
    notOffered = false;
    till.down();
    expect(await ok("rpcRefreshDeliveries", "tok-admin")).toMatchObject({ state: "unreachable", read: 0 });
    await owner.query("update ops.config set value = 'false' where key = 'till_enabled'");
    expect((await ok("rpcRefreshDeliveries", "tok-admin")).state).toBe("off");
    expect((await db.one<{ n: number }>("select count(*)::int as n from ops.deliveries")).n).toBe(0);
  });
});

describe("2. the marks: arrival time, out for delivery, delivered with what was collected, could not deliver", () => {
  beforeEach(async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    outbound = [];
  });

  it("arrival time, then out, then delivered in cash: each kept with who and when, an audit row each; nothing leaves the app", async () => {
    const at = new Date(NOW.getTime() + 20 * 60_000).toISOString();
    expect((await ok("rpcSetDeliveryEta", "tok-manager", { deliveryId: R, eta: at })).eta).toEqual({ at, by: "S_002" });
    expect((await ok("rpcMarkDeliveryOut", "tok-manager", { deliveryId: R })).out).toEqual({ at: NOW.toISOString(), by: "S_002" });
    const done = await ok("rpcMarkDelivered", "tok-manager", { deliveryId: R, collectedAmount: 44.07, collectedMethod: "cash" });
    expect(done.outcome).toEqual({ kind: "delivered", at: NOW.toISOString(), by: "S_002", reason: null, collected: { amount: 44.07, method: "cash" } });
    expect(done.sentToTill).toBe(false);
    const rows = await db.query<any>("select action, actor_id from ops.audit_log where target_id = $1 order by seq", [R]);
    expect(rows.map((r: any) => [r.action, r.actor_id])).toEqual([["delivery.eta", "S_002"], ["delivery.out", "S_002"], ["delivery.delivered", "S_002"]]);
    expect(outbound).toEqual([]);
  });

  it("delivered: out comes first; how it was paid is said; an amount is needed for cash or card; paid online is nothing collected", async () => {
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: I, collectedMethod: "none" })).message).toMatch(/Mark order W-1042 out for delivery first\./);
    await ok("rpcMarkDeliveryOut", "tok-admin", { deliveryId: I });
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: I })).message).toMatch(/Say how it was paid at the door: cash, card, or nothing collected\./);
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: I, collectedMethod: "card" })).message).toMatch(/Enter the amount collected at the door\./);
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: I, collectedMethod: "card", collectedAmount: 0 })).message).toMatch(/or choose nothing collected/);
    const d = await ok("rpcMarkDelivered", "tok-admin", { deliveryId: I, collectedMethod: "none", collectedAmount: 99 });
    expect(d.outcome.collected).toEqual({ amount: 0, method: "none" });
    expect((await call("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: I, reason: "Changed my mind" })).message).toMatch(/already recorded as delivered/);
  });

  it("could not deliver needs a reason; out twice is refused; the arrival time must be from now to 12 hours ahead", async () => {
    expect((await call("rpcSetDeliveryEta", "tok-admin", { deliveryId: R, eta: new Date(NOW.getTime() - 3_600_000).toISOString() })).message).toMatch(/from now to 12 hours ahead/);
    await ok("rpcMarkDeliveryOut", "tok-admin", { deliveryId: R });
    expect((await call("rpcMarkDeliveryOut", "tok-admin", { deliveryId: R })).message).toMatch(/already out for delivery/);
    expect((await call("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "no" })).message).toMatch(/3 to 300 characters/);
    expect((await ok("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "Nobody home" })).outcome).toMatchObject({ kind: "failed", reason: "Nobody home", collected: null });
  });

  it("an order the till has since cancelled: no arrival time, no out, no delivered; could not deliver is still allowed", async () => {
    till.state.data.deliveries[0]!.state = "cancelled";
    await ok("rpcRefreshDeliveries", "tok-admin");
    for (const [name, input] of [["rpcSetDeliveryEta", { deliveryId: R, eta: new Date(NOW.getTime() + 600_000).toISOString() }], ["rpcMarkDeliveryOut", { deliveryId: R }]] as const) {
      expect((await call(name, "tok-admin", input)).message, name).toMatch(/The till says order W-1041 was cancelled/);
    }
    expect((await ok("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "Cancelled by the customer" })).outcome.kind).toBe("failed");
  });

  it("who marks: the Deliveries tick, not a role. An employee is refused; the same employee given the tick may mark", async () => {
    expect((await call("rpcMarkDeliveryOut", "tok-cleo", { deliveryId: R })).message).toMatch(/FORBIDDEN/);
    await owner.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at, grant_reason) values ('S_003', 'deliveries', 'S_001', now(), 'Drives on weekends')");
    TOKENS["tok-cleo"] = (await createSession(db, "S_003", Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
    expect((await ok("rpcMarkDeliveryOut", "tok-cleo", { deliveryId: R })).out.by).toBe("S_003");
  });
});

describe("3. the 7-day wipe of the address", () => {
  it("the address of a delivery done more than 7 days ago is blanked (order, postal code and outcome stay); a later refresh does not bring it back", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    await ok("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: I, reason: "Nobody home" });
    const six = new Date(NOW.getTime() + 6 * 86_400_000);
    expect(await wipeDeliveryDetails(() => connect(testDb.appUrl), six)).toBe(0);
    const eight = new Date(NOW.getTime() + 8 * 86_400_000);
    expect(await wipeDeliveryDetails(() => connect(testDb.appUrl), eight)).toBe(3); // ours failed; the till's delivered W-1039; W-1041, still waiting, its day past
    expect(await customer(I)).toMatchObject({ address_line: null, unit: null, city: null, note: null });
    expect((await customer(I)).wiped_at).not.toBeNull();
    expect((await customer(FAKE_DELIVERY_IDS.rowanTomorrow)).address_line).toBe(FAKE_ADDRESSES.rowan.street); // its day is not yet 7 days past: kept
    const d = await delivery(I);
    expect([d.order_number, d.postal_code, d.outcome]).toEqual(["W-1042", "M1E 0B2", "failed"]);
    await ok("rpcRefreshDeliveries", "tok-admin");
    expect((await customer(I)).address_line).toBeNull();
    expect((await ok("rpcGetDeliveries", "tok-admin", { day: DAY })).deliveries.find((x: any) => x.id === I).address).toBeNull();
    expect((await db.one<any>("select \"after\" from ops.audit_log where action = 'delivery.details_wiped'")).after).toMatch(/"count":3/);
  });

  it("ops_app may not delete a delivery or an address row, and may no longer write a run", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    for (const t of ["deliveries", "delivery_customers", "delivery_runs", "delivery_run_stops"]) await expect(db.query(`delete from ops.${t}`)).rejects.toThrow(/permission denied/);
    await expect(db.query("insert into ops.delivery_runs (run_id, business_day, driver_staff_id, status, proposed_by, proposed_at) values ('dr' || repeat('a', 20), $1, 'S_003', 'proposed', 'S_001', now())", [DAY])).rejects.toThrow(/permission denied/);
  });
});
