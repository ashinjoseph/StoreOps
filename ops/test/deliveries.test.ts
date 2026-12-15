// Deliveries, read and marked (card P5-07; ADR-0056; the till side's answer and the owner's decisions, Dec 15): the
// module and its calls, through the real RPC router, against a real database (ops_app) and the fake till answering
// the frozen GET /deliveries 1.2.0. Invented customers only.
//
// What must hold: the till's deliveries are copied in, matched on the order code (the customer's name and phone,
// the address, note, what to collect, units, the expected time); an order the till no longer lists is "gone", not
// an error; whoever holds the Deliveries tick marks the arrival time, out, delivered or could not deliver under the
// till's own rules; the customer's details never reach an audit row or anyone but the till; they are wiped 7 days
// after the delivery ended.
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
import { FAKE_ADDRESSES, FAKE_BASE_URL, FAKE_ORDERS, FAKE_STORE_ID, createFakeTill, type FakeTill } from "../src/till/fake";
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
/** Our id for an order code (the till's id), once read. */
const idOf = async (order: string) => (await db.one<{ id: string }>("select delivery_id::text as id from ops.deliveries where order_number = $1", [order])).id;
const customer = async (order: string) => db.one<any>("select * from ops.delivery_customers where delivery_id = $1", [await idOf(order)]);
const delivery = (order: string) => db.one<any>("select * from ops.deliveries where order_number = $1", [order]);
/** The fake till's row for an order, to change what it answers. */
const onTill = (order: string) => till.state.data.deliveries.find((d) => d.order === order)!;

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

const RO = FAKE_ORDERS.rowanToday; // accepted: collect $44.07 in cash, 3 units, expected 6:30 p.m.
const IO = FAKE_ORDERS.ilseToday; // waiting to be accepted: paid online, 3 units, no expected time
const TO = FAKE_ORDERS.theoDelivered; // delivered in the Office
const RT = FAKE_ORDERS.rowanTomorrow; // accepted, tomorrow: collect $22.03 by card

