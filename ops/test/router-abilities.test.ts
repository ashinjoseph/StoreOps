// Card B1 of per-person access (docs/plans/2026-12-access-per-person.md): the router lets a call through when the
// person holds the ability the call needs (ops/contracts/rpc-access.json), not by their role. On day one the two
// give the same answers (test/abilities.test.ts proves it; the comparison with the old app stays green); a tick
// given or taken away changes the answer at once. Real router, ops_app's connection, invented people.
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
const NOW = new Date("2026-12-12T16:00:00Z");
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const TOKENS: Record<string, string> = {};

async function call(name: string, who: string, input?: unknown): Promise<{ ok: boolean; result?: any; message?: string }> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => NOW, log: () => undefined });
  const args = input === undefined ? [TOKENS[who]] : [TOKENS[who], input];
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  const body = (await res.json()) as any;
  return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
}
const give = (staffId: string, ability: string) => owner.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at) values ($1, $2, 'S_001', $3)", [staffId, ability, NOW]);
const takeAway = (staffId: string, ability: string) =>
  owner.query("update ops.staff_access set revoked_by = 'S_001', revoked_at = $3 where staff_id = $1 and ability = $2 and revoked_at is null", [staffId, ability, NOW]);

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
  for (const t of ["staff_access", "sessions", "staff"]) await owner.query(`delete from ops.${t}`);
  for (const [id, name, role] of [["S_001", "Ada Quill", "admin"], ["S_002", "Bram Hale", "manager"], ["S_003", "Cleo Marsh", "employee"], ["S_006", "Ezra Pell", "payroll_admin"]] as const) {
    await owner.query("insert into ops.staff (staff_id, name, active, role, access_label, companies_authorized) values ($1, $2, true, $3, $3, 'cstore,vape')", [id, name, role]);
    TOKENS[id] = (await createSession(db, id, Config.fromRows([]), NOW)).token;
  }
});

describe("the router decides by ticks", () => {
  it("day one (nobody ticked): the answers of the roles, in the same words", async () => {
    expect((await call("rpcGetSettings", "S_001")).ok).toBe(true);
    expect(await call("rpcGetSettings", "S_003")).toEqual({ ok: false, message: "FORBIDDEN: requires admin, got employee" });
    expect(await call("rpcGetPayrollOverview", "S_002")).toEqual({ ok: false, message: "rpcGetPayrollOverview: FORBIDDEN: requires admin or payroll_admin, got manager" }); // an old-app call: its name first, as the old app said
  });

  it("a manager given Pay opens payroll; a payroll admin given Deliveries opens the deliveries", async () => {
    await give("S_002", "pay");
    const pv = await call("rpcGetPayrollOverview", "S_002"); expect(pv.ok, pv.message).toBe(true);
    await give("S_006", "deliveries");
    const dv = await call("rpcGetDeliveries", "S_006", {}); expect(dv.ok, dv.message).toBe(true);
  });

  it("an admin whose Settings tick was taken away is refused, in words that name the tick", async () => {
    for (const a of ["settings", "access", "audit"]) await give("S_001", a);
    await takeAway("S_001", "settings");
    expect(await call("rpcGetSettings", "S_001")).toEqual({ ok: false, message: "FORBIDDEN: Ada Quill does not hold \"Settings, the till link, the report link, backups\" (an admin gives it on the Access screen)." });
    expect((await call("rpcGetAuditLog", "S_001", {})).ok).toBe(true);
  });

  it("a manager whose Deliveries tick was taken away is refused the deliveries; the rest of a manager's day is unchanged", async () => {
    await give("S_002", "deliveries");
    await give("S_002", "sales.view");
    await takeAway("S_002", "deliveries");
    expect((await call("rpcGetDeliveries", "S_002", {})).message).toMatch(/^FORBIDDEN: Bram Hale does not hold "See the day's deliveries and mark them"/);
    const sd = await call("rpcGetSalesDashboard", "S_002", { startDate: "2026-12-01", endDate: "2026-12-12" }); expect(sd.ok, sd.message).toBe(true);
  });

  it("a call open to anyone signed in stays open, ticks or none", async () => {
    await give("S_003", "deliveries");
    await takeAway("S_003", "deliveries");
    expect((await call("rpcGetMyShiftState", "S_003")).ok).toBe(true);
  });
});
