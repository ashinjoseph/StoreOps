// AI route planning in Operations (contract 1.3.0; the till side's note of Dec 29, its section 7 checks; ADR-0057):
// the two tools through the REAL assistant door with a key made for delivery planning only, the driver's decision
// through the real RPC router, a real database (ops_app) and the fake till. Invented customers only.
//
// What must hold (the note's checks, numbered as there):
//   1. With ai_planning false, both tools refuse, and no address is in the refusal.
//   2. A deliveries_to_plan answer holds no name, no ten-digit phone number, no @, and no price, even for a
//      delivery whose note holds a phone number and an email.
//   3. A waiting delivery is counted, never a stop; a delivered, failed or cancelled one is neither.
//   4. A plan naming an order that is not a stop, an order twice, or a time that has passed is refused in words.
//   5. A second plan from the same key closes the first.
//   6. Proposing sends nothing to the till; approving sends exactly one POST /delivery-plans, and the key is kept.
//   7. After approval the screen shows the till's times, read again.
//   8. The stored plan, the tool log and the audit record of a planned day hold no street and no note.
//   9. A deliveries_to_plan answer holds no unit_price, line_total, sku or bill.
// And: a planning key sees exactly the two tools; other keys never see them.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect } from "../src/db/client";
import { Config } from "../src/lib/config";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { FAKE_BASE_URL, FAKE_ORDERS, FAKE_PEOPLE, FAKE_STORE_ID, createFakeClock, createFakeTill, type FakeTill } from "../src/till/fake";
import { jsonOf, makeKey, makeWorld, sdkClient, setConfig, setDoor, textOf, type McpWorld } from "./helpers/mcp";

let w: McpWorld;
let till: FakeTill;
const NOW = new Date("2026-11-27T21:00:00Z"); // 16:00 Toronto; the fake till's "today" is 2026-11-27
const ENV = { TILL_API_KEY: "plan-key-NOT-REAL-77a1" };
const RO = FAKE_ORDERS.rowanToday; // accepted, door cash
const IO = FAKE_ORDERS.ilseToday; // waiting
const TO = FAKE_ORDERS.theoDelivered; // delivered
const MANAGER = "S_002";
let managerToken = "";

const contract = parseRpcContract(
  mergeOpsContract(JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")), JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8"))),
);
async function rpc(name: string, input?: unknown): Promise<{ ok: boolean; result?: any; message?: string }> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(w.testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, fetch: till.fetch, now: () => w.clock.now, log: () => undefined });
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args: input === undefined ? [managerToken] : [managerToken, input] }) }));
  const body = (await res.json()) as any;
  return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
}
const onTill = (order: string) => till.state.data.deliveries.find((d) => d.order === order)!;
const posts = () => till.requests.filter((q) => q.method === "POST");
const PHONE10 = /(\+?1[ .-]?)?\(?[0-9]{3}\)?[ .-]?[0-9]{3}[ .-]?[0-9]{4}/;

