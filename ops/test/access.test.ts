// Card B3 of per-person access (docs/plans/2026-12-access-per-person.md; the owner's answers, Dec 12): read and
// change a person's ticks and label, add and change labels, with the rails; a new person gets their label's
// ticks; a role changed on the Staff screen moves the label, never the ticks. Calls go through the real router
// on ops_app's connection; the rails that a manager holding Access would meet are checked on the module (until
// card B1 the router lets only an admin call these). Invented people.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DAY_ONE } from "../src/auth/abilities";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import * as access from "../src/modules/access";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };
const NOW = new Date("2026-12-12T16:00:00Z");
const ENV = { PIN_PEPPER: "access-test-pepper-not-a-secret" };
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
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, now: () => NOW, log: () => undefined });
  const args = input === undefined ? [TOKENS[who]] : [TOKENS[who], input];
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  const body = (await res.json()) as any;
  return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
}
const ticks = async (staffId: string) => (await db.query<{ ability: string }>("select ability from ops.staff_access where staff_id = $1 and revoked_at is null order by ability", [staffId])).map((r) => r.ability);
const rowsOf = (staffId: string) => db.query<any>("select ability, granted_by, grant_reason, revoked_by, revoke_reason from ops.staff_access where staff_id = $1 order by access_id", [staffId]);
const parsed = (v: unknown) => (typeof v === "string" && v !== "" ? JSON.parse(v) : v);
const audits = async (action: string) =>
  (await db.query<any>("select actor_id, target_id, \"before\", \"after\", details from ops.audit_log where action = $1 order by \"timestamp\"", [action])).map((a) => ({ ...a, before: parsed(a.before), after: parsed(a.after), details: parsed(a.details) }));
const label = async (staffId: string) => (await db.one<{ access_label: string | null }>("select access_label from ops.staff where staff_id = $1", [staffId])).access_label;
/** The module, as a person holding `abilities`, in one transaction. */
const as = <T>(staffId: string, abilities: readonly string[], fn: (tx: Db, actor: access.Actor) => Promise<T>) =>
  withTransaction(db, (tx) => fn(tx, { staffId, role: "manager", abilities }));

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
  for (const t of ["audit_log", "staff_access", "sessions", "staff_change_log", "staff"]) await owner.query(`delete from ops.${t}`);
  await owner.query("delete from ops.access_labels where built_in = false");
  for (const [role, name] of [["admin", "Admin"], ["manager", "Manager"], ["payroll_admin", "Payroll admin"], ["employee", "Employee"]] as const) {
    await owner.query("update ops.access_labels set name = $2, abilities = $3 where label_id = $1", [role, name, [...DAY_ONE[role]]]);
  }
  for (const [id, name, role] of STAFF) await owner.query("insert into ops.staff (staff_id, name, active, role, access_label, companies_authorized) values ($1, $2, true, $3, $3, 'cstore,vape')", [id, name, role]);
  for (const [id] of STAFF) TOKENS[id] = (await createSession(db, id, Config.fromRows([]), NOW)).token;
});

describe("reading", () => {
  it("an admin sees everyone with their label and ticks (never ticked: their role's), the labels and the abilities by group", async () => {
    const r = await call("rpcGetAccess", "S_001");
    expect(r.ok).toBe(true);
    const bram = r.result.people.find((p: any) => p.staffId === "S_002");
    expect(bram).toMatchObject({ name: "Bram Hale", label: "manager", abilities: [...DAY_ONE.manager].sort(), ticked: false, mayChange: true });
    expect(r.result.labels.map((l: any) => l.name)).toEqual(["Admin", "Employee", "Manager", "Payroll admin"]);
    expect(r.result.abilities.length).toBe(20);
    expect(r.result.mine).toEqual([...DAY_ONE.admin].sort());
  });

  it("anyone signed in reads their own ticks and label, and nobody else's", async () => {
    const r = await call("rpcGetMyAccess", "S_003");
    expect(r.result).toEqual({ abilities: [], label: "employee", labelName: "Employee" });
    expect((await call("rpcGetMyAccess", "S_002")).result).toEqual({ abilities: [...DAY_ONE.manager].sort(), label: "manager", labelName: "Manager" });
  });

  it("anyone else is refused (on day one, Access is an admin's)", async () => {
    for (const who of ["S_002", "S_003", "S_006"]) expect((await call("rpcGetAccess", who)).ok, who).toBe(false);
  });
});

