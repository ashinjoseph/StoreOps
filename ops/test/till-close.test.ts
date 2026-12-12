// The vape close from the till (card P5-03): rpcGetTillClose and rpcCloseFromTill, through the real RPC router,
// against a real database (ops_app) and the fake till, with invented people and figures.
//
// What must hold, in plain words: the cashier closes and counts on the till; the app's close then records the
// till's own figures to the cent (cash, credit, debit, the delivery cash at the door as misc cash, the count),
// ends the day's hours at the till's close, keeps what the till said, and says on the audit row where the
// figures came from. Anything the app cannot record exactly is refused in words and nothing is written: the
// close is then entered by hand as before.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config, loadConfig } from "../src/lib/config";
import * as sales from "../src/modules/sales";
import * as ts from "../src/modules/till-sessions";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { FAKE_BASE_URL, FAKE_PEOPLE, FAKE_STORE_ID, createFakeTill, type FakeTill } from "../src/till/fake";
import type { MethodTakings, Shift } from "../src/till/types";
import { createTestDb, type TestDb } from "./helpers/db";
import { noGlobalFetch } from "./helpers/no-network";

noGlobalFetch();

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

const KEY = "tc-key-NOT-REAL-7a1f";
const ENV = { TILL_API_KEY: KEY };
const DAY = "2026-11-26"; // Thursday; the fake till's today is 2026-11-27
const OPEN_AT = new Date("2026-11-26T14:00:00Z"); // 09:00 Toronto
const TILL_CLOSED = "2026-11-27T04:01:00.000Z"; // 23:01 Toronto
const NOW = new Date("2026-11-27T04:07:00Z"); // 23:07 Toronto: when the app's close is made
const VAPE = "VAP-20261126-S_004";

const STAFF: Array<[string, string, number, string, string]> = [
  ["S_001", "Ada Quill", 25, "admin", "cstore,vape"],
  ["S_002", "Bram Hale", 21, "manager", "cstore,vape"],
  ["S_003", "Cleo Marsh", 18.25, "employee", "cstore,vape"],
  ["S_004", "Dara Vance", 17.5, "employee", "vape"],
];
const PEOPLE: Record<string, string> = { "tok-admin": "S_001", "tok-manager": "S_002", "tok-cleo": "S_003", "tok-dara": "S_004" };
const TOKENS: Record<string, string> = {};
const CONFIG: Record<string, string> = {
  cstore_default_opening_float: "250",
  vape_default_opening_float: "60",
  lotto_reserve_default: "500",
  variance_ok_threshold: "1",
  variance_minor_threshold: "30",
  till_enabled: "true",
  till_api_url: FAKE_BASE_URL,
};

const m = (net: number): MethodTakings => ({ sales_total: net, refunds_total: 0, net_total: net });
/** Dara's till shift, closed and counted on the till: $104.15 cash, $116.10 credit, $143.81 debit, one delivery paid $20 at the door. */
function daraShift(over: Partial<Shift> = {}): Shift {
  return {
    shift_id: "22222222-bbbb-4bbb-8bbb-000000000001",
    z_number: 76,
    register: "T1",
    device_name: "Fictional vape till",
    business_day: DAY,
    opened_at: "2026-11-26T14:05:00.000Z",
    opened_by: FAKE_PEOPLE.maya,
    closed_at: TILL_CLOSED,
    closed_by: FAKE_PEOPLE.maya,
    status: "closed",
    opening_float: 60,
    expected: 184.15, // 60 + 104.15 + 20
    counted: 190,
    variance: 5.85,
    close_note: "changes",
    cash_moves: { paid_in: 0, paid_out: 0, no_sale_count: 0 },
    door_cash: { orders: 1, total: 20 },
    takings: { cash: m(104.15), credit: m(116.1), debit: m(143.81), etransfer: m(0), other: m(0) },
    sales_summary: { count: 12, refund_count: 0, subtotal: 322.11, discount: 0, net: 322.11, surcharge: 0, rounding: 0, hst: 41.95, total: 364.06 },
    staff_takings: [{ staff_id: FAKE_PEOPLE.maya.staff_id, name: FAKE_PEOPLE.maya.name, count: 12, net: 322.11 }],
    last_corrected_at: null,
    ...over,
  };
}

let till: FakeTill;
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
async function call(name: string, token: string, input: unknown): Promise<{ ok: boolean; result?: any; message?: string }> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, fetch: till.fetch, now: () => NOW, log: () => undefined });
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args: [TOKENS[token] ?? token, input] }) }));
  const body = (await res.json()) as any;
  return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
}
const look = (token = "tok-dara") => call("rpcGetTillClose", token, { sessionId: VAPE });
const closeIt = (token = "tok-dara", extra: Record<string, unknown> = {}) => call("rpcCloseFromTill", token, { sessionId: VAPE, shiftId: daraShift().shift_id, ...extra });

