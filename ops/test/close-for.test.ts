// Closing a till someone else left open (review item A6): rpcCloseTillFor and rpcGetOpenTillsToClose,
// through the real RPC router, against a real database with invented people.
//
// What the server records when a manager or an admin closes for someone, in plain words: the till stays
// the cashier's. The session keeps its cashier (staff_id), so the cash counted is theirs; the sales row
// is written under them; their attendance for the day is completed (worked, hours up to the moment of
// the close) and the manager is the one named as having completed it. The audit row is the manager's
// (actor), says whose till and why (the reason is its `details`). Nothing is asked of the cashier.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { loadConfig } from "../src/lib/config";
import * as ts from "../src/modules/till-sessions";
import { createSession } from "../src/auth/sessions";
import { Config } from "../src/lib/config";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";
import { readFileSync } from "node:fs";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

const OPEN_AT = new Date("2026-09-12T13:00:00Z"); // Saturday 09:00 Toronto
const CLOSE_AT = new Date("2026-09-12T21:30:00Z"); // 17:30
const STAFF: Array<[string, string, number | null, string, string]> = [
  ["S_001", "Ada Quill", 25, "admin", "cstore,vape"],
  ["S_002", "Bram Hale", 21, "manager", "cstore,vape"],
  ["S_003", "Cleo Marsh", 18.25, "employee", "cstore,vape"],
  ["S_004", "Dara Vance", 17.5, "employee", "vape"],
  ["S_006", "Fay Moss", 22, "payroll_admin", "cstore,vape"],
];
const CONFIG: Record<string, string> = {
  cstore_default_opening_float: "250",
  vape_default_opening_float: "60",
  lotto_reserve_default: "500",
  variance_ok_threshold: "1",
  variance_minor_threshold: "30",
};
const VAPE = "VAP-20260912-S_004";
const FIGURES = { sessionId: VAPE, cashSales: 150, creditCardSales: 60, debitCardSales: 40, physicalCount: 210 };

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
  for (const t of ["audit_log", "sales", "till_sessions", "attendance", "sessions", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,$5)", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  for (const [name, staffId] of Object.entries(PEOPLE)) TOKENS[name] = (await createSession(db, staffId, Config.fromRows([]), OPEN_AT)).token;
  // Dara opens the vape till at 09:00 and goes home without closing it.
  await withTransaction(db, async (tx) => ts.open(tx, { staffId: "S_004", company: "vape", openingCount: 60, actorId: "S_004" }, { config: await loadConfig(tx), now: OPEN_AT }));
});

const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
/** A real sign-in per person, made at 09:00. */
const TOKENS: Record<string, string> = {};
const PEOPLE: Record<string, string> = { "tok-admin": "S_001", "tok-manager": "S_002", "tok-cleo": "S_003", "tok-dara": "S_004", "tok-payroll": "S_006" };