beforeAll(async () => {
  w = await makeWorld(NOW);
});
afterAll(async () => {
  await w?.close();
});
beforeEach(async () => {
  w.clock.now = NOW;
  for (const t of ["assistant_calls", "assistant_keys", "delivery_plan_stops", "delivery_plans", "delivery_customers", "deliveries", "audit_log", "till_staff_links", "till_stores", "sessions"]) await w.owner.query(`delete from ops.${t}`);
  await setDoor(w, true);
  await setConfig(w, "till_enabled", "true");
  await setConfig(w, "till_api_url", FAKE_BASE_URL);
  await w.owner.query("insert into ops.till_stores (store_id, till_store_id, till_name, matched_by, matched_at) values ('store_main', $1, 'Fictional Vape', 'S_001', '2026-11-20T15:00:00Z')", [FAKE_STORE_ID]);
  await w.owner.query("insert into ops.till_staff_links (staff_id, till_store_id, till_staff_id, till_name, till_role, matched_by, matched_at) values ($1, $2, $3, 'Daniel Okafor', 'store_manager', 'S_001', $4)", [MANAGER, FAKE_STORE_ID, FAKE_PEOPLE.daniel.staff_id, NOW]);
  till = createFakeTill({ key: ENV.TILL_API_KEY, clock: createFakeClock(NOW) });
  // A note with a phone number and an email in it (check 2): the driver's screen keeps it; the assistant's copy is blanked.
  onTill(RO).note = "Side door. Call 416-555-0141 or rowan@example.test";
  w.till = { env: ENV, fetch: till.fetch, sleep: till.clock.sleep };
  managerToken = (await createSession(w.db, MANAGER, Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
});

async function planner() {
  const { key, keyId } = await makeKey(w, { staffId: MANAGER, right: "plan", label: "Route planner" });
  return { c: await sdkClient(w, key), keyId };
}

describe("the key and the gate", () => {
  it("a planning key lists exactly the two planning tools; a read or propose key never sees them", async () => {
    const { c } = await planner();
    expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual(["deliveries_to_plan", "delivery_plan_propose"]);
    const other = await c.callTool({ name: "receipts_on_file", arguments: { from: "2026-11-01", to: "2026-11-27" } });
    expect([other.isError, textOf(other)]).toEqual([true, expect.stringMatching(/^This key is for delivery planning only/)]);
    await c.close();
    for (const right of ["read", "propose"]) {
      const { key } = await makeKey(w, { staffId: MANAGER, right });
      const k = await sdkClient(w, key);
      expect((await k.listTools()).tools.map((t) => t.name), right).not.toContain("deliveries_to_plan");
      const r = await k.callTool({ name: "deliveries_to_plan", arguments: {} });
      expect(textOf(r), right).toMatch(/needs a key made for delivery planning only/);
      await k.close();
    }
    await expect(makeKey(w, { staffId: MANAGER, right: "plan", personalDetails: true })).rejects.toThrow(/cannot see personal details/);
  });

  it("check 1: with AI route planning off, both tools refuse with the till's reason, and no address is in the refusal", async () => {
    till.state.data.planning = { ...till.state.data.planning, ai_planning: false, reason: "AI route planning is off in the Office." };
    const { c } = await planner();
    const read = await c.callTool({ name: "deliveries_to_plan", arguments: {} });
    const prop = await c.callTool({ name: "delivery_plan_propose", arguments: { stops: [{ order: RO, eta: "18:30" }], why: "Closest first" } });
    for (const r of [read, prop]) {
      expect([r.isError, textOf(r)]).toEqual([true, "AI route planning is off in the Office."]);
      expect(textOf(r)).not.toMatch(/Example Street|Placeholder|M1B/);
    }
    till.state.data.version = "1.2.0"; // a till that does not say: no assistant may plan
    expect(textOf(await c.callTool({ name: "deliveries_to_plan", arguments: {} }))).toMatch(/does not say whether an assistant may plan/);
    await c.close();
  });
});

describe("deliveries_to_plan", () => {
  it("checks 2, 3 and 9: today's accepted and out stops, blanked; waiting counted; no name, phone, email or price", async () => {
    onTill(TO).state = "delivered";
    const { c } = await planner();
    const r = await c.callTool({ name: "deliveries_to_plan", arguments: {} });
    expect(r.isError).toBeFalsy();
    const a = jsonOf(r) as any;
    expect(a.stops.map((s: any) => s.order)).toEqual([RO]); // waiting, delivered and tomorrow's are not stops
    expect(a.waiting_to_accept).toBe(1);
    expect(a.stops[0]).toMatchObject({
      state: "accepted",
      street: "12 Example Street",
      city: "Toronto",
      postal_code: "M1B 0A1",
      note: "Side door. Call (phone removed) or (email removed)",
      eta: "18:30",
      items: 3,
      contents: [{ name: "Fictional Juice 10ml", flavour: "Mango Ice", qty: 2 }, { name: "Fictional Pod", qty: 1 }],
      collect: { amount: 44.07, by: "cash" },
    });
    expect([a.day, a.now, a.start.name, a.timing]).toEqual(["2026-11-27", "16:00", "Fictional Vape", { deliveries_from: "18:00", same_day_by: "16:00" }]);
    const text = JSON.stringify(a);
    expect(text).not.toMatch(PHONE10);
    expect(text).not.toContain("@");
    for (const word of ["Rowan Example", "customer_name", "customer_phone", "unit_price", "line_total", "sku", "bill", "subtotal", "9.99", "19.98"]) expect(text, word).not.toContain(word);
    // The driver's own screen keeps the note as typed.
    const screen = await rpc("rpcGetDeliveries", { day: "2026-11-27" });
    expect(screen.result.deliveries.find((d: any) => d.orderCode === RO).address.note).toBe("Side door. Call 416-555-0141 or rowan@example.test");
    await c.close();
  });
});

describe("a plan: proposed, then the driver's decision", () => {
  it("checks 4 and 5: refused in words; a second plan from the same key closes the first", async () => {
    const { c } = await planner();
    const propose = (args: unknown) => c.callTool({ name: "delivery_plan_propose", arguments: args as Record<string, unknown> });
    expect(textOf(await propose({ stops: [{ order: IO, eta: "18:30" }], why: "Try it" }))).toBe(`${IO} is not a delivery that can be planned now (deliveries_to_plan lists them)`);
    expect(textOf(await propose({ stops: [{ order: RO, eta: "18:30" }, { order: RO, eta: "18:40" }], why: "Twice" }))).toBe(`${RO} is in the plan twice: give each order once.`);
    expect(textOf(await propose({ stops: [{ order: RO, eta: "15:30" }], why: "Too late" }))).toBe(`${RO}: give its arrival time as HH:MM, today, later than now`);
    expect(textOf(await propose({ stops: [{ order: RO, eta: "25:00" }], why: "Not a time" }))).toBe(`${RO}: give its arrival time as HH:MM, today, later than now`);
    const first = jsonOf(await propose({ stops: [{ order: RO, eta: "18:45" }], why: "Only one stop today" })) as any;
    expect(first).toMatchObject({ state: "waiting", summary: "Delivery plan: 1 stop, first 18:45, last 18:45", message: "The driver approves it on the Deliveries screen; nothing has changed yet." });
    const second = jsonOf(await propose({ stops: [{ order: RO, eta: "18:50" }], why: "A little later" })) as any;
    const plans = (await rpc("rpcGetDeliveries", { day: "2026-11-27" })).result.plans;
    expect(plans.map((p: any) => [p.id, p.state])).toEqual([[second.id, "waiting"], [first.id, "replaced"]]);
    expect(posts()).toEqual([]); // check 6: proposing sends nothing to the till
    await c.close();
  });

  it("checks 6, 7 and 8: Use this plan sends exactly one POST /delivery-plans; the till's times are read again; nothing of an address is kept", async () => {
    const { c, keyId } = await planner();
    const p = jsonOf(await c.callTool({ name: "delivery_plan_propose", arguments: { stops: [{ order: RO, eta: "18:45" }], why: "Closest first, from 12 Example Street; call 647-555-0199" } })) as any;
    const before = posts().length;
    const d = await rpc("rpcDecideDeliveryPlan", { planId: p.id, use: true });
    expect(d.ok, d.message).toBe(true);
    expect(d.result).toMatchObject({ refused: null, result: { set: 1, unchanged: 0, skipped: [] }, plan: { state: "approved" } });
    const sent = posts().slice(before);
    expect(sent.map((q) => new URL(q.url).pathname)).toEqual(["/ops/v1/delivery-plans"]);
    expect(sent[0]!.body).toMatchObject({ idempotency_key: `ops-plan-${p.id}`, approved_by: { staff_id: FAKE_PEOPLE.daniel.staff_id }, made_by: { kind: "assistant", label: "Route planner" }, stops: [{ order: RO, eta: "2026-11-27T23:45:00Z" }] });
    expect(till.emails).toEqual([{ order: RO, what: "eta" }]);
    // A second tap: the plan is no longer waiting, nothing is sent again.
    expect((await rpc("rpcDecideDeliveryPlan", { planId: p.id, use: true })).message).toMatch(/already approved/);
    expect(posts().length).toBe(before + 1);
    // Check 7: the screen shows the till's time, read again.
    const screen = (await rpc("rpcGetDeliveries", { day: "2026-11-27" })).result;
    expect(screen.deliveries.find((x: any) => x.orderCode === RO).arrivalAt).toBe("2026-11-27T23:45:00.000Z");
    // Check 8: no street and no note in the stored plan, the tool log or the audit.
    const stored = JSON.stringify([await w.owner.query("select * from ops.delivery_plans"), await w.owner.query("select * from ops.delivery_plan_stops"), await w.owner.query("select * from ops.assistant_calls where key_id = $1", [keyId]), await w.owner.query("select * from ops.audit_log")]);
    for (const word of ["12 Example Street", "Example Street", "Side door", "647-555-0199", "rowan@example.test"]) expect(stored, word).not.toContain(word);
    expect(stored).toContain("(address removed)");
    expect(stored).toContain("(phone removed)");
    await c.close();
  });

  it("check 8, a street said another way: without its number, abbreviated or in small letters, it is still not kept", async () => {
    const { c } = await planner();
    for (const why of ["Example Street is on the way out", "drop example st. first", "12 EXAMPLE STREET then home", "Go by Example, it is closest"]) {
      const p = jsonOf(await c.callTool({ name: "delivery_plan_propose", arguments: { stops: [{ order: RO, eta: "18:45" }], why } })) as any;
      const kept = (await w.owner.one<{ why: string }>("select why from ops.delivery_plans where plan_id = $1", [p.id])).why;
      expect(kept, why).not.toMatch(/example/i);
      expect(kept, why).toContain("(address removed)");
    }
    await c.close();
  });

  it("Dismiss sends nothing; a plan the till refuses (a time has passed) is kept as refused, with the till's words", async () => {
    const { c } = await planner();
    const a = jsonOf(await c.callTool({ name: "delivery_plan_propose", arguments: { stops: [{ order: RO, eta: "18:45" }], why: "First" } })) as any;
    expect((await rpc("rpcDecideDeliveryPlan", { planId: a.id, use: false })).result.plan.state).toBe("declined");
    expect(posts()).toEqual([]);
    const b = jsonOf(await c.callTool({ name: "delivery_plan_propose", arguments: { stops: [{ order: RO, eta: "16:05" }], why: "Soon" } })) as any;
    w.clock.now = new Date(NOW.getTime() + 10 * 60_000);
    till.clock.advance(10 * 60_000);
    const r = await rpc("rpcDecideDeliveryPlan", { planId: b.id, use: true });
    expect(r.result).toMatchObject({ result: null, refused: "Some of this plan's times have passed. Dismiss it and ask for a new plan.", plan: { state: "refused" } });
    expect(till.emails).toEqual([]);
    await c.close();
  });

  it("only a person with the Deliveries tick decides; a key never does", async () => {
    const { c } = await planner();
    const p = jsonOf(await c.callTool({ name: "delivery_plan_propose", arguments: { stops: [{ order: RO, eta: "18:45" }], why: "First" } })) as any;
    managerToken = (await createSession(w.db, "S_003", Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
    expect((await rpc("rpcDecideDeliveryPlan", { planId: p.id, use: true })).message).toMatch(/FORBIDDEN/);
    expect(posts()).toEqual([]);
    await c.close();
  });
});