describe("changing a person's ticks", () => {
  it("an admin gives a manager Pay: the day-one ticks are written down first, then Pay, with the reason; one audit row", async () => {
    const r = await call("rpcSetAccess", "S_001", { staffId: "S_002", abilities: [...DAY_ONE.manager, "pay"], reason: "Covers payroll in January" });
    expect(r.ok, r.message).toBe(true);
    expect(r.result).toMatchObject({ added: ["pay"], removed: [] });
    expect(await ticks("S_002")).toEqual([...DAY_ONE.manager, "pay"].sort());
    const rows = await rowsOf("S_002");
    expect(rows.filter((x) => x.granted_by === "SYSTEM").map((x) => x.ability).sort()).toEqual([...DAY_ONE.manager].sort());
    expect(rows.at(-1)).toMatchObject({ ability: "pay", granted_by: "S_001", grant_reason: "Covers payroll in January" });
    const a = await audits("access.change");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ actor_id: "S_001", target_id: "S_002", details: { reason: "Covers payroll in January", added: ["pay"], removed: [] } });
  });

  it("taking a tick away marks its row; nothing is deleted", async () => {
    await call("rpcSetAccess", "S_001", { staffId: "S_002", abilities: DAY_ONE.manager.filter((a) => a !== "deliveries"), reason: "Not driving this month" });
    expect(await ticks("S_002")).not.toContain("deliveries");
    expect((await rowsOf("S_002")).find((x) => x.ability === "deliveries")).toMatchObject({ revoked_by: "S_001", revoke_reason: "Not driving this month" });
  });

  it("refused in words, nothing written: no reason; an unknown ability; your own Access; nobody left holding Settings", async () => {
    const refused = async (input: unknown, re: RegExp) => {
      const r = await call("rpcSetAccess", "S_001", input);
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(re);
    };
    await refused({ staffId: "S_002", abilities: [...DAY_ONE.manager, "pay"] }, /Say why: 3 to 300 characters/);
    await refused({ staffId: "S_002", abilities: ["pay everyone"], reason: "Because" }, /Unknown ability: pay everyone/);
    await refused({ staffId: "S_001", abilities: DAY_ONE.admin.filter((a) => a !== "access"), reason: "Tidying up" }, /cannot take away your own Access/);
    await refused({ staffId: "S_001", abilities: DAY_ONE.admin.filter((a) => a !== "settings"), reason: "Tidying up" }, /Nobody would hold Settings, the till link, the report link, backups: at least one active person must/);
    expect(await db.query("select 1 from ops.staff_access")).toEqual([]);
    expect(await audits("access.change")).toEqual([]);
  });

  it("the rails a person holding Access but not everything meets: only what they hold, never someone who holds more", async () => {
    const bram = [...DAY_ONE.manager, "access"];
    await expect(as("S_002", bram, (tx, a) => access.setTicks(tx, a, { staffId: "S_003", abilities: ["pay"], reason: "Helps with pay" }, NOW))).rejects.toThrow(
      "You can give or take away only what you hold: See and pay everyone's wages and bonuses, undo a payment.",
    );
    await expect(as("S_002", bram, (tx, a) => access.setTicks(tx, a, { staffId: "S_001", abilities: [], reason: "Because" }, NOW))).rejects.toThrow(/^Ada Quill holds what you do not \(/);
    const ok = await as("S_002", bram, (tx, a) => access.setTicks(tx, a, { staffId: "S_003", abilities: ["deliveries"], reason: "Drives on Fridays" }, NOW));
    expect(ok.added).toEqual(["deliveries"]);
    // Another manager holds nothing Bram lacks: Bram may change them.
    await expect(as("S_002", bram, (tx, a) => access.setTicks(tx, a, { staffId: "S_006", abilities: [], reason: "Because" }, NOW))).rejects.toThrow(/^Ezra Pell holds what you do not/);
  });
});