describe("1. the till's deliveries are copied in, matched on the order code, with the customer's name and phone", () => {
  it("a refresh reads yesterday to a week ahead and writes each delivery and its customer; a second one updates, never duplicates", async () => {
    const r = await ok("rpcRefreshDeliveries", "tok-manager");
    expect(r).toMatchObject({ state: "ok", read: 4, from: "2026-11-26", to: "2026-12-04", message: "The till gave 4 deliveries for 2026-11-26 to 2026-12-04." });
    const d = await delivery(RO);
    expect([d.order_number, d.website_state, Number(d.collect_amount), d.collect_method, d.paid, d.item_count, d.postal_code, new Date(d.arrival_at).toISOString()]).toEqual([
      RO, "accepted", 44.07, "cash", false, 3, "M1B 0A1", "2026-11-27T23:30:00.000Z",
    ]);
    expect(await customer(RO)).toMatchObject({ name: "Rowan Example", phone: "416-555-0141", address_line: FAKE_ADDRESSES.rowan.street, unit: null, city: "Toronto", note: "Side door, please", wiped_at: null });
    expect([(await delivery(IO)).collect_method, Number((await delivery(IO)).collect_amount)]).toEqual(["none", 0]); // to_collect null: nothing to collect
    onTill(RO).state = "out";
    onTill(RO).customer_phone = "416-555-0199";
    await ok("rpcRefreshDeliveries", "tok-manager");
    expect((await db.one<{ n: number }>("select count(*)::int as n from ops.deliveries")).n).toBe(4);
    expect((await delivery(RO)).website_state).toBe("out");
    expect((await customer(RO)).phone).toBe("416-555-0199");
    // Nothing but the till was asked.
    expect(outbound.every((u) => u.startsWith(FAKE_BASE_URL))).toBe(true);
  });

  it("the day's view, by expected time: the customer's name and phone, the address, what to collect, units; no location or run; an employee may not see it", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    const v = await ok("rpcGetDeliveries", "tok-manager", { day: DAY });
    expect(Object.keys(v).sort()).toEqual(["day", "deliveries"]);
    expect(v.deliveries.map((d: any) => d.orderCode)).toEqual([TO, RO, IO]); // by expected time, then by when placed
    const r = v.deliveries.find((d: any) => d.orderCode === RO);
    expect(r).toMatchObject({
      websiteState: "accepted", paid: false, itemCount: 3, collect: { amount: 44.07, method: "cash" }, arrivalAt: "2026-11-27T23:30:00.000Z",
      customer: { name: "Rowan Example", phone: "416-555-0141" }, address: { street: "12 Example Street", unit: null, city: "Toronto", note: "Side door, please" },
      eta: null, out: null, outcome: null, sentToTill: false,
    });
    expect(JSON.stringify(v)).not.toMatch(/"(email|location|lat|lng|runId|idRequired)"/);
    expect((await call("rpcGetDeliveries", "tok-cleo", { day: DAY })).message).toMatch(/FORBIDDEN/);
    expect((await call("rpcRefreshDeliveries", "tok-cleo")).message).toMatch(/FORBIDDEN/);
  });

  it("an order the till sends unreadable is left out and said (and nothing is called gone that read); a unit count not given is blank, never 0", async () => {
    (onTill(IO) as any).placed_at = null;
    (onTill(TO) as any).business_day = "2026-11-31";
    (onTill(RT) as any).order = "W-1043";
    (onTill(RO) as any).items = null;
    const r = await ok("rpcRefreshDeliveries", "tok-admin");
    expect([r.state, r.read]).toEqual(["ok", 1]);
    expect(r.message).toMatch(/^The till gave 4 deliveries for .*\. 3 could not be read \(a date or a field missing\) and were left out\.$/);
    expect((await delivery(RO)).item_count).toBeNull();
  });

  it("an order the till no longer lists for its day (changed to a pickup) is gone, not an error; it comes back if listed again", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    const ilse = till.state.data.deliveries.splice(till.state.data.deliveries.indexOf(onTill(IO)), 1)[0]!;
    const r = await ok("rpcRefreshDeliveries", "tok-admin");
    expect(r).toMatchObject({ state: "ok", read: 3, message: "The till gave 3 deliveries for 2026-11-26 to 2026-12-04. 1 no longer is a delivery (changed to a pickup)." });
    expect((await delivery(IO)).website_state).toBe("gone");
    expect((await ok("rpcGetDeliveries", "tok-admin", { day: DAY })).deliveries.find((d: any) => d.orderCode === IO).websiteState).toBe("gone");
    till.state.data.deliveries.push(ilse);
    await ok("rpcRefreshDeliveries", "tok-admin");
    expect((await delivery(IO)).website_state).toBe("waiting");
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

describe("2. the marks, under the till's own rules", () => {
  beforeEach(async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    outbound = [];
  });

  it("arrival time, then out, then delivered in cash: each kept with who and when, an audit row each naming the order only; nothing leaves the app", async () => {
    const R = await idOf(RO);
    const at = new Date(NOW.getTime() + 20 * 60_000).toISOString();
    expect((await ok("rpcSetDeliveryEta", "tok-manager", { deliveryId: R, eta: at })).eta).toEqual({ at, by: "S_002" });
    expect((await ok("rpcMarkDeliveryOut", "tok-manager", { deliveryId: R })).out).toEqual({ at: NOW.toISOString(), by: "S_002" });
    const done = await ok("rpcMarkDelivered", "tok-manager", { deliveryId: R, collectedAmount: 44.07, collectedMethod: "cash" });
    expect(done.outcome).toEqual({ kind: "delivered", at: NOW.toISOString(), by: "S_002", reason: null, note: null, collected: { amount: 44.07, method: "cash" } });
    expect(done.sentToTill).toBe(false);
    // Delivered means "delivered, ID checked" (the till's meaning; the owner, Dec 15): recorded with who and when.
    expect(await delivery(RO)).toMatchObject({ id_checked_by: "S_002" });
    expect(new Date((await delivery(RO)).id_checked_at).toISOString()).toBe(NOW.toISOString());
    const rows = await db.query<any>("select action, actor_id from ops.audit_log where target_id = $1 order by seq", [R]);
    expect(rows.map((r: any) => [r.action, r.actor_id])).toEqual([["delivery.eta", "S_002"], ["delivery.out", "S_002"], ["delivery.delivered", "S_002"]]);
    expect(outbound).toEqual([]);
    // The customer's details are in no audit row (the contract's ground rule).
    const all = JSON.stringify(await owner.query("select * from ops.audit_log"));
    for (const word of ["Rowan Example", "416-555-0141", "12 Example Street", "Side door"]) expect(all).not.toContain(word);
  });

  it("delivered: from accepted or out; cash or card for an order paid at the door, at the order's total and no other amount; nothing for one paid", async () => {
    const R = await idOf(RO);
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: R, collectedMethod: "none" })).message).toMatch(/Say how it was paid at the door: cash or card\./);
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: R, collectedMethod: "cash", collectedAmount: 40 })).message).toMatch(/the order's total, 44\.07\. A different amount is not recorded/);
    expect((await ok("rpcMarkDelivered", "tok-admin", { deliveryId: R, collectedMethod: "card" })).outcome.collected).toEqual({ amount: 44.07, method: "card" }); // no "out" first: the till allows it from accepted
    onTill(IO).state = "accepted";
    onTill(IO).eta = "2026-11-27T23:45:00Z";
    await ok("rpcRefreshDeliveries", "tok-admin");
    const I = await idOf(IO);
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: I, collectedMethod: "cash", collectedAmount: 10 })).message).toMatch(/is paid already: nothing is collected at the door/);
    expect((await ok("rpcMarkDelivered", "tok-admin", { deliveryId: I, collectedMethod: "none" })).outcome.collected).toEqual({ amount: 0, method: "none" });
    expect((await call("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: I, reason: "nobody_home" })).message).toMatch(/already recorded as delivered/);
  });

  it("could not deliver takes one of the till's four reasons (other needs a note); out twice is refused; the arrival time is from now to 7 days ahead", async () => {
    const R = await idOf(RO);
    expect((await call("rpcSetDeliveryEta", "tok-admin", { deliveryId: R, eta: new Date(NOW.getTime() - 3_600_000).toISOString() })).message).toMatch(/from now to 7 days ahead/);
    expect((await call("rpcSetDeliveryEta", "tok-admin", { deliveryId: R, eta: new Date(NOW.getTime() + 8 * 86_400_000).toISOString() })).message).toMatch(/from now to 7 days ahead/);
    await ok("rpcSetDeliveryEta", "tok-admin", { deliveryId: R, eta: new Date(NOW.getTime() + 6 * 86_400_000).toISOString() });
    await ok("rpcMarkDeliveryOut", "tok-admin", { deliveryId: R });
    expect((await call("rpcMarkDeliveryOut", "tok-admin", { deliveryId: R })).message).toMatch(/already out for delivery/);
    expect((await call("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "Nobody home" })).message).toMatch(/Choose why it could not be delivered/);
    expect((await call("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "other" })).message).toMatch(/Say in a few words/);
    expect((await ok("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "name_mismatch", note: "Different name on the ID" })).outcome).toMatchObject({ kind: "failed", reason: "name_mismatch", note: "Different name on the ID", collected: null });
    // The note is the staff's words, kept on the delivery; the audit row names the reason only.
    expect((await db.one<any>("select \"after\" from ops.audit_log where action = 'delivery.failed'")).after).not.toMatch(/Different name/);
  });

  it("a delivery waiting to be accepted, done in the Office, cancelled or gone: no mark at all, in words", async () => {
    onTill(RO).state = "cancelled";
    await ok("rpcRefreshDeliveries", "tok-admin");
    const cases: Array<[string, RegExp]> = [
      [IO, /is waiting to be accepted in the Office/],
      [TO, /is already recorded in the Office as delivered/],
      [RO, /was cancelled/],
    ];
    for (const [order, words] of cases) {
      const id = await idOf(order);
      for (const [name, input] of [
        ["rpcSetDeliveryEta", { deliveryId: id, eta: new Date(NOW.getTime() + 600_000).toISOString() }],
        ["rpcMarkDeliveryOut", { deliveryId: id }],
        ["rpcMarkDelivered", { deliveryId: id, collectedMethod: "none" }],
        ["rpcMarkDeliveryFailed", { deliveryId: id, reason: "nobody_home" }],
      ] as const) {
        expect((await call(name, "tok-admin", input)).message, `${name} ${order}`).toMatch(words);
      }
    }
    till.state.data.deliveries.splice(till.state.data.deliveries.indexOf(onTill(RT)), 1);
    await ok("rpcRefreshDeliveries", "tok-admin");
    expect((await call("rpcMarkDeliveryOut", "tok-admin", { deliveryId: await idOf(RT) })).message).toMatch(/is no longer a delivery \(changed to a pickup\)/);
  });

  it("who marks: the Deliveries tick, not a role. An employee is refused; the same employee given the tick may mark", async () => {
    const R = await idOf(RO);
    expect((await call("rpcMarkDeliveryOut", "tok-cleo", { deliveryId: R })).message).toMatch(/FORBIDDEN/);
    await owner.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at, grant_reason) values ('S_003', 'deliveries', 'S_001', now(), 'Drives on weekends')");
    TOKENS["tok-cleo"] = (await createSession(db, "S_003", Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
    expect((await ok("rpcMarkDeliveryOut", "tok-cleo", { deliveryId: R })).out.by).toBe("S_003");
  });
});

describe("3. the 7-day wipe of the customer's details", () => {
  it("the name, phone, address and note of a delivery ended more than 7 days ago are blanked (order, postal code and outcome stay); a later refresh does not bring them back", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    await ok("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: await idOf(RO), reason: "nobody_home" });
    const six = new Date(NOW.getTime() + 6 * 86_400_000);
    expect(await wipeDeliveryDetails(() => connect(testDb.appUrl), six)).toBe(0);
    const eight = new Date(NOW.getTime() + 8 * 86_400_000);
    expect(await wipeDeliveryDetails(() => connect(testDb.appUrl), eight)).toBe(3); // ours failed; the Office's delivered; the waiting one, its day past
    expect(await customer(RO)).toMatchObject({ name: null, phone: null, address_line: null, unit: null, city: null, note: null });
    expect((await customer(RO)).wiped_at).not.toBeNull();
    expect((await customer(RT)).name).toBe("Rowan Example"); // its day is not yet 7 days past: kept
    const d = await delivery(RO);
    expect([d.order_number, d.postal_code, d.outcome]).toEqual([RO, "M1B 0A1", "failed"]);
    await ok("rpcRefreshDeliveries", "tok-admin");
    expect((await customer(RO)).name).toBeNull();
    const v = (await ok("rpcGetDeliveries", "tok-admin", { day: DAY })).deliveries.find((x: any) => x.orderCode === RO);
    expect([v.customer, v.address]).toEqual([null, null]);
    expect((await db.one<any>("select \"after\" from ops.audit_log where action = 'delivery.details_wiped'")).after).toMatch(/"count":3/);
  });

  it("ops_app may not delete a delivery or a customer row, and may no longer write a run", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    for (const t of ["deliveries", "delivery_customers", "delivery_runs", "delivery_run_stops"]) await expect(db.query(`delete from ops.${t}`)).rejects.toThrow(/permission denied/);
    await expect(db.query("insert into ops.delivery_runs (run_id, business_day, driver_staff_id, status, proposed_by, proposed_at) values ('dr' || repeat('a', 20), $1, 'S_003', 'proposed', 'S_001', now())", [DAY])).rejects.toThrow(/permission denied/);
  });
});
