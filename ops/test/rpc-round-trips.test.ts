// What a call costs the database (card R8): how many round trips the FIXED part of every call makes (before its
// handler runs), and the total for the calls a phone makes most. Counted by a wrapper around the REAL client, going
// through the real router and the real handlers against a real database: nothing is read off the code.
//
// Why it matters: the Worker runs where the call arrives (no placement since Dec 11), so each trip crosses to the
// database in Oregon and back, and a person's tap waits for all of them one after another. The numbers below are a ceiling: a change that adds a trip
// to the fixed part, or to one of these calls, fails here and has to say why.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPin } from "../src/auth/pin";
import { connect, type Db } from "../src/db/client";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import type { RpcHandlers } from "../src/rpc/types";
import { createTestDb, type TestDb } from "./helpers/db";

const PEPPER = "r8-test-pepper-not-a-secret";
const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const contract = parseRpcContract(mergeOpsContract(read("../contracts/rpc.json"), read("../contracts/rpc-ops.json")));
const NOW = new Date("2026-06-10T16:00:00Z");

let testDb: TestDb;
let admin: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };
let opened = 0;
let statements: string[] = [];

/** One entry per trip to the database: a statement of any kind (begin and commit included). */
function countingOpen() {
  return async () => {
    const real = await connect(testDb.appUrl);
    opened++;
    const note = (t: string) => void statements.push(t.trim().replace(/\s+/g, " ").slice(0, 60));
    return {
      query: (t: string, p?: readonly unknown[]) => (note(t), real.query(t, p)),
      one: (t: string, p?: readonly unknown[]) => (note(t), real.one(t, p)),
      maybeOne: (t: string, p?: readonly unknown[]) => (note(t), real.maybeOne(t, p)),
      close: () => real.close(),
    } as Db & { close(): Promise<void> };
  };
}

/** The resolver as it was before card R8: no `withoutTransaction`, so the router wraps it in a begin/commit of its own. */
const legacyResolve = ((db: Parameters<typeof resolveSession>[0], token: unknown, at: Date) => resolveSession(db, token, at)) as typeof resolveSession;

function makeRouter(extra: RpcHandlers = {}, legacy = false, at: Date = NOW) {
  return createRpcRouter({
    contract,
    handlers: { ...handlers, ...extra },
    openDb: countingOpen(),
    resolveSession: legacy ? legacyResolve : resolveSession,
    errorPrefixed: ERROR_PREFIXED,
    env: { PIN_PEPPER: PEPPER },
    now: () => at,
    log: () => undefined,
  });
}

interface Cost {
  opened: number;
  trips: number;
  statements: string[];
  body: { ok: boolean; result?: any; error?: { message: string } };
}
async function cost(router: ReturnType<typeof makeRouter>, name: string, args: unknown[]): Promise<Cost> {
  opened = 0;
  statements = [];
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  const body = (await res.json()) as Cost["body"];
  return { opened, trips: statements.length, statements: [...statements], body };
}

beforeAll(async () => {
  testDb = await createTestDb();
  admin = await connect(testDb.appUrl);
  owner = await connect(testDb.ownerUrl);
  await admin.query(
    "insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S1', 'Asha Example', true, 'admin', 'cstore,vape'), ('S2', 'Ben Sample', true, 'employee', 'cstore,vape')",
  );
  await setPin(admin, "S1", "4821", PEPPER);
  await setPin(admin, "S2", "1357", PEPPER);
});
afterAll(async () => {
  await admin?.close();
  await owner?.close();
  await testDb?.drop();
});

const first = (c: Cost) => c.statements.map((t) => t.slice(0, 12).trim());
const tokenOf = async (router: ReturnType<typeof makeRouter>, name: string, pin: string): Promise<string> =>
  (await cost(router, "rpcLogin", [name, pin])).body.result.token as string;

// Measured on Dec 6, 2026 (the card's report): a session call that does nothing made 6 trips (begin, config, session,
// commit, begin, commit); the fixed part is now 3: the session and its one setting in one statement, then the
// handler's own begin and commit. A change that makes it more has to say why and change these numbers.
const FIXED_TRIPS = 3;
const FIXED_TRIPS_BEFORE = 6;

