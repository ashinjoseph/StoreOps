// The one-tap vape open (the owner, Dec 13): rpcGetTillOpen and rpcOpenFromTill, through the real RPC router,
// against a real database (ops_app) and the fake till, with invented people and figures.
//
// What must hold: the cashier opens their shift on the till and enters the float there; the app's open then
// records the till's float as the counted float and the till's open time as the till's start, so the float is
// never typed twice and the day's hours start when the till did. A float that is not the expected one still
// needs a note. Anything else (no open shift, not matched, the link off, a changed shift) is refused in words
// and nothing is written: the float is then entered by hand as before. The close from the till then fits.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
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

const KEY = "to-key-NOT-REAL-3c9e";
const ENV = { TILL_API_KEY: KEY };
const DAY = "2026-11-26";
const TILL_OPENED = "2026-11-26T14:05:00.000Z"; // 09:05 Toronto
let now = new Date("2026-11-26T14:20:00Z"); // 09:20 Toronto: when the app's open is made

const STAFF: Array<[string, string, number, string, string]> = [
  ["S_001", "Ada Quill", 25, "admin", "cstore,vape"],
  ["S_003", "Cleo Marsh", 18.25, "employee", "cstore,vape"],
  ["S_004", "Dara Vance", 17.5, "employee", "vape"],
];
const PEOPLE: Record<string, string> = { "tok-admin": "S_001", "tok-cleo": "S_003", "tok-dara": "S_004" };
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
const SHIFT_ID = "33333333-cccc-4ccc-8ccc-000000000001";
/** Dara's till shift, opened on the till with a $60 float and still open. */
function openShift(over: Partial<Shift> = {}): Shift {
  return {
    shift_id: SHIFT_ID,
    z_number: null,
    register: "T1",
    device_name: "Fictional vape till",
    business_day: DAY,
    opened_at: TILL_OPENED,
    opened_by: FAKE_PEOPLE.maya,
    closed_at: null,
    closed_by: null,
    status: "open",
    opening_float: 60,
    expected: null,
    counted: null,
    variance: null,
    close_note: null,
    cash_moves: { paid_in: 0, paid_out: 0, no_sale_count: 0 },
    door_cash: { orders: 0, total: 0 },
    takings: { cash: m(0), credit: m(0), debit: m(0), etransfer: m(0), other: m(0) },
    sales_summary: { count: 0, refund_count: 0, subtotal: 0, discount: 0, net: 0, surcharge: 0, rounding: 0, hst: 0, total: 0 },
    staff_takings: [],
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
async function call(name: string, token: string, input?: unknown): Promise<{ ok: boolean; result?: any; message?: string }> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, fetch: till.fetch, now: () => now, log: () => undefined });
  const args = input === undefined ? [TOKENS[token]] : [TOKENS[token], input];
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  const body = (await res.json()) as any;
  return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
}
const look = (token = "tok-dara") => call("rpcGetTillOpen", token);
const openIt = (extra: Record<string, unknown> = {}, token = "tok-dara") => call("rpcOpenFromTill", token, { shiftId: SHIFT_ID, ...extra });
const sessions = () => db.query<any>("select * from ops.till_sessions order by session_id");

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
  now = new Date("2026-11-26T14:20:00Z");
  for (const t of ["till_close_snapshots", "audit_log", "sales", "till_sessions", "attendance", "sessions", "till_staff_links", "till_stores", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,$5)", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  await owner.query("insert into ops.till_stores (store_id, till_store_id, till_name, matched_by, matched_at) values ('store_main', $1, 'Fictional Vape', 'S_001', '2026-11-20T15:00:00Z')", [FAKE_STORE_ID]);
  await owner.query(
    "insert into ops.till_staff_links (staff_id, till_store_id, till_staff_id, till_name, till_role, matched_by, matched_at) values ('S_004', $1, $2, 'Maya Chen', 'cashier', 'S_001', '2026-11-20T15:00:00Z')",
    [FAKE_STORE_ID, FAKE_PEOPLE.maya.staff_id],
  );
  for (const [name, staffId] of Object.entries(PEOPLE)) TOKENS[name] = (await createSession(db, staffId, Config.fromRows([]), new Date(now.getTime() - 60_000))).token;
  till = createFakeTill({ key: KEY });
  till.state.data.shifts[DAY] = [openShift()];
});

