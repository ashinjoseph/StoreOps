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
import { FAKE_ADDRESSES, FAKE_BASE_URL, FAKE_ORDERS, FAKE_PEOPLE, FAKE_STORE_ID, createFakeClock, createFakeTill, type FakeTill } from "../src/till/fake";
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
/** When set, the till does what a POST asks and its answer is lost on the way back. */
let loseAnswer = false;
const fetchBoth: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  outbound.push(url);
  if (notOffered && new URL(url).pathname.endsWith("/deliveries")) return new Response(JSON.stringify({ error: { code: "not_found", message: "no such endpoint" } }), { status: 404, headers: { "content-type": "application/json" } });
  const res = await till.fetch(input, init);
  if (loseAnswer && init?.method === "POST") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
  return res;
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
  for (const t of ["delivery_plan_stops", "delivery_plans", "delivery_customers", "deliveries", "audit_log", "sessions", "till_staff_links", "till_stores", "staff_access", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const [id, name, role] of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,18,true,$3,'cstore,vape')", [id, name, role]);
  for (const [k, v] of Object.entries(BASE_CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  await owner.query("insert into ops.till_stores (store_id, till_store_id, till_name, matched_by, matched_at) values ('store_main', $1, 'Fictional Vape', 'S_001', '2026-11-20T15:00:00Z')", [FAKE_STORE_ID]);
  for (const [name, staffId] of Object.entries(PEOPLE)) TOKENS[name] = (await createSession(db, staffId, Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
  till = createFakeTill({ key: ENV.TILL_API_KEY, clock: createFakeClock(NOW) });
  // Each person who marks is matched to their own till login: the till records the step as them.
  for (const [id, person] of [["S_001", FAKE_PEOPLE.priya], ["S_002", FAKE_PEOPLE.daniel], ["S_003", FAKE_PEOPLE.maya]] as const) {
    await owner.query("insert into ops.till_staff_links (staff_id, till_store_id, till_staff_id, till_name, till_role, matched_by, matched_at) values ($1, $2, $3, $4, 'cashier', 'S_001', $5)", [id, FAKE_STORE_ID, person.staff_id, person.name, NOW]);
  }
  outbound = [];
  notOffered = false;
  loseAnswer = false;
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
    expect(Object.keys(v).sort()).toEqual(["day", "deliveries", "plans"]);
    expect(v.deliveries.map((d: any) => d.orderCode)).toEqual([TO, RO, IO]); // by expected time, then by when placed
    const r = v.deliveries.find((d: any) => d.orderCode === RO);
    expect(r).toMatchObject({
      websiteState: "accepted", paid: false, itemCount: 3, collect: { amount: 44.07, method: "cash" }, arrivalAt: "2026-11-27T23:30:00.000Z",
      customer: { name: "Rowan Example", phone: "416-555-0141" }, address: { street: "12 Example Street", unit: null, city: "Toronto", note: "Side door, please" },
      eta: null, out: null, outcome: null, sentToTill: true,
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

describe("2. the marks and the arrival time go to the till, as the person who pressed them", () => {
  beforeEach(async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    outbound = [];
  });
  const posts = () => till.requests.filter((q) => q.method === "POST");

  it("contents and bill are read and shown as the till gave them, never worked out again", async () => {
    const r = (await ok("rpcGetDeliveries", "tok-manager", { day: DAY })).deliveries.find((d: any) => d.orderCode === RO);
    expect(r.contents).toEqual([
      { line: 1, name: "Fictional Juice 10ml", flavour: "Mango Ice", qty: 2, unitPrice: 9.99, lineTotal: 19.98 },
      { line: 2, name: "Fictional Pod", flavour: null, qty: 1, unitPrice: 19, lineTotal: 19 },
    ]);
    expect(r.bill).toEqual({ subtotal: 38.98, discount: 3.98, delivery_fee: 4, hst: 5.07, total: 44.07, payment: "cash_door", paid: false });
    expect(JSON.stringify(r)).not.toContain("sku");
  });

  it("an arrival time is a plan of one stop sent to the till, which emails the customer; a repeated tap sets nothing twice", async () => {
    const R = await idOf(RO);
    const at = new Date(NOW.getTime() + 20 * 60_000).toISOString();
    const r = await ok("rpcSetDeliveryEta", "tok-manager", { deliveryId: R, eta: at, tapKey: "tap-eta-0001" });
    expect(r.result).toEqual({ set: 1, unchanged: 0, skipped: [], plan_id: expect.any(String) });
    expect(r.delivery.arrivalAt).toBe(at); // read again from the till: its time is the truth
    expect(posts().map((q) => [new URL(q.url).pathname, (q.body as any).approved_by.staff_id, (q.body as any).made_by.kind])).toEqual([["/ops/v1/delivery-plans", FAKE_PEOPLE.daniel.staff_id, "person"]]);
    expect(till.emails).toEqual([{ order: RO, what: "eta" }]);
    await ok("rpcSetDeliveryEta", "tok-manager", { deliveryId: R, eta: at, tapKey: "tap-eta-0001" });
    expect(till.emails).toHaveLength(1);
    const plan = await db.one<any>("select made_by_kind, state, decided_by, why from ops.delivery_plans");
    expect(plan).toEqual({ made_by_kind: "person", state: "approved", decided_by: "S_002", why: null });
    expect(await db.query<any>("select order_number, postal_prefix from ops.delivery_plan_stops")).toEqual([{ order_number: RO, postal_prefix: "M1B" }]);
    expect((await call("rpcSetDeliveryEta", "tok-manager", { deliveryId: R, eta: new Date(NOW.getTime() - 60_000).toISOString(), tapKey: "tap-eta-0002" })).message).toMatch(/later than now/);
    expect((await call("rpcSetDeliveryEta", "tok-manager", { deliveryId: R, eta: new Date(NOW.getTime() + 86_400_000).toISOString(), tapKey: "tap-eta-0003" })).message).toMatch(/Only today's arrival times/);
  });

  it("out, then delivered in cash: one POST each, as the person; the till records it and emails; kept here with who and when", async () => {
    const R = await idOf(RO);
    expect((await ok("rpcMarkDeliveryOut", "tok-manager", { deliveryId: R })).websiteState).toBe("out");
    const done = await ok("rpcMarkDelivered", "tok-manager", { deliveryId: R, paidMethod: "cash" });
    expect([done.websiteState, done.outcome.kind, done.outcome.collected]).toEqual(["delivered", "delivered", { amount: 44.07, method: "cash" }]);
    expect(posts().map((q) => [new URL(q.url).pathname, (q.body as any).mark, (q.body as any).by.staff_id, (q.body as any).paid_method ?? null])).toEqual([
      [`/ops/v1/deliveries/${RO}/mark`, "out", FAKE_PEOPLE.daniel.staff_id, null],
      [`/ops/v1/deliveries/${RO}/mark`, "delivered", FAKE_PEOPLE.daniel.staff_id, "cash"],
    ]);
    expect(posts().every((q) => !("amount" in (q.body as object)))).toBe(true); // the till records the order's total
    expect(till.emails.map((e) => e.what)).toEqual(["out", "delivered"]);
    expect(await delivery(RO)).toMatchObject({ id_checked_by: "S_002" }); // Delivered means ID checked
    const rows = await db.query<any>("select action, actor_id from ops.audit_log where target_id = $1 order by seq", [R]);
    expect(rows.map((r: any) => [r.action, r.actor_id])).toEqual([["delivery.out", "S_002"], ["delivery.delivered", "S_002"]]);
    expect(outbound.every((u) => u.startsWith(FAKE_BASE_URL))).toBe(true);
    const all = JSON.stringify(await owner.query("select * from ops.audit_log"));
    for (const word of ["Rowan Example", "416-555-0141", "12 Example Street", "Side door", "Fictional Juice"]) expect(all).not.toContain(word);
  });

  it("delivered: cash or card at a door order (no amount), nothing for one paid; refusals are the till's or ours, in words", async () => {
    const R = await idOf(RO);
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: R })).message).toMatch(/Say how it was paid at the door: cash or card\./);
    expect(posts()).toHaveLength(0);
    expect((await ok("rpcMarkDelivered", "tok-admin", { deliveryId: R, paidMethod: "card" })).outcome.collected).toEqual({ amount: 44.07, method: "card" }); // from accepted: the till allows it
    onTill(IO).state = "accepted";
    onTill(IO).eta = "2026-11-27T23:45:00Z";
    await ok("rpcRefreshDeliveries", "tok-admin");
    const I = await idOf(IO);
    expect((await call("rpcMarkDelivered", "tok-admin", { deliveryId: I, paidMethod: "cash" })).message).toMatch(/is paid already: nothing is collected at the door/);
    expect((await ok("rpcMarkDelivered", "tok-admin", { deliveryId: I })).outcome.collected).toEqual({ amount: 0, method: "none" });
    expect((await call("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: I, reason: "nobody_home" })).message).toMatch(/already recorded as delivered/);
  });

  it("could not deliver takes one of the till's four reasons; an unpaid door order then leaves the list (a pickup)", async () => {
    const R = await idOf(RO);
    expect((await call("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "Nobody home" })).message).toMatch(/Choose why it could not be delivered/);
    expect((await call("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "other" })).message).toMatch(/Say in a few words/);
    const f = await ok("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: R, reason: "name_mismatch", note: "Different name on the ID" });
    expect([f.websiteState, f.outcome.kind, f.outcome.reason, f.outcome.note]).toEqual(["gone", "failed", "name_mismatch", "Different name on the ID"]);
    expect((posts()[0]!.body as any)).toMatchObject({ mark: "not_delivered", reason: "name_mismatch" });
    expect(JSON.stringify(posts()[0]!.body)).not.toContain("Different name"); // the note stays here
    expect((await db.one<any>("select \"after\" from ops.audit_log where action = 'delivery.failed'")).after).not.toMatch(/Different name/);
  });

  it("the till's refusal is shown in its words, and nothing is kept: an e-Transfer order not paid yet cannot go out", async () => {
    onTill(IO).state = "accepted";
    onTill(IO).eta = "2026-11-27T23:45:00Z";
    onTill(IO).bill = { ...onTill(IO).bill!, paid: false };
    await ok("rpcRefreshDeliveries", "tok-admin");
    const I = await idOf(IO);
    expect((await call("rpcMarkDeliveryOut", "tok-admin", { deliveryId: I })).message).toBe("This order is to be paid by e-Transfer and is not paid yet.");
    expect((await delivery(IO)).out_at).toBeNull();
    expect(await db.query("select 1 from ops.audit_log where action = 'delivery.out'")).toEqual([]);
  });

  it("a person not matched to a till login is told so; a till still on 1.2.0 says to mark it in the Office", async () => {
    await owner.query("delete from ops.till_staff_links where staff_id = 'S_002'");
    expect((await call("rpcMarkDeliveryOut", "tok-manager", { deliveryId: await idOf(RO) })).message).toMatch(/You are not matched to a till login/);
    till.state.data.version = "1.2.0";
    expect((await call("rpcMarkDeliveryOut", "tok-admin", { deliveryId: await idOf(RO) })).message).toBe("The till does not take this step from Operations yet: mark it in the Office.");
    expect(till.emails).toEqual([]);
  });

  it("a delivery waiting to be accepted, done in the Office, cancelled or gone: no mark at all, in words, and nothing sent", async () => {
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
        ["rpcSetDeliveryEta", { deliveryId: id, eta: new Date(NOW.getTime() + 600_000).toISOString(), tapKey: `tap-${order}` }],
        ["rpcMarkDeliveryOut", { deliveryId: id }],
        ["rpcMarkDelivered", { deliveryId: id, paidMethod: "cash" }],
        ["rpcMarkDeliveryFailed", { deliveryId: id, reason: "nobody_home" }],
      ] as const) {
        expect((await call(name, "tok-admin", input)).message, `${name} ${order}`).toMatch(words);
      }
    }
    expect(posts()).toEqual([]);
  });

  it("who marks: the Deliveries tick, not a role. An employee is refused; the same employee given the tick may mark", async () => {
    const R = await idOf(RO);
    expect((await call("rpcMarkDeliveryOut", "tok-cleo", { deliveryId: R })).message).toMatch(/FORBIDDEN/);
    await owner.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at, grant_reason) values ('S_003', 'deliveries', 'S_001', now(), 'Drives on weekends')");
    TOKENS["tok-cleo"] = (await createSession(db, "S_003", Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
    expect((await ok("rpcMarkDeliveryOut", "tok-cleo", { deliveryId: R })).out.by).toBe("S_003");
    expect((posts()[0]!.body as any).by.staff_id).toBe(FAKE_PEOPLE.maya.staff_id);
  });
});

describe("2b. a change at the door (contract 1.4.0): only down, previewed first, priced by the till", () => {
  const posts = () => till.requests.filter((q) => q.method === "POST");
  const change = (deliveryId: string, lines: unknown, preview?: boolean) => ({ deliveryId, lines, ...(preview === undefined ? {} : { preview }) });
  let R = "";
  beforeEach(async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    R = await idOf(RO);
    await ok("rpcMarkDeliveryOut", "tok-manager", { deliveryId: R });
    till.requests.length = 0;
    till.emails.length = 0;
  });

  it("a preview shows the till's new bill and changes nothing, here or at the till (the take-two discount falls away)", async () => {
    const p = await ok("rpcChangeDelivery", "tok-manager", change(R, [{ line: 1, qty: 1 }], true));
    expect(p).toMatchObject({ order: RO, preview: true, changed: true, collect: { amount: 37.28, method: "cash" }, bill: { subtotal: 28.99, discount: 0, delivery_fee: 4, hst: 4.29, total: 37.28 } });
    expect(p.contents.map((l: any) => [l.line, l.qty, l.lineTotal])).toEqual([[1, 1, 9.99], [2, 1, 19]]);
    expect(JSON.stringify(p)).not.toMatch(/Rowan|416-555|Example Street|sku/);
    expect(posts().map((q) => [new URL(q.url).pathname, q.body])).toEqual([[`/ops/v1/deliveries/${RO}/change`, { store_id: FAKE_STORE_ID, by: { staff_id: FAKE_PEOPLE.daniel.staff_id }, preview: true, lines: [{ line: 1, qty: 1 }] }]]);
    expect(onTill(RO).bill!.total).toBe(44.07);
    expect([Number((await delivery(RO)).collect_amount), (await customer(RO)).bill.total]).toEqual([44.07, 44.07]);
    expect(await db.query("select 1 from ops.audit_log where action = 'delivery.changed'")).toEqual([]);
  });

  it("the change is made at the till as the person, kept here, audited without what was bought; Delivered then records the new total; no email for the change", async () => {
    const c = await ok("rpcChangeDelivery", "tok-manager", change(R, [{ line: 1, qty: 1 }]));
    expect([c.preview, c.changed, c.collect, c.delivery.bill.total, c.delivery.itemCount]).toEqual([false, true, { amount: 37.28, method: "cash" }, 37.28, 2]);
    expect(till.emails).toEqual([]);
    // Again, a second change: line 1 removed; line 2 keeps its number.
    const c2 = await ok("rpcChangeDelivery", "tok-manager", change(R, [{ line: 1, qty: 0 }]));
    expect(c2.delivery.contents.map((l: any) => [l.line, l.qty])).toEqual([[2, 1]]);
    const rows = await db.query<any>("select actor_id, before, after from ops.audit_log where action = 'delivery.changed' order by seq");
    expect(rows.map((r: any) => [r.actor_id, JSON.parse(r.before), JSON.parse(r.after)])).toEqual([
      ["S_002", { total: 44.07 }, { order: RO, total: 37.28, lines: [{ line: 1, from: 2, to: 1 }] }],
      ["S_002", { total: 37.28 }, { order: RO, total: 25.99, lines: [{ line: 1, from: 1, to: 0 }] }],
    ]);
    expect(JSON.stringify(await owner.query("select * from ops.audit_log"))).not.toMatch(/Fictional Juice|Fictional Pod|Rowan Example|Example Street/);
    expect((await ok("rpcMarkDelivered", "tok-manager", { deliveryId: R, paidMethod: "cash" })).outcome.collected).toEqual({ amount: 25.99, method: "cash" });
  });

  it("the till's refusals in its own words; ours before anything is sent: paid by e-Transfer, not out yet, a wrong shape", async () => {
    const say = async (id: string, lines: unknown, preview = true) => (await call("rpcChangeDelivery", "tok-manager", change(id, lines, preview))).message;
    expect(await say(R, [{ line: 1, qty: 3 }])).toBe("Line 1: the order has 2. A quantity can only be lowered at the door; nothing can be added.");
    expect(await say(R, [{ line: 9, qty: 1 }])).toBe("Line 9 is not in this order. Read the delivery again.");
    expect(await say(R, [{ line: 1, qty: 0 }, { line: 2, qty: 0 }])).toBe("Removing everything is not a change: mark the delivery could not deliver.");
    const sent = posts().length;
    for (const bad of [[], "all", [{ line: 1 }], [{ line: 1, qty: -1 }], [{ line: 1, qty: 1.5 }], [{ line: 1, qty: 1 }, { line: 1, qty: 0 }]]) expect(await say(R, bad), JSON.stringify(bad)).toMatch(/Say which lines change/);
    expect(await say(await idOf(RT), [{ line: 1, qty: 0 }])).toMatch(/changed at the door only while it is out for delivery/);
    Object.assign(onTill(IO), { state: "out", eta: "2026-11-27T23:45:00Z" });
    await ok("rpcRefreshDeliveries", "tok-admin");
    expect(await say(await idOf(IO), [{ line: 1, qty: 1 }])).toBe(`Order ${IO} is paid already, so it cannot be changed at the door. Deliver it whole, or mark it could not deliver.`);
    expect(posts().length).toBe(sent);
    expect((await call("rpcChangeDelivery", "tok-dara", change(R, [{ line: 1, qty: 1 }], true))).message).toMatch(/FORBIDDEN/);
    till.state.data.version = "1.3.0";
    expect(await say(R, [{ line: 1, qty: 1 }])).toBe("The till does not take this step from Operations yet: mark it in the Office.");
  });

  it("the till's answer lost on the way back: the person is told it may have been made; the same tap again never changes it twice, and is then kept and audited", async () => {
    loseAnswer = true;
    const lost = await call("rpcChangeDelivery", "tok-manager", change(R, [{ line: 1, qty: 1 }]));
    expect(lost.message).toMatch(/may or may not have been made\. Tap Make the change again: it is never made twice/);
    expect((await call("rpcChangeDelivery", "tok-manager", change(R, [{ line: 2, qty: 0 }], true))).message).not.toMatch(/may or may not/); // a preview changes nothing
    expect([onTill(RO).bill!.total, Number((await delivery(RO)).collect_amount)]).toEqual([37.28, 44.07]);
    loseAnswer = false;
    const again = await ok("rpcChangeDelivery", "tok-manager", change(R, [{ line: 1, qty: 1 }]));
    expect([again.changed, again.collect.amount, onTill(RO).bill!.total]).toEqual([false, 37.28, 37.28]);
    expect(Number((await delivery(RO)).collect_amount)).toBe(37.28);
    expect(await db.query("select 1 from ops.audit_log where action = 'delivery.changed'")).toHaveLength(1);
  });

  it("an order changed in the Office since the last read: Delivered records what the till says was paid, not the old amount", async () => {
    const t = onTill(RO);
    t.contents = t.contents!.slice(1);
    t.bill = { ...t.bill!, subtotal: 19, discount: 0, hst: 2.99, total: 25.99 };
    t.to_collect = { amount: 25.99, method: "cash" };
    expect((await ok("rpcMarkDelivered", "tok-manager", { deliveryId: R, paidMethod: "cash" })).outcome.collected).toEqual({ amount: 25.99, method: "cash" });
  });
});

describe("3. the 7-day wipe of the customer's details", () => {
  it("the name, phone, address, note, contents and bill of a delivery ended more than 7 days ago are blanked (order, postal code and outcome stay); a later refresh does not bring them back", async () => {
    await ok("rpcRefreshDeliveries", "tok-admin");
    await ok("rpcSetDeliveryEta", "tok-admin", { deliveryId: await idOf(RO), eta: new Date(NOW.getTime() + 20 * 60_000).toISOString(), tapKey: "tap-wipe-0001" });
    await ok("rpcMarkDeliveryFailed", "tok-admin", { deliveryId: await idOf(RO), reason: "nobody_home" });
    const six = new Date(NOW.getTime() + 6 * 86_400_000);
    expect(await wipeDeliveryDetails(() => connect(testDb.appUrl), six)).toBe(0);
    const eight = new Date(NOW.getTime() + 8 * 86_400_000);
    expect(await wipeDeliveryDetails(() => connect(testDb.appUrl), eight)).toBe(3); // ours failed; the Office's delivered; the waiting one, its day past
    expect(await customer(RO)).toMatchObject({ name: null, phone: null, address_line: null, unit: null, city: null, note: null, contents: null, bill: null });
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
    for (const t of ["deliveries", "delivery_customers", "delivery_runs", "delivery_run_stops", "delivery_plans", "delivery_plan_stops"]) await expect(db.query(`delete from ops.${t}`)).rejects.toThrow(/permission denied/);
    await expect(db.query("insert into ops.delivery_runs (run_id, business_day, driver_staff_id, status, proposed_by, proposed_at) values ('dr' || repeat('a', 20), $1, 'S_003', 'proposed', 'S_001', now())", [DAY])).rejects.toThrow(/permission denied/);
  });
});
