// One lock order for every money call (card S1; the review of Dec 5, item B9). A till correction and a cash
// handover for the same cashier at the same moment deadlocked (Postgres 40P01): the correction locked the
// till session and waited on the cashier's staff row; the handover held the staff row and waited on the same
// session (its new items reference it). One of the two answered SERVER_ERROR. The order is written once, in
// ops/src/db/tx.ts (LOCK ORDER), and in docs/architecture/overview.md.
//
// Against a real database, through the REAL router: each call opens its own connection and transaction, as
// two phones would. Each pair is sent at the same instant 50 times; every answer must be ok.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

// Thursday 10 September 2026 (Toronto, UTC-4); the calls are made on Saturday the 12th.
const DAY = "2026-09-10";
const OTHER = "2026-09-09";
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00-04:00`);
const LATER = at("10:00", "2026-09-12");
const TIMES = 50;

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
  for (const t of ["audit_log", "payment_items", "payments", "cash_handover_items", "cash_handovers", "validation_results", "bonuses", "sales", "till_sessions", "attendance", "sessions", "staff", "config"])
    await owner.query(`delete from ops.${t}`);
  for (const s of [
    ["S_001", "Ada Quill", "admin"],
    ["S_003", "Cleo Marsh", "employee"],
  ])
    await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,18,true,$3,'cstore,vape')", s);
  for (const [k, v] of Object.entries({ cstore_default_opening_float: "250", vape_default_opening_float: "100", lotto_reserve_default: "500", cash_handling_enabled: "true", cash_manager_staff_id: "S_001" }))
    await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
});

let clock = at("08:00");
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const noNetwork = (() => Promise.reject(new Error("no network in this test"))) as unknown as typeof fetch;
const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => clock, log: () => undefined, fetch: noNetwork });
async function call(name: string, args: unknown[]): Promise<{ ok: boolean; result?: any; error?: { code?: string; message: string } }> {
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
}
async function ok(name: string, args: unknown[]): Promise<any> {
  const r = await call(name, args);
  if (!r.ok) throw new Error(`${name} refused: ${JSON.stringify(r.error)}`);
  return r.result;
}
const tokenOf = async (staffId: string) => (await createSession(db, staffId, Config.fromRows([]), clock)).token;

/** Cleo's cstore till on DAY: $600 of cash taken home (to hand over), a day of 8 hours to pay. */
async function cleosDay(): Promise<string> {
  clock = at("08:00");
  const opened = await ok("rpcOpenShift", [await tokenOf("S_003"), { company: "cstore", openingCount: 250 }]);
  const sessionId = opened.sessionId ?? opened.session?.sessionId;
  clock = at("16:00");
  await ok("rpcCloseShift", [await tokenOf("S_003"), { sessionId, cashSales: 600, cardTotalSales: 100, miscCashSales: 0, physicalCount: 850, lottoCounted: 500 }]);
  clock = LATER;
  return sessionId;
}

/** The i-th correction: the same till, the count a cent different each time (the cash still all with Cleo). */
const correction = (sessionId: string, i: number) => ({
  sessionId,
  openingFloat: 250,
  closingCashCounted: 850 + (i % 2) / 100,
  cashSales: 600,
  cardTotalSales: 100,
  miscCashSales: 0,
  lottoReserveCounted: 500,
  reason: "Recounted the drawer, try " + i,
});

/** Both at the same instant, `TIMES` times; every answer listed that was not ok. */
async function race(first: (i: number) => Promise<{ ok: boolean; error?: { message: string } }>, second: (i: number) => Promise<{ ok: boolean; error?: { message: string } }>): Promise<string[]> {
  const bad: string[] = [];
  for (let i = 0; i < TIMES; i++) {
    const [a, b] = await Promise.all([first(i), second(i)]);
    for (const r of [a, b]) if (!r.ok) bad.push(`try ${i}: ${JSON.stringify(r.error)}`);
  }
  return bad;
}

describe("a till correction and a cash handover for the same cashier at the same instant", () => {
  it(`never deadlock: ${TIMES} times, both answer ok (no 40P01, no SERVER_ERROR), and every dollar is accounted for`, async () => {
    const sessionId = await cleosDay();
    const admin = await tokenOf("S_001");
    const bad = await race(
      (i) => call("rpcCorrectTillSession", [admin, correction(sessionId, i)]),
      () => call("rpcRecordCashHandover", [admin, { fromStaffId: "S_003", amount: 1, method: "cash", notes: "A dollar at a time" }]),
    );
    expect(bad).toEqual([]);
    const handed = await db.one<{ n: string; total: string }>("select count(*) as n, coalesce(sum(amount), 0)::text as total from ops.cash_handover_items where session_id = $1", [sessionId]);
    expect([Number(handed.n), handed.total]).toEqual([TIMES, "50.00"]);
    expect(Number((await db.one<{ n: string }>("select count(*) as n from ops.audit_log where action = 'till.correct'")).n)).toBe(TIMES);
  }, 120_000);
});

describe("every other pair the till correction meets on one cashier, at the same instant", () => {
  it(`with a shift payment: ${TIMES} times, both ok`, async () => {
    const sessionId = await cleosDay();
    const admin = await tokenOf("S_001");
    const bad = await race(
      (i) => call("rpcCorrectTillSession", [admin, correction(sessionId, i)]),
      () => call("rpcPayShifts", [admin, { staffId: "S_003", amount: 1, method: "cash" }]),
    );
    expect(bad).toEqual([]);
    expect(Number((await db.one<{ n: string }>("select count(*) as n from ops.payments")).n)).toBe(TIMES);
    // Fifty payments at one frozen instant: with the old three random characters two of them shared an id about
    // once in forty runs (payments_pkey, answered SERVER_ERROR), which is what failed this test on the staging
    // run of Dec 6. A payment's id now ends in ten, as its items', a handover's and a bonus's already did.
    const ids = (await db.query<{ payment_id: string }>("select payment_id from ops.payments")).map((r) => r.payment_id);
    expect(ids.filter((id) => !/^P_\d{8}_\d{6}_[0-9a-z]{10}$/.test(id))).toEqual([]);
  }, 120_000);

  it(`with a correction of another of their days: ${TIMES} times, both ok`, async () => {
    const sessionId = await cleosDay();
    const admin = await tokenOf("S_001");
    const bad = await race(
      (i) => call("rpcCorrectTillSession", [admin, correction(sessionId, i)]),
      (i) =>
        call("rpcCorrectAttendance", [
          admin,
          { staffId: "S_003", date: OTHER, status: "worked", scheduledStart: "09:00", scheduledEnd: "15:00", actualStart: `${OTHER}T09:00:00-04:00`, actualEnd: `${OTHER}T${i % 2 ? "15" : "14"}:00:00-04:00`, reason: "Forgot to close the shift" },
        ]),
    );
    expect(bad).toEqual([]);
  }, 120_000);

  it(`with a handover void: ${TIMES} times, both ok`, async () => {
    const sessionId = await cleosDay();
    const admin = await tokenOf("S_001");
    const ids: string[] = [];
    for (let i = 0; i < TIMES; i++) {
      const h = await ok("rpcRecordCashHandover", [admin, { fromStaffId: "S_003", amount: 1, method: "cash", notes: "A dollar at a time" }]);
      ids.push(h.handoverId ?? h.handover?.handoverId);
    }
    const bad = await race(
      (i) => call("rpcCorrectTillSession", [admin, correction(sessionId, i)]),
      (i) => call("rpcVoidCashHandover", [admin, ids[i]]),
    );
    expect(bad).toEqual([]);
    expect(Number((await db.one<{ n: string }>("select count(*) as n from ops.cash_handovers where status = 'voided'")).n)).toBe(TIMES);
  }, 120_000);
});

describe("the order is written once in the code", () => {
  it("db/tx.ts states it, and the till correction locks the staff row before the session", () => {
    const tx = readFileSync(new URL("../src/db/tx.ts", import.meta.url), "utf8");
    expect(tx).toContain("LOCK ORDER");
    const src = readFileSync(new URL("../src/modules/till-corrections.ts", import.meta.url), "utf8");
    const body = src.slice(src.indexOf("export async function correct("));
    expect(body.indexOf('lockRow(db, "staff"')).toBeGreaterThan(-1);
    expect(body.indexOf('lockRow(db, "staff"')).toBeLessThan(body.indexOf('lockRow(db, "till_sessions"'));
  });
});