describe("an open till shift: one tap opens the vape till with its float", () => {
  it("the look shows the till's float and open time, and writes nothing", async () => {
    const r = await look();
    expect(r.ok, r.message).toBe(true);
    expect(r.result).toMatchObject({
      state: "ready",
      message: "Opened on the till at 9:05 a.m. with a float of $60.00.",
      figures: { shiftId: SHIFT_ID, register: "T1", openedAt: TILL_OPENED, floatCents: 6000, expectedCents: 6000 },
    });
    expect(await sessions()).toEqual([]);
  });

  it("the open records the till's float and starts the till at the till's open time; the audit row says so", async () => {
    const r = await openIt();
    expect(r.ok, r.message).toBe(true);
    expect(r.result).toMatchObject({ company: "vape", staffId: "S_004", status: "open", openingFloat: 60, startTime: TILL_OPENED });
    const [s] = await sessions();
    expect([s.company, s.status, Number(s.opening_float), new Date(s.start_time).toISOString()]).toEqual(["vape", "open", 60, TILL_OPENED]);
    const a = await db.one<any>("select actor_id, \"after\" from ops.audit_log where action = 'till.open'");
    expect(a.actor_id).toBe("S_004");
    expect(JSON.parse(a.after).fromTill).toEqual({ shiftId: SHIFT_ID, openedAt: TILL_OPENED });
  });

  it("then the close from the till fits it: same float, and the day's hours run from the till's open to its close", async () => {
    expect((await openIt()).ok).toBe(true);
    const [s] = await sessions();
    const closedAt = "2026-11-26T22:05:00.000Z"; // 17:05 Toronto
    till.state.data.shifts[DAY] = [openShift({
      status: "closed", closed_at: closedAt, closed_by: FAKE_PEOPLE.maya, z_number: 77, expected: 160, counted: 160, variance: 0,
      takings: { cash: m(100), credit: m(50), debit: m(0), etransfer: m(0), other: m(0) },
    })];
    now = new Date("2026-11-26T22:10:00Z");
    const c = await call("rpcCloseFromTill", "tok-dara", { sessionId: s.session_id, shiftId: SHIFT_ID });
    expect(c.ok, c.message).toBe(true);
    const att = await db.one<any>("select hours_worked from ops.attendance where attendance_id = $1", [s.attendance_id]);
    expect(Number(att.hours_worked)).toBe(8); // 09:05 to 17:05
  });

  it("a till float that is not the expected one needs a note, as a typed one does", async () => {
    till.state.data.shifts[DAY] = [openShift({ opening_float: 80 })];
    const l = await look();
    expect(l.result.figures).toMatchObject({ floatCents: 8000, expectedCents: 6000 });
    const refused = await openIt();
    expect(refused.ok).toBe(false);
    expect(refused.message).toMatch(/Float mismatch \(counted 80, expected 60\)/);
    expect(await sessions()).toEqual([]);
    const r = await openIt({ openingNote: "Extra change from the bank" });
    expect(r.ok, r.message).toBe(true);
    const [s] = await sessions();
    expect([Number(s.opening_float), s.opening_note]).toEqual([80, "Extra change from the bank"]);
  });
});

describe("anything else is said in words, nothing is written, and the float is typed as before", () => {
  it("no open shift on the till for this person", async () => {
    till.state.data.shifts[DAY] = [openShift({ opened_by: FAKE_PEOPLE.priya })];
    const r = await look();
    expect(r.result.state).toBe("not_found");
    expect(r.result.message).toBe("The till has no open shift for you today. Open your shift on the till and enter the float there, then tap again. Enter the float by hand.");
    expect((await openIt()).ok).toBe(false);
    expect(await sessions()).toEqual([]);
  });

  it("a shift already closed on the till is not one to open from", async () => {
    till.state.data.shifts[DAY] = [openShift({ status: "closed", closed_at: "2026-11-26T14:10:00.000Z", expected: 60, counted: 60, variance: 0 })];
    expect((await look()).result.state).toBe("not_found");
  });

  it("a person with no till login matched", async () => {
    const r = await look("tok-cleo");
    expect(r.result).toMatchObject({ state: "cannot", message: "You are not matched to a till login yet (Staff, Till logins). Enter the float by hand." });
  });

  it("the till link switched off", async () => {
    await owner.query("update ops.config set value = 'false' where key = 'till_enabled'");
    expect((await look()).result.state).toBe("off");
    expect((await openIt()).ok).toBe(false);
  });

  it("the till's shift changed since it was shown", async () => {
    const r = await openIt({ shiftId: "33333333-cccc-4ccc-8ccc-000000000099" });
    expect(r).toMatchObject({ ok: false, message: "The till's shift changed since it was shown. Look at it again before opening." });
    expect(await sessions()).toEqual([]);
  });

  it("a till shift already used for an open is not offered again", async () => {
    expect((await openIt()).ok).toBe(true);
    // The app's till is then closed by hand while the till's shift stays open: the same shift is not offered a second time.
    await owner.query("update ops.till_sessions set status = 'closed', end_time = now()");
    expect((await look()).result.state).toBe("not_found");
  });
});