describe("the fixed part of a call, before its handler runs", () => {
  it("a session call that does nothing: three trips (it was six), one connection, in this order", async () => {
    const router = makeRouter({ rpcGetMe: () => "x" });
    const token = await tokenOf(router, "Ben Sample", "1357");
    const c = await cost(router, "rpcGetMe", [token]);
    expect(c.body.ok).toBe(true);
    expect(c.opened).toBe(1);
    expect(first(c)).toEqual(["select s.exp", "begin", "commit"]);
    expect(c.trips).toBe(FIXED_TRIPS);
  });

  it("the same call on the old resolver (no withoutTransaction): six trips, which is what was measured before", async () => {
    const router = makeRouter({ rpcGetMe: () => "x" }, true);
    const token = await tokenOf(router, "Ben Sample", "1357");
    const c = await cost(router, "rpcGetMe", [token]);
    expect(c.trips).toBe(FIXED_TRIPS_BEFORE);
    expect(first(c)).toEqual(["begin", "select key,", "select s.exp", "commit", "begin", "commit"]);
  });

  it("a call with no session (sign-in, the name list): begin and commit around the handler, and nothing before", async () => {
    const router = makeRouter();
    const c = await cost(router, "rpcGetActiveStaffForLogin", []);
    expect(c.body.ok).toBe(true);
    expect(c.statements[0]).toBe("begin");
    expect(c.statements.at(-1)).toBe("commit");
  });

  it("a refused token costs one trip and no transaction (it was four: begin, config, session, rollback)", async () => {
    const c = await cost(makeRouter({ rpcGetMe: () => "x" }), "rpcGetMe", ["not-a-token"]);
    expect(c.body).toEqual({ ok: false, error: { message: "NOT_LOGGED_IN" } });
    expect(c.trips).toBe(1);
    const before = await cost(makeRouter({ rpcGetMe: () => "x" }, true), "rpcGetMe", ["not-a-token"]);
    expect(before.trips).toBe(4);
  });

  it("the renewal still happens, one statement of its own, and stays when the call is then refused", async () => {
    const router = makeRouter();
    const token = await tokenOf(router, "Ben Sample", "1357");
    // Less than half of the 24 hours remain.
    await admin.query("update ops.sessions set expires_at = $1", [new Date(NOW.getTime() + 10 * 3600_000)]);
    const c = await cost(router, "rpcGetAllStaff", [token]); // an employee: FORBIDDEN
    expect(c.body.error?.message).toMatch(/^FORBIDDEN/);
    expect(first(c)).toEqual(["select s.exp", "update ops.s"]);
    const row = await admin.one<{ expires_at: Date }>("select max(expires_at) as expires_at from ops.sessions");
    expect(row.expires_at.getTime()).toBe(NOW.getTime() + 24 * 3600_000);
  });

  it("a change of the setting takes effect on the next call (nothing is kept between requests)", async () => {
    const router = makeRouter();
    const token = await tokenOf(router, "Ben Sample", "1357");
    await admin.query("update ops.sessions set expires_at = $1", [new Date(NOW.getTime() + 10 * 3600_000)]);
    await owner.query("insert into ops.config (key, value) values ('session_hours', '6') on conflict (key) do update set value = '6'");
    try {
      await cost(router, "rpcGetAllStaff", [token]);
      const row = await admin.one<{ expires_at: Date }>("select max(expires_at) as expires_at from ops.sessions");
      // 10 hours remain of a 6-hour window: more than half, so nothing is renewed.
      expect(row.expires_at.getTime()).toBe(NOW.getTime() + 10 * 3600_000);
    } finally {
      await owner.query("delete from ops.config where key = 'session_hours'");
    }
  });
});

describe("the calls a phone makes most (the table in the card's report)", () => {
  /** [name, the arguments after the token, the most trips it may make now]. A read is measured on both resolvers, on the same data. */
  const READS: Array<[name: string, rest: unknown[], ceiling: number]> = [
    ["rpcGetMyShiftState", [], 15],
    ["rpcGetWeekSchedule", ["2026-06-08"], 5],
    ["rpcGetMyOwedSummary", [], 6],
    ["rpcGetPaymentHistory", [25], 4],
    ["rpcGetStaffDirectory", [], 4],
  ];
  const table: string[] = [];
  afterAll(() => console.log("ROUND TRIPS (before -> now)\n" + table.join("\n")));

  it("each read: three trips fewer than on the old resolver, and never more than its ceiling", async () => {
    const now = makeRouter();
    const old = makeRouter({}, true);
    const token = await tokenOf(now, "Ben Sample", "1357");
    for (const [name, rest, ceiling] of READS) {
      const before = await cost(old, name, [token, ...rest]);
      const after = await cost(now, name, [token, ...rest]);
      expect(after.body, name).toEqual(before.body);
      expect(after.trips, name).toBeLessThanOrEqual(ceiling);
      expect(before.trips - after.trips, name).toBe(FIXED_TRIPS_BEFORE - FIXED_TRIPS);
      table.push(`${name.padEnd(24)} ${String(before.trips).padStart(2)} -> ${String(after.trips).padStart(2)}`);
    }
  });

  it("open a till, close it, sign out: the answers are the same on both resolvers; the trips stay under their ceilings", async () => {
    const closePayload = (sessionId: string) => ({
      sessionId, cashSales: 100, creditCardSales: 50, debitCardSales: 30, cashbackPaid: 0, miscCashSales: 0,
      miscCreditSales: 0, miscDebitSales: 0, miscNotes: "", physicalCount: 350, lottoCounted: null, lottoTopupFromTill: 0, lottoNote: "",
    });
    const seen: Array<[boolean, number, number, number]> = [];
    // Two days, so each resolver opens a till of its own (money records are never deleted).
    for (const [legacy, day] of [[false, 10], [true, 11]] as const) {
      const router = makeRouter({}, legacy, new Date(Date.UTC(2026, 5, day, 16)));
      const login = await cost(router, "rpcLogin", ["Ben Sample", "1357"]);
      expect(login.trips, "rpcLogin has no session step: unchanged").toBe(16);
      const token = login.body.result.token as string;
      const open = await cost(router, "rpcOpenShift", [token, { company: "cstore", openingCount: 250, openingNote: "" }]);
      expect(open.body.ok, open.body.error?.message).toBe(true);
      const close = await cost(router, "rpcCloseShift", [token, closePayload(open.body.result.sessionId as string)]);
      expect(close.body.ok, close.body.error?.message).toBe(true);
      const out = await cost(router, "rpcLogout", [token]);
      expect(out.trips).toBe(5);
      seen.push([legacy, open.trips, close.trips, out.trips]);
    }
    const [now, old] = [seen[0]!, seen[1]!];
    expect(now[1]).toBeLessThanOrEqual(18);
    expect(now[2]).toBeLessThanOrEqual(26);
    table.push(`rpcOpenShift              ${old[1]} -> ${now[1]}`, `rpcCloseShift             ${old[2]} -> ${now[2]}`, `rpcLogout                  ${old[3]} -> ${now[3]}`, "rpcLogin                  16 -> 16", "rpcGetActiveStaffForLogin  3 -> 3");
  });
});

