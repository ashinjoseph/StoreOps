// Card A3 of per-person access (docs/plans/2026-12-access-per-person.md): a session carries its person's standing
// ticks, read in the same single statement that reads the session (card R8's budget: no extra trip). A person
// with no tick row at all (never ticked: a row put straight into the database, as tests and the Sheet import do)
// holds their role's day-one ticks, so day one stays today. Nothing decides by them yet. Invented people.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { can } from "../src/auth/abilities";
import { DAY_ONE } from "../src/auth/abilities";
import { createSession, validateSession, validateSessionOnce } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };
const NOW = new Date("2026-12-12T15:00:00Z");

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
  for (const [id, name, role] of [["S_001", "Ada Quill", "admin"], ["S_002", "Bram Hale", "manager"], ["S_003", "Cleo Marsh", "employee"]]) {
    await owner.query("insert into ops.staff (staff_id, name, active, role) values ($1, $2, true, $3)", [id, name, role]);
  }
});

const tokenFor = async (staffId: string) => (await createSession(db, staffId, Config.fromRows([]), NOW)).token;
const tick = (staffId: string, ability: string, revoked = false) =>
  owner.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at, revoked_by, revoked_at) values ($1, $2, 'S_001', $3, $4, $5)", [staffId, ability, NOW, revoked ? "S_001" : null, revoked ? NOW : null]);

describe("a session carries its person's ticks", () => {
  it("the standing ticks, sorted; a taken-away tick is not among them", async () => {
    await tick("S_002", "sales.view");
    await tick("S_002", "pay");
    await tick("S_002", "deliveries", true);
    const s = await validateSessionOnce(db, await tokenFor("S_002"), NOW);
    expect(s.abilities).toEqual(["pay", "sales.view"]);
    expect([can(s, "pay"), can(s, "deliveries"), can(s, "settings")]).toEqual([true, false, false]);
  });

  it("every tick taken away: none (not the role's)", async () => {
    await tick("S_002", "sales.view", true);
    expect((await validateSessionOnce(db, await tokenFor("S_002"), NOW)).abilities).toEqual([]);
  });

  it("a person never ticked holds their role's day-one ticks", async () => {
    expect((await validateSessionOnce(db, await tokenFor("S_002"), NOW)).abilities).toEqual([...DAY_ONE.manager].sort());
    expect((await validateSessionOnce(db, await tokenFor("S_003"), NOW)).abilities).toEqual([]);
    expect((await validateSessionOnce(db, await tokenFor("S_001"), NOW)).abilities).toEqual([...DAY_ONE.admin].sort());
  });

  it("the older validateSession says the same", async () => {
    await tick("S_003", "receipts.view");
    expect((await validateSession(db, await tokenFor("S_003"), Config.fromRows([]), NOW)).abilities).toEqual(["receipts.view"]);
  });

  it("still one statement for a session that needs no renewal", async () => {
    const token = await tokenFor("S_002");
    let n = 0;
    const counted: Db = { query: (...a: any[]) => (n++, (db.query as any)(...a)), one: (...a: any[]) => (n++, (db.one as any)(...a)), maybeOne: (...a: any[]) => (n++, (db.maybeOne as any)(...a)) } as unknown as Db;
    await validateSessionOnce(counted, token, NOW);
    expect(n).toBe(1);
  });

  it("can(): a session built without abilities (old tests, internal callers) holds its role's day-one ticks", () => {
    const s = { staffId: "S_009", name: "Test", role: "payroll_admin" as const, companiesAuthorized: [], expiresAt: 0 };
    expect([can(s, "pay"), can(s, "tills.others"), can(s, "nope")]).toEqual([true, false, false]);
  });
});