const sessRow = () => db.one<any>("select * from ops.till_sessions where session_id = $1", [VAPE]);
const count = async (table: string) => (await db.one<{ n: number }>(`select count(*)::int as n from ops.${table}`)).n;
/** Everything a close writes, so "nothing was written" is one comparison. */
const written = async () => ({ sales: await count("sales"), snapshots: await count("till_close_snapshots"), closes: (await db.one<{ n: number }>("select count(*)::int as n from ops.audit_log where action = 'till.close'")).n, status: (await sessRow()).status });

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
  for (const t of ["till_close_snapshots", "audit_log", "sales", "till_sessions", "attendance", "sessions", "till_staff_links", "till_stores", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,$5)", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  await owner.query("insert into ops.till_stores (store_id, till_store_id, till_name, matched_by, matched_at) values ('store_main', $1, 'Fictional Vape', 'S_001', '2026-11-20T15:00:00Z')", [FAKE_STORE_ID]);
  // Dara's till login is the fake till's "Maya Chen" login (an invented pairing: what matters is the link).
  await owner.query(
    "insert into ops.till_staff_links (staff_id, till_store_id, till_staff_id, till_name, till_role, matched_by, matched_at) values ('S_004', $1, $2, 'Maya Chen', 'cashier', 'S_001', '2026-11-20T15:00:00Z')",
    [FAKE_STORE_ID, FAKE_PEOPLE.maya.staff_id],
  );
  for (const [name, staffId] of Object.entries(PEOPLE)) TOKENS[name] = (await createSession(db, staffId, Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
  await withTransaction(db, async (tx) => ts.open(tx, { staffId: "S_004", company: "vape", openingCount: 60, actorId: "S_004" }, { config: await loadConfig(tx), now: OPEN_AT }));
  till = createFakeTill({ key: KEY });
  till.state.data.shifts[DAY] = [daraShift()];
});

describe("a closed, counted till shift: one tap records it to the cent", () => {
  it("the look shows the till's own figures in cents, and writes nothing", async () => {
    const before = await written();
    const r = await look();
    expect(r.ok).toBe(true);
    expect(r.result.state).toBe("ready");
    expect(r.result.figures).toMatchObject({
      shiftId: daraShift().shift_id, zNumber: 76, register: "T1", closedAt: TILL_CLOSED,
      floatCents: 6000, cashCents: 10415, creditCents: 11610, debitCents: 14381, doorCashOrders: 1, doorCashCents: 2000,
      expectedCents: 18415, countedCents: 19000, varianceCents: 585, note: "changes", correctedAt: null,
    });
    expect(r.result.message).toBe("Closed on the till at 11:01 p.m.: counted $190.00, expected $184.15.");
    expect(await written()).toEqual(before);
  });

  it("the close records the till's figures, ends the hours at the till's close, keeps what the till said, and says so on the audit row", async () => {
    const r = await closeIt();
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({ expectedCash: 184.15, counted: 190, variance: 5.85, varianceStatus: "minor" });

    const s = await sessRow();
    expect(s.status).toBe("closed");
    expect(new Date(s.end_time).toISOString()).toBe(TILL_CLOSED); // the till's close, not 23:07
    expect([Number(s.closing_cash_counted), Number(s.expected_cash), Number(s.closing_variance)]).toEqual([190, 184.15, 5.85]);
    expect(s.notes).toBe("changes");

    const sale = await db.one<any>("select * from ops.sales where session_id = $1", [VAPE]);
    expect([Number(sale.cash_sales), Number(sale.credit_card_sales), Number(sale.debit_card_sales), Number(sale.misc_cash_sales)]).toEqual([104.15, 116.1, 143.81, 20]);
    expect(sale.card_total_sales).toBeNull(); // one card shape: credit and debit
    expect(sale.misc_notes).toBe("Delivery cash at the door, 1 order (from the till)");

    const att = await db.one<any>("select * from ops.attendance where attendance_id = $1", [s.attendance_id]);
    expect(att.status).toBe("worked");
    expect(Number(att.hours_worked)).toBe(14.02); // 09:00 to 23:01, not to 23:07

    const snap = await db.one<any>("select * from ops.till_close_snapshots where session_id = $1", [VAPE]);
    expect(snap.till_shift_id).toBe(daraShift().shift_id);
    expect([Number(snap.expected), Number(snap.counted), Number(snap.variance), Number(snap.door_cash_total), snap.z_number, snap.taken_by]).toEqual([184.15, 190, 5.85, 20, 76, "S_004"]);
    expect(JSON.parse(typeof snap.shift === "string" ? snap.shift : JSON.stringify(snap.shift))).toEqual(daraShift());

    const a = await db.one<any>("select actor_id, \"after\" from ops.audit_log where action = 'till.close'");
    expect(a.actor_id).toBe("S_004");
    expect(JSON.parse(a.after).fromTill).toEqual({ shiftId: daraShift().shift_id, zNumber: 76, closedAt: TILL_CLOSED });
  });

  it("an e-transfer (the owner, Dec 12): recorded as e-transfer, in the day's total, never in the drawer", async () => {
    till.state.data.shifts[DAY] = [daraShift({ takings: { ...daraShift().takings, etransfer: m(22.6) } })];
    const look = await call("rpcGetTillClose", "tok-dara", { sessionId: VAPE });
    expect([look.result.state, look.result.figures.etransferCents, look.result.figures.expectedCents]).toEqual(["ready", 2260, 18415]);
    const r = await closeIt();
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({ expectedCash: 184.15, counted: 190, variance: 5.85 });
    const sale = await db.one<any>("select * from ops.sales where session_id = $1", [VAPE]);
    expect([Number(sale.cash_sales), Number(sale.misc_cash_sales), Number(sale.etransfer_sales)]).toEqual([104.15, 20, 22.6]);
    // The Sales screen's total for the day counts it: cash + credit + debit + misc cash + e-transfer.
    const total = await db.one<{ t: string }>("select (cash_sales + credit_card_sales + debit_card_sales + misc_cash_sales + etransfer_sales)::text as t from ops.sales where session_id = $1", [VAPE]);
    expect(total.t).toBe("406.66");
    // And the app's own total, the one every screen and file uses, counts it too.
    const rec = await sales.getForSession(db, VAPE);
    expect([rec?.etransferSales, sales.totalForRow(rec)]).toEqual([22.6, 406.66]);
    // The Sales screen: the day's bar, the range total and the row all count it, and the tile says how much.
    const dash = (await call("rpcGetSalesDashboard", "tok-admin", { startDate: DAY, endDate: DAY })).result;
    expect([dash.totals.total, dash.totals.etransfer, dash.daily[0].total]).toEqual([406.66, 22.6, 406.66]);
  });

  it("a typed close records no e-transfer: blank, never 0", async () => {
    await withTransaction(db, async (tx) => ts.close(tx, { sessionId: VAPE, actorId: "S_004", cashSales: 10, creditCard: 0, debitCard: 0, physicalCount: 70 }, { config: await loadConfig(tx), now: NOW }));
    expect((await db.one<any>("select etransfer_sales from ops.sales where session_id = $1", [VAPE])).etransfer_sales).toBeNull();
    // A row without e-transfer has no such field at all, so it reads exactly as before (the old app's answers are compared).
    expect(Object.keys((await sales.getForSession(db, VAPE)) as object)).not.toContain("etransferSales");
  });

  it("the till's snapshot is the app's to write once: ops_app may not change it", async () => {
    expect((await closeIt()).ok).toBe(true);
    await expect(db.query("update ops.till_close_snapshots set counted = 0")).rejects.toThrow(/permission denied/);
    await expect(db.query("delete from ops.till_close_snapshots")).rejects.toThrow(/permission denied/);
  });

  it("one till shift closes one till: once used, another session of that day does not find it", async () => {
    expect((await closeIt()).ok).toBe(true);
    await withTransaction(db, async (tx) => ts.open(tx, { staffId: "S_004", company: "vape", openingCount: 60, actorId: "S_004" }, { config: await loadConfig(tx), now: new Date("2026-11-27T04:02:00Z") }));
    const second = (await db.one<{ session_id: string }>("select session_id from ops.till_sessions where status = 'open'")).session_id;
    const r = await call("rpcGetTillClose", "tok-dara", { sessionId: second });
    expect(r.result.state).toBe("not_found");
  });
});

describe("what is refused, in words, with nothing written", () => {
  const refusedWith = async (state: string, words: RegExp) => {
    const before = await written();
    const l = await look();
    expect(l.ok).toBe(true);
    expect(l.result.state).toBe(state);
    expect(l.result.message).toMatch(words);
    expect(l.result.figures).toBeNull();
    const c = await closeIt();
    expect(c.ok).toBe(false);
    expect(c.message).toMatch(words);
    expect(await written()).toEqual(before);
  };

  it("the till shift still open: close it on the till first", async () => {
    till.state.data.shifts[DAY] = [daraShift({ status: "open", closed_at: null, closed_by: null, expected: null, counted: null, variance: null, z_number: null })];
    await refusedWith("till_open", /still open on the till\. Close it and count the cash on the till first/);
  });
  it("no shift for this person that day", async () => {
    till.state.data.shifts[DAY] = [daraShift({ opened_by: FAKE_PEOPLE.casey })];
    await refusedWith("not_found", /The till has no shift for you on 2026-11-26/);
  });
  it("an \"other\" payment in the shift (the sales row has no column for it)", async () => {
    till.state.data.shifts[DAY] = [daraShift({ takings: { ...daraShift().takings, other: m(5) } })];
    await refusedWith("cannot", /"other" payment, which the app cannot record\. Enter the close by hand\./);
  });
  it("money paid out of the drawer", async () => {
    till.state.data.shifts[DAY] = [daraShift({ cash_moves: { paid_in: 0, paid_out: 15, no_sale_count: 0 }, expected: 169.15 })];
    await refusedWith("cannot", /paid into or out of the drawer/);
  });
  it("a shift the till closed by itself without a count: not counted, never 0", async () => {
    till.state.data.shifts[DAY] = [daraShift({ status: "auto_closed", counted: null, variance: null })];
    await refusedWith("cannot", /closed without a cash count/);
  });
  it("a float that differs from the app's", async () => {
    till.state.data.shifts[DAY] = [daraShift({ opening_float: 100, expected: 224.15 })];
    await refusedWith("cannot", /The till's float is \$100\.00 and the app's is \$60\.00\./);
  });
  it("a till shift that names no register", async () => {
    till.state.data.shifts[DAY] = [daraShift({ register: "" })];
    await refusedWith("cannot", /names no register/);
  });
  it("an earlier till shift of the day, closed before this session opened, is never taken for it: the open one is said", async () => {
    till.state.data.shifts[DAY] = [
      daraShift({ shift_id: "22222222-bbbb-4bbb-8bbb-000000000005", opened_at: "2026-11-26T12:00:00.000Z", closed_at: "2026-11-26T13:30:00.000Z" }),
      daraShift({ status: "open", closed_at: null, closed_by: null, expected: null, counted: null, variance: null, z_number: null }),
    ];
    await refusedWith("till_open", /still open on the till/);
  });
  it("the till's expected cash not what the app's arithmetic gives", async () => {
    till.state.data.shifts[DAY] = [daraShift({ expected: 190 })];
    await refusedWith("cannot", /The till expects \$190\.00 in the drawer and the app works out \$184\.15\./);
  });
  it("the person not matched to a till login", async () => {
    await owner.query("delete from ops.till_staff_links");
    await refusedWith("cannot", /not matched to a till login yet/);
  });
  it("the till's store not matched", async () => {
    await owner.query("delete from ops.till_staff_links");
    await owner.query("delete from ops.till_stores");
    await refusedWith("no_store", /store is not matched/);
  });
  it("the till link switched off", async () => {
    await owner.query("update ops.config set value = 'false' where key = 'till_enabled'");
    await refusedWith("off", /switched off/);
  });
  it("the till down: unreachable, and the close is entered by hand", async () => {
    till.down();
    await refusedWith("unreachable", /could not be reached.*enter the close by hand/);
  });
  it("a shift that is not the one the person saw", async () => {
    const before = await written();
    const c = await closeIt("tok-dara", { shiftId: "22222222-bbbb-4bbb-8bbb-000000000099" });
    expect(c.ok).toBe(false);
    expect(c.message).toMatch(/changed since they were shown/);
    expect(await written()).toEqual(before);
  });
});

describe("who may", () => {
  it("another employee may neither look nor close", async () => {
    expect((await look("tok-cleo")).message).toMatch(/FORBIDDEN/);
    expect((await closeIt("tok-cleo")).message).toMatch(/FORBIDDEN/);
    expect((await sessRow()).status).toBe("open");
  });
  it("a manager closes Dara's till only with a reason; the till stays Dara's, the manager is the actor", async () => {
    expect((await closeIt("tok-manager")).ok).toBe(false);
    expect((await sessRow()).status).toBe("open");
    const r = await closeIt("tok-manager", { reason: "Dara closed the till and went home" });
    expect(r.ok).toBe(true);
    const s = await sessRow();
    expect([s.status, s.staff_id]).toEqual(["closed", "S_004"]);
    const a = await db.one<any>("select actor_id, details from ops.audit_log where action = 'till.close'");
    expect([a.actor_id, a.details]).toEqual(["S_002", "Dara closed the till and went home"]);
  });
  it("a cstore till is not read from the till", async () => {
    await withTransaction(db, async (tx) => ts.open(tx, { staffId: "S_003", company: "cstore", openingCount: 250, actorId: "S_003" }, { config: await loadConfig(tx), now: OPEN_AT }));
    const cst = (await db.one<{ session_id: string }>("select session_id from ops.till_sessions where company = 'cstore'")).session_id;
    const r = await call("rpcGetTillClose", "tok-cleo", { sessionId: cst });
    expect(r.result.state).toBe("cannot");
    expect(r.result.message).toMatch(/Only the vape till/);
  });
});
