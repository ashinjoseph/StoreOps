// Card D1 of per-person access (docs/plans/2026-12-access-per-person.md; the owner's answer 3, Dec 12): an
// assistant key is not a user of its own; it can do only what its person is ticked for (within its own right),
// read on every call, so a tick taken away applies on the key's next call. Invented people.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeKey, makeWorld, sdkClient, setDoor, textOf, type McpWorld } from "./helpers/mcp";

let w: McpWorld;
const NOW = new Date("2026-12-12T15:00:00.000Z");
const MANAGER = "S_002";
const PAYROLL = "S_004";

beforeAll(async () => {
  w = await makeWorld(NOW);
});
afterAll(async () => {
  await w?.close();
});
beforeEach(async () => {
  w.clock.now = NOW;
  for (const t of ["assistant_calls", "staff_access", "audit_log"]) await w.owner.query(`delete from ops.${t}`);
  await w.owner.query("update ops.staff set role = 'manager' where staff_id = $1", [MANAGER]);
  await w.owner.query("update ops.staff set role = 'payroll_admin' where staff_id = $1", [PAYROLL]);
  await setDoor(w, true);
});
const give = (staffId: string, ability: string) => w.owner.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at) values ($1, $2, 'S_001', $3)", [staffId, ability, NOW]);
const takeAway = (staffId: string, ability: string) =>
  w.owner.query("update ops.staff_access set revoked_by = 'S_001', revoked_at = $3 where staff_id = $1 and ability = $2 and revoked_at is null", [staffId, ability, NOW]);

describe("a key follows its person's ticks", () => {
  it("a manager's key loses the price tools on its next call once Check a price is taken away; a call to one is refused in plain words", async () => {
    await give(MANAGER, "prices");
    await give(MANAGER, "receipts.view");
    const { key } = await makeKey(w, { staffId: MANAGER, right: "propose" });
    const c = await sdkClient(w, key);
    expect((await c.listTools()).tools.map((t) => t.name)).toContain("check_price");
    await takeAway(MANAGER, "prices");
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).not.toContain("check_price");
    expect(names).toContain("receipts_on_file");
    const r = await c.callTool({ name: "check_price", arguments: { product_id: "bp" + "0".repeat(20), price: "1.00" } });
    expect([r.isError, textOf(r)]).toEqual([true, expect.stringMatching(/^check_price answers what the app shows only to some people, and Bram Hale cannot see it in the app, so this key cannot/)]);
    await c.close();
  });

  it("a payroll admin given Check a price: their key gets the price tools", async () => {
    const { key } = await makeKey(w, { staffId: PAYROLL, right: "read" });
    const c = await sdkClient(w, key);
    expect((await c.listTools()).tools.map((t) => t.name)).not.toContain("check_price");
    await give(PAYROLL, "prices");
    expect((await c.listTools()).tools.map((t) => t.name)).toContain("check_price");
    await c.close();
  });
});
