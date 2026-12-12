// The corrections notice (the owner, Dec 12: tell the admin when a manager corrects a till). Whoever holds the
// Audit log tick reads, through the real router as ops_app, the tills and days someone else corrected since they
// last pressed Seen; Seen is an audit row; their own corrections never show; anyone without the tick is refused.
// The correction rows are written with audit.write in the shapes till-corrections.ts and
// attendance-corrections.ts write. Invented people and figures.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
import * as audit from "../src/lib/audit";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };
let now = new Date("2026-12-12T16:00:00Z");
const ENV = { PIN_PEPPER: "notices-test-pepper-not-a-secret" };
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const STAFF: Array<[string, string, string]> = [
  ["S_001", "Ada Quill", "admin"],
  ["S_002", "Bram Hale", "manager"],
  ["S_003", "Cleo Marsh", "employee"],
  ["S_006", "Ezra Pell", "payroll_admin"],
];
const TOKENS: Record<string, string> = {};

async function call(name: string, who: string, input?: unknown): Promise<{ ok: boolean; result?: any; message?: string }> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, now: () => now, log: () => undefined });
  const args = input === undefined ? [TOKENS[who]] : [TOKENS[who], input];
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  const body = (await res.json()) as any;
  return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
}

const sales = (cash: number | null, credit: number | null) => ({
  sales_id: "TS_9", session_id: "TS_9", staff_id: "S_003", company: "vape", date: "2026-12-10",
  cash_sales: cash, credit_card_sales: credit, debit_card_sales: 40, card_total_sales: null,
  misc_cash_sales: null, misc_credit_sales: null, misc_debit_sales: null, misc_card_sales: null, etransfer_sales: null,
});
const session = { session_id: "TS_9", staff_id: "S_003", company: "vape", date: "2026-12-10", status: "closed" };
async function tillCorrected(by: string, at: string, reason: string) {
  await audit.write(db, {
    actorId: by, action: "till.correct", targetType: "till_sessions", targetId: "TS_9",
    before: { session, sales: sales(100, 50) }, after: { session, sales: sales(120, 50) }, details: reason,
  }, { now: new Date(at) });
}
async function dayCorrected(by: string, at: string, reason: string) {
  await audit.write(db, {
    actorId: by, action: "attendance.correct", targetType: "attendance", targetId: "A_7",
    before: { staffId: "S_003", date: "2026-12-09", hoursWorked: 6 }, after: { staffId: "S_003", date: "2026-12-09", hoursWorked: 7.5 }, details: reason,
  }, { now: new Date(at) });
}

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
  now = new Date("2026-12-12T16:00:00Z");
  for (const t of ["audit_log", "staff_access", "sessions", "staff_change_log", "staff"]) await owner.query(`delete from ops.${t}`);
  for (const [id, name, role] of STAFF) await owner.query("insert into ops.staff (staff_id, name, active, role, access_label, companies_authorized) values ($1, $2, true, $3, $3, 'cstore,vape')", [id, name, role]);
  for (const [id] of STAFF) TOKENS[id] = (await createSession(db, id, Config.fromRows([]), now)).token;
});

describe("the corrections notice", () => {
  it("an admin sees a manager's till and day corrections, newest first, with whose, when, the reason and the figures", async () => {
    await tillCorrected("S_002", "2026-12-11T22:00:00Z", "Own till: miscounted the drawer");
    await dayCorrected("S_002", "2026-12-12T01:00:00Z", "Stayed to cover the late shift");
    const r = await call("rpcGetCorrectionNotices", "S_001");
    expect(r.ok, r.message).toBe(true);
    expect(r.result.firstLook).toBe(true);
    expect(r.result.more).toBe(false);
    expect(r.result.items).toEqual([
      expect.objectContaining({ kind: "day", byId: "S_002", byName: "Bram Hale", forName: "Cleo Marsh", date: "2026-12-09", reason: "Stayed to cover the late shift", hoursBefore: 6, hoursAfter: 7.5, totalBefore: null }),
      expect.objectContaining({ kind: "till", byName: "Bram Hale", forId: "S_003", forName: "Cleo Marsh", company: "vape", date: "2026-12-10", reason: "Own till: miscounted the drawer", totalBefore: 190, totalAfter: 210 }),
    ]);
  });

  it("the viewer's own corrections never show, and a first look covers only the last 14 days", async () => {
    await tillCorrected("S_001", "2026-12-11T22:00:00Z", "my own fix");
    await tillCorrected("S_002", "2026-11-20T22:00:00Z", "too old for a first look");
    expect((await call("rpcGetCorrectionNotices", "S_001")).result.items).toEqual([]);
  });

  it("Seen clears the notice and is one audit row by the viewer; a later correction shows again", async () => {
    await tillCorrected("S_002", "2026-12-11T22:00:00Z", "drawer");
    const seen = await call("rpcMarkCorrectionsSeen", "S_001");
    expect(seen.ok, seen.message).toBe(true);
    const rows = await db.query<any>("select actor_id, target_id from ops.audit_log where action = 'notices.seen'");
    expect(rows).toEqual([{ actor_id: "S_001", target_id: "S_001" }]);
    let r = await call("rpcGetCorrectionNotices", "S_001");
    expect(r.result).toMatchObject({ firstLook: false, items: [] });
    now = new Date("2026-12-12T18:00:00Z");
    await dayCorrected("S_002", "2026-12-12T17:00:00Z", "forgot to clock out");
    r = await call("rpcGetCorrectionNotices", "S_001");
    expect(r.result.items.map((i: any) => i.reason)).toEqual(["forgot to clock out"]);
  });

  it("a blank sales row reads as no figure, never $0", async () => {
    await audit.write(db, {
      actorId: "S_002", action: "till.correct", targetType: "till_sessions", targetId: "TS_9",
      before: { session, sales: null }, after: { session, sales: { ...sales(null, null), debit_card_sales: null } }, details: "figures cleared",
    }, { now: new Date("2026-12-11T22:00:00Z") });
    const [item] = (await call("rpcGetCorrectionNotices", "S_001")).result.items;
    expect(item).toMatchObject({ totalBefore: null, totalAfter: null });
  });

  it("anyone without the Audit log tick is refused both calls", async () => {
    for (const who of ["S_002", "S_003", "S_006"]) {
      expect((await call("rpcGetCorrectionNotices", who)).ok, who).toBe(false);
      expect((await call("rpcMarkCorrectionsSeen", who)).ok, who).toBe(false);
    }
  });
});