describe("labels", () => {
  it("an admin adds Shift lead, gives it to Cleo with its ticks; without applyTicks only the label changes", async () => {
    const add = await call("rpcSaveAccessLabel", "S_001", { name: "Shift lead", abilities: ["tills.others", "schedule.manage"], reason: "Evening lead" });
    expect(add.ok, add.message).toBe(true);
    expect(add.result).toEqual({ labelId: "shift_lead", name: "Shift lead", builtIn: false, abilities: ["schedule.manage", "tills.others"] });
    const onlyLabel = await call("rpcSetAccessLabel", "S_001", { staffId: "S_003", labelId: "shift_lead", applyTicks: false, reason: "Leads evenings" });
    expect(onlyLabel.ok, onlyLabel.message).toBe(true);
    expect([await label("S_003"), await ticks("S_003")]).toEqual(["shift_lead", []]);
    const withTicks = await call("rpcSetAccessLabel", "S_001", { staffId: "S_003", labelId: "shift_lead", applyTicks: true, reason: "Leads evenings" });
    expect(withTicks.result).toMatchObject({ added: ["schedule.manage", "tills.others"], removed: [] });
    expect(await ticks("S_003")).toEqual(["schedule.manage", "tills.others"]);
    expect((await audits("access.label")).map((a) => a.after)).toEqual([{ label: "shift_lead" }]);
  });

  it("a built-in's name stays (its ticks may change); a name used twice, or ticks the writer lacks, are refused", async () => {
    expect((await call("rpcSaveAccessLabel", "S_001", { labelId: "manager", name: "Boss", abilities: DAY_ONE.manager, reason: "Rename" })).message).toMatch(/built-in labels: its name stays/);
    const r = await call("rpcSaveAccessLabel", "S_001", { labelId: "manager", name: "Manager", abilities: [...DAY_ONE.manager, "pay"], reason: "Managers pay now" });
    expect(r.ok, r.message).toBe(true);
    expect((await call("rpcSaveAccessLabel", "S_001", { name: "manager", abilities: [], reason: "Again" })).message).toMatch(/already a label called manager/);
    await expect(as("S_002", [...DAY_ONE.manager, "access"], (tx, a) => access.saveLabel(tx, a, { name: "Payer", abilities: ["pay"], reason: "Try" }, NOW))).rejects.toThrow(/only ticks you hold/);
  });
});

describe("new people and role changes", () => {
  it("a person added as a manager gets the Manager label and its ticks from whoever added them; an employee, no ticks", async () => {
    const add = async (name: string, role: string) => {
      const r = await call("rpcCreateStaff", "S_001", { name, role, companies: ["cstore"], hourlyRate: "", startDate: "", email: "", notes: "", pin: "4826" });
      expect(r.ok, r.message).toBe(true);
      return (await db.one<{ staff_id: string }>("select staff_id from ops.staff where name = $1", [name])).staff_id;
    };
    const m = await add("Hana Park", "manager");
    expect(await label(m)).toBe("manager");
    expect(await ticks(m)).toEqual([...DAY_ONE.manager].sort());
    expect(new Set((await rowsOf(m)).map((x) => `${x.granted_by}|${x.grant_reason}`))).toEqual(new Set(["S_001|New person: the ticks of their label"]));
    const e = await add("Ivo Lane", "employee");
    expect([await label(e), await ticks(e)]).toEqual(["employee", []]);
  });

  it("a role changed on the Staff screen moves a label that was the old role; the ticks stay as they were (offered, never silent)", async () => {
    await call("rpcSetAccess", "S_001", { staffId: "S_003", abilities: ["deliveries"], reason: "Drives on Fridays" });
    const r = await call("rpcUpdateStaff", "S_001", { staffId: "S_003", name: "Cleo Marsh", role: "manager", companies: ["cstore", "vape"], hourlyRate: "", startDate: "", email: "", notes: "", active: true, applyRateFrom: "", reason: "Promoted to manager" });
    expect(r.ok, r.message).toBe(true);
    expect([await label("S_003"), await ticks("S_003")]).toEqual(["manager", ["deliveries"]]);
    // A label of the admin's own stays where it is.
    await call("rpcSaveAccessLabel", "S_001", { name: "Driver", abilities: ["deliveries"], reason: "Drivers" });
    await call("rpcSetAccessLabel", "S_001", { staffId: "S_003", labelId: "driver", applyTicks: false, reason: "Drives" });
    await call("rpcUpdateStaff", "S_001", { staffId: "S_003", name: "Cleo Marsh", role: "employee", companies: ["cstore", "vape"], hourlyRate: "", startDate: "", email: "", notes: "", active: true, applyRateFrom: "", reason: "Back to the till" });
    expect(await label("S_003")).toBe("driver");
  });
});