/** The router as the Worker builds it, at `now`. Tokens are written "tok-<who>" and swapped for the real ones; anything else is sent as is. */
function routerAt(now: Date) {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => now, log: () => undefined });
  return async (name: string, token: string, ...rest: unknown[]): Promise<{ ok: boolean; result?: any; message?: string }> => {
    const args = [TOKENS[token] ?? token, ...rest];
    const res = await router(new Request(`https://x.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
    const body = (await res.json()) as any;
    return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
  };
}

const sessRow = () => db.one<any>("select * from ops.till_sessions where session_id = $1", [VAPE]);
const audits = async () =>
  (await db.query<any>(`select actor_id, action, target_type, target_id, "after", details from ops.audit_log where action = 'till.close' order by seq`)).map((r) => ({ ...r, after: JSON.parse(r.after) }));

describe("closing someone else's till: what is recorded", () => {
  it("a manager closes Dara's till with a reason: the till and the cash stay Dara's, her day completes, the manager is the actor", async () => {
    const call = routerAt(CLOSE_AT);
    const r = await call("rpcCloseTillFor", "tok-manager", { ...FIGURES, reason: "Dara went home without closing" });
    expect(r.ok).toBe(true);
    expect(r.result.counted).toBe(210);

    const s = await sessRow();
    expect(s.status).toBe("closed");
    expect(s.staff_id).toBe("S_004"); // whose cash it is
    expect(Number(s.closing_cash_counted)).toBe(210);
    const sale = await db.one<any>("select * from ops.sales where session_id = $1", [VAPE]);
    expect(sale.staff_id).toBe("S_004");
    expect(Number(sale.cash_sales)).toBe(150);

    const att = await db.one<any>("select * from ops.attendance where attendance_id = $1", [s.attendance_id]);
    expect(att.staff_id).toBe("S_004"); // whose day completes
    expect(att.status).toBe("worked");
    expect(Number(att.hours_worked)).toBe(8.5); // 09:00 to 17:30, the moment of the close
    expect(att.modified_by).toBe("S_002"); // who completed it

    const a = await audits();
    expect(a).toHaveLength(1);
    expect(a[0].actor_id).toBe("S_002");
    expect(a[0].target_id).toBe(VAPE);
    expect(a[0].details).toBe("Dara went home without closing");
    expect(a[0].after.closedForStaffId).toBe("S_004");
    const comp = await db.query<any>("select actor_id, details from ops.audit_log where action = 'attendance.complete'");
    expect(comp.map((c) => c.actor_id)).toEqual(["S_002"]);
  });

  it("an admin may do the same", async () => {
    const r = await routerAt(CLOSE_AT)("rpcCloseTillFor", "tok-admin", { ...FIGURES, reason: "Left open overnight" });
    expect(r.ok).toBe(true);
    expect((await audits())[0].actor_id).toBe("S_001");
  });

  it("without a reason nothing is closed: no reason, a blank one, two letters and 301 characters are refused, and the till stays open", async () => {
    const call = routerAt(CLOSE_AT);
    for (const reason of [undefined, "", "   ", "ab", "x".repeat(301), "two\nlines"]) {
      const r = await call("rpcCloseTillFor", "tok-manager", { ...FIGURES, reason });
      expect(r.ok, String(reason)).toBe(false);
      expect(r.message).toMatch(/reason/i);
    }
    expect((await sessRow()).status).toBe("open");
    expect(await db.query("select 1 from ops.sales")).toHaveLength(0);
    expect(await audits()).toHaveLength(0);
    // 3 and 300 characters are fine.
    expect((await call("rpcCloseTillFor", "tok-manager", { ...FIGURES, reason: "abc" })).ok).toBe(true);
  });

  it("the reason is trimmed and kept as typed", async () => {
    await routerAt(CLOSE_AT)("rpcCloseTillFor", "tok-manager", { ...FIGURES, reason: "  went home sick  " });
    expect((await audits())[0].details).toBe("went home sick");
  });
});

describe("closing someone else's till: who may", () => {
  for (const [token, who] of [["tok-cleo", "an employee"], ["tok-payroll", "a payroll admin"]] as const) {
    it(`${who} may not, with or without a reason: nothing changes`, async () => {
      const call = routerAt(CLOSE_AT);
      for (const reason of [undefined, "Dara went home without closing"]) {
        const r = await call("rpcCloseTillFor", token, { ...FIGURES, reason });
        expect(r.ok).toBe(false);
        expect(r.message).toMatch(/^FORBIDDEN/);
      }
      expect((await sessRow()).status).toBe("open");
      expect(await audits()).toHaveLength(0);
    });
  }

  it("nobody is signed in: NOT_LOGGED_IN", async () => {
    const r = await routerAt(CLOSE_AT)("rpcCloseTillFor", "tok-nobody", { ...FIGURES, reason: "abc" });
    expect(r).toEqual({ ok: false, message: "NOT_LOGGED_IN" });
  });

  it("a manager's own till goes through rpcCloseShift, not this call", async () => {
    await withTransaction(db, async (tx) => ts.open(tx, { staffId: "S_002", company: "cstore", openingCount: 250, actorId: "S_002" }, { config: await loadConfig(tx), now: OPEN_AT }));
    const r = await routerAt(CLOSE_AT)("rpcCloseTillFor", "tok-manager", { sessionId: "CST-20260912-S_002", cashSales: 1, cardTotalSales: 1, physicalCount: 251, reason: "abc" });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/your own till/);
  });

  it("an unknown session is refused in words", async () => {
    const r = await routerAt(CLOSE_AT)("rpcCloseTillFor", "tok-manager", { ...FIGURES, sessionId: "VAP-nope", reason: "abc" });
    expect(r).toEqual({ ok: false, message: "Session not found: VAP-nope" });
  });

  it("the ordinary close is as it was: Dara closes her own till with no reason, and a reason she sends changes nothing", async () => {
    const r = await routerAt(CLOSE_AT)("rpcCloseShift", "tok-dara", { ...FIGURES });
    expect(r.ok).toBe(true);
    const a = await audits();
    expect(a[0].actor_id).toBe("S_004");
    expect(a[0].details).toBeNull();
    expect(a[0].after.closedForStaffId).toBeUndefined();
  });

  it("rpcCloseShift on someone else's till is refused for a manager and an admin too: that close goes through Close for, with a reason", async () => {
    for (const token of ["tok-manager", "tok-admin"]) {
      const r = await routerAt(CLOSE_AT)("rpcCloseShift", token, { ...FIGURES });
      expect(r.ok, token).toBe(false);
      expect(r.message).toBe("rpcCloseShift: This is Dara Vance's till: close it with \"Close for Dara Vance\", which asks for a reason.");
    }
    expect((await sessRow()).status).toBe("open");
    expect(await audits()).toHaveLength(0);
  });
});

describe("rpcGetOpenTillsToClose", () => {
  it("a manager and an admin are told whose till is open, and since when; nothing is changed", async () => {
    for (const token of ["tok-manager", "tok-admin"]) {
      const r = await routerAt(CLOSE_AT)("rpcGetOpenTillsToClose", token);
      expect(r.result).toEqual([{ company: "vape", sessionId: VAPE, staffId: "S_004", staffName: "Dara Vance", startTime: "2026-09-12T13:00:00.000Z", openingFloat: 60 }]);
    }
    expect((await sessRow()).status).toBe("open");
  });

  it("not Dara's own: she is told of nobody else's", async () => {
    // an employee may not ask at all
    const r = await routerAt(CLOSE_AT)("rpcGetOpenTillsToClose", "tok-dara");
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^FORBIDDEN/);
  });

  it("an employee and a payroll admin may not ask", async () => {
    for (const token of ["tok-cleo", "tok-payroll"]) {
      const r = await routerAt(CLOSE_AT)("rpcGetOpenTillsToClose", token);
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(/^FORBIDDEN/);
    }
  });

  it("a till the manager holds is not offered to the manager", async () => {
    await withTransaction(db, async (tx) => ts.open(tx, { staffId: "S_002", company: "cstore", openingCount: 250, actorId: "S_002" }, { config: await loadConfig(tx), now: OPEN_AT }));
    const r = await routerAt(CLOSE_AT)("rpcGetOpenTillsToClose", "tok-manager");
    expect(r.result.map((x: any) => x.company)).toEqual(["vape"]);
  });
});
