// Card R9 (ADR-0039, "Changed (Dec 6, the owner)"): the database keeps its own record of every change to a
// person's role, pay rate, PIN, on/off switch and tills (ops.staff_change_log, migration 0023).
//
//   1. Through the REAL router as ops_app: each Staff-screen change leaves exactly one row, naming the acting
//      person and the right fields; a change of none of them leaves none; no row holds a PIN hash.
//   2. By hand, with the app's database login and no setting (the leaked-login case), and as the owner: the
//      change still succeeds (this card records, it does not block) and leaves a row with a blank actor and the
//      database login; then everything that would quietly undo the record is refused, with its error code.
//   3. Every INSERT or UPDATE of ops.staff in the code calls actAs first (one place each).
//   4. The tool pin:set names itself. (The import, the staging seed and the restore: their own suites,
//      import-tool, seed-staging and backup-restore.)
//   5. rpcGetStaffChangeLog: admin only; the warning count is blank-actor rows of the last 90 days only; the
//      words the page needs; a rate only for someone who may see pay.
//   6. Round trips: a read call sends no setting (the count of its statements is pinned); a staff write sends one.
//   7. The migration: twice, and onto a database at 0022 that holds staff rows, gives the same catalog, and
//      writes no row for the people already there.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPin } from "../src/auth/pin";
import { connect, type Db } from "../src/db/client";
import { DEFAULT_MIGRATIONS_DIR, migrate } from "../src/db/migrate";
import * as staffChangeLog from "../src/modules/staff-change-log";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { main as setPinTool } from "../tools/set-pin";
import { createEmptyDb, createTestDb, type TestDb } from "./helpers/db";

const OPS = fileURLToPath(new URL("..", import.meta.url));
const PEPPER = "r9-test-pepper-not-a-secret";
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);

// Invented people.
const PEOPLE: Array<[string, string, string, string, string | null]> = [
  ["S_001", "Ada Quill", "admin", "1111", null],
  ["S_002", "Bram Hale", "manager", "2222", "19.5000"],
  ["S_003", "Cleo Marsh", "employee", "3333", "17.2000"],
  ["S_004", "Dara Vance", "employee", "4444", "17.6000"],
  ["S_005", "Eli Ford", "employee", "5555", "16.5500"],
];

let testDb: TestDb;
let owner: Db & { close(): Promise<void> };
/** Every PIN hash the test has seen stored: none may appear in the log. */
const hashesSeen = new Set<string>();

/** One raw connection, as a login would use it by hand (errors keep their SQLSTATE in `code`). */
async function asLogin<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const superUrl = (db: TestDb): string => {
  const u = new URL(process.env["OPS_DB_SUPERUSER_URL"] as string);
  u.pathname = `/${db.name}`;
  return u.toString();
};

beforeAll(async () => {
  testDb = await createTestDb();
  owner = await connect(testDb.ownerUrl);
  const app = await connect(testDb.appUrl);
  try {
    for (const [id, name, role, pin, rate] of PEOPLE) {
      await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized, hourly_rate) values ($1, $2, true, $3, 'cstore,vape', $4)", [id, name, role, rate]);
      await setPin(app, id, pin, PEPPER);
    }
  } finally {
    await app.close();
  }
  for (const r of await owner.query<{ h: string }>("select pin_hash as h from ops.staff")) hashesSeen.add(r.h);
});
afterAll(async () => {
  await owner?.close();
  await testDb?.drop();
});
// Each test starts from an empty log (the owner may: the honest limit, section 2). Sessions are kept.
beforeEach(async () => {
  await owner.query("truncate ops.staff_change_log restart identity");
});

interface LogRow {
  change_id: string;
  changed_at: Date;
  staff_id: string;
  operation: string;
  fields: string[];
  role_before: string | null;
  role_after: string | null;
  active_before: boolean | null;
  active_after: boolean | null;
  hourly_rate_before: number | null;
  hourly_rate_after: number | null;
  companies_before: string | null;
  companies_after: string | null;
  pin_changed: boolean;
  db_session_user: string;
  db_current_user: string;
  txid: number;
  actor: string | null;
}
const logRows = () => owner.query<LogRow>("select l.*, l.change_id::text as change_id from ops.staff_change_log l order by l.change_id");

// ── The router ─────────────────────────────────────────────

/** Every statement the router sends, per call (one connection per call). */
const sent: string[][] = [];
const router = createRpcRouter({
  contract,
  handlers,
  openDb: async () => {
    const c = await connect(testDb.appUrl);
    const mine: string[] = [];
    sent.push(mine);
    return {
      query: <T>(t: string, p?: readonly unknown[]) => (mine.push(t), c.query<T>(t, p)),
      one: <T>(t: string, p?: readonly unknown[]) => (mine.push(t), c.one<T>(t, p)),
      maybeOne: <T>(t: string, p?: readonly unknown[]) => (mine.push(t), c.maybeOne<T>(t, p)),
      close: () => c.close(),
    };
  },
  resolveSession,
  errorPrefixed: ERROR_PREFIXED,
  env: { PIN_PEPPER: PEPPER },
  now: () => new Date(),
  log: () => undefined,
});
async function call(rpc: string, args: unknown[]): Promise<{ ok: boolean; result?: any; error?: { message?: string } }> {
  const res = await router(new Request(`https://r9.test/rpc/${rpc}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message?: string } };
}
const tokens = new Map<string, string>();
async function tokenOf(id: string): Promise<string> {
  const known = tokens.get(id);
  if (known) return known;
  const p = PEOPLE.find((x) => x[0] === id) as (typeof PEOPLE)[number];
  const r = await call("rpcLogin", [p[1], p[3]]);
  if (!r.ok) throw new Error(`sign-in of ${id}: ${JSON.stringify(r.error)}`);
  tokens.set(id, r.result.token);
  return r.result.token as string;
}
/** A person as rpcUpdateStaff takes them (it replaces every field). */
async function staffInput(staffId: string): Promise<Record<string, unknown>> {
  const s = await owner.one<any>("select staff_id, name, hourly_rate, active, role, companies_authorized, email, start_date::text as start_date, notes from ops.staff where staff_id = $1", [staffId]);
  return { staffId: s.staff_id, name: s.name, role: s.role, companies: s.companies_authorized ? String(s.companies_authorized).split(",") : [], hourlyRate: s.hourly_rate, startDate: s.start_date, email: s.email, notes: s.notes, active: s.active };
}
async function update(staffId: string, change: Record<string, unknown>): Promise<void> {
  const r = await call("rpcUpdateStaff", [await tokenOf("S_001"), { ...(await staffInput(staffId)), ...change }]);
  expect(r.error?.message, "rpcUpdateStaff").toBeUndefined();
  expect(r.ok).toBe(true);
}

// ── 1. The Staff screen, through the real router ───────────

describe("each Staff-screen change, as ops_app through the real router, leaves exactly one row naming the admin", () => {
  it("a new rate: one row, the rate's before and after, by S_001 as ops_app", async () => {
    await tokenOf("S_001");
    await update("S_005", { hourlyRate: 18.25, reason: "Annual raise" });
    const rows = await logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ staff_id: "S_005", operation: "update", fields: ["hourly_rate"], hourly_rate_before: 16.55, hourly_rate_after: 18.25, pin_changed: false, actor: "S_001", db_session_user: "ops_app", db_current_user: "ops_app" });
    // Only what changed is in `fields`; the other watched values are still recorded as they are.
    expect(rows[0]).toMatchObject({ role_before: "employee", role_after: "employee", active_before: true, active_after: true });
    expect(Number(rows[0]?.txid)).toBeGreaterThan(0);
  });

  it("a role: one row", async () => {
    await update("S_005", { role: "manager", reason: "Promoted" });
    expect(await logRows()).toMatchObject([{ staff_id: "S_005", fields: ["role"], role_before: "employee", role_after: "manager", actor: "S_001" }]);
  });

  it("the on/off switch: one row each way", async () => {
    await update("S_004", { active: false, reason: "Left for school" });
    await update("S_004", { active: true, reason: "Back for the summer" });
    expect(await logRows()).toMatchObject([
      { staff_id: "S_004", fields: ["active"], active_before: true, active_after: false, actor: "S_001" },
      { staff_id: "S_004", fields: ["active"], active_before: false, active_after: true, actor: "S_001" },
    ]);
  });

  it("the tills: one row", async () => {
    await update("S_003", { companies: ["vape"] });
    expect(await logRows()).toMatchObject([{ staff_id: "S_003", fields: ["companies_authorized"], companies_before: "cstore,vape", companies_after: "vape", actor: "S_001" }]);
  });

  it("a role and a rate in one save: one row with both", async () => {
    await update("S_002", { role: "employee", hourlyRate: 18, reason: "Stepped back" });
    expect(await logRows()).toMatchObject([{ staff_id: "S_002", fields: ["role", "hourly_rate"], role_after: "employee", hourly_rate_after: 18, actor: "S_001" }]);
    await update("S_002", { role: "manager", hourlyRate: 19.5, reason: "Back as manager" });
  });

  it("a name, an email or a note (no watched field): no row", async () => {
    await update("S_003", { name: "Cleo Marsh-Lee", email: "cleo@example.com", notes: "Prefers mornings" });
    await update("S_003", { name: "Cleo Marsh" });
    expect(await logRows()).toEqual([]);
  });

  it("a PIN set by the admin: one row that says the PIN changed, by S_001", async () => {
    const r = await call("rpcSetStaffPin", [await tokenOf("S_001"), { staffId: "S_003", pin: "3434" }]);
    expect(r.ok).toBe(true);
    hashesSeen.add((await owner.one<{ h: string }>("select pin_hash as h from ops.staff where staff_id = 'S_003'")).h);
    expect(await logRows()).toMatchObject([{ staff_id: "S_003", operation: "update", fields: ["pin"], pin_changed: true, actor: "S_001", db_session_user: "ops_app" }]);
    // And reset back (the same call): one more row.
    expect((await call("rpcSetStaffPin", [await tokenOf("S_001"), { staffId: "S_003", pin: "3333" }])).ok).toBe(true);
    hashesSeen.add((await owner.one<{ h: string }>("select pin_hash as h from ops.staff where staff_id = 'S_003'")).h);
    expect(await logRows()).toHaveLength(2);
  });

  it("a person added: one insert row with everything they were given, by the admin who added them", async () => {
    const r = await call("rpcCreateStaff", [await tokenOf("S_001"), { name: "Finn Lowe", role: "employee", companies: ["vape"], hourlyRate: 16.6, pin: "8642" }]);
    expect(r.ok).toBe(true);
    const id = r.result.staffId as string;
    hashesSeen.add((await owner.one<{ h: string }>("select pin_hash as h from ops.staff where staff_id = $1", [id])).h);
    expect(await logRows()).toMatchObject([
      { staff_id: id, operation: "insert", fields: ["role", "active", "hourly_rate", "companies_authorized", "pin"], role_before: null, role_after: "employee", active_before: null, active_after: true, hourly_rate_after: 16.6, companies_after: "vape", pin_changed: true, actor: "S_001", db_session_user: "ops_app" },
    ]);
  });

  it("a person added by a manager: named as the manager", async () => {
    const r = await call("rpcCreateStaff", [await tokenOf("S_002"), { name: "Gale Moss", role: "employee", companies: ["cstore"], pin: "9753" }]);
    expect(r.ok).toBe(true);
    hashesSeen.add((await owner.one<{ h: string }>("select pin_hash as h from ops.staff where staff_id = $1", [r.result.staffId])).h);
    expect(await logRows()).toMatchObject([{ operation: "insert", fields: ["role", "active", "companies_authorized", "pin"], actor: "S_002" }]);
  });

  it("a refused change leaves no row (it is rolled back with the call)", async () => {
    const r = await call("rpcUpdateStaff", [await tokenOf("S_001"), { ...(await staffInput("S_001")), role: "employee", reason: "Testing myself" }]);
    expect(r.ok).toBe(false);
    expect(await logRows()).toEqual([]);
  });
});

describe("no row ever holds a PIN hash", () => {
  it("every PIN hash stored in this test (old and new), its salt and its hash, as text and as bytes, appears in no column of the log", async () => {
    // Fill the log with every kind of row first (a PIN set by the admin, a PIN set by hand, a person added).
    expect((await call("rpcSetStaffPin", [await tokenOf("S_001"), { staffId: "S_004", pin: "4545" }])).ok).toBe(true);
    await asLogin(testDb.appUrl, (c) => c.query("update ops.staff set pin_hash = 'pbkdf2-sha256$100000$bWFkZXVwc2FsdA==$aGFuZG1hZGVoYXNoaGFuZG1hZGVoYXNoaGFuZG1hZGU=' where staff_id = 'S_005'"));
    expect((await call("rpcCreateStaff", [await tokenOf("S_001"), { name: "Hale Penn", role: "employee", companies: ["vape"], pin: "1357" }])).ok).toBe(true);
    for (const r of await owner.query<{ h: string }>("select pin_hash as h from ops.staff where pin_hash is not null")) hashesSeen.add(r.h);
    expect((await logRows()).filter((r) => r.pin_changed)).toHaveLength(3);
    expect(hashesSeen.size).toBeGreaterThanOrEqual(PEOPLE.length + 3);

    const needles = new Set<string>();
    for (const h of hashesSeen) {
      needles.add(h);
      const [, , salt, hash] = h.split("$") as [string, string, string, string];
      needles.add(salt);
      needles.add(hash);
      needles.add(Buffer.from(hash, "base64").toString("hex"));
      needles.add(Buffer.from(h, "utf8").toString("hex"));
    }
    // Every column of every row, as the database prints it (text, and bytea as hex).
    const cols = await owner.query<{ c: string }>("select column_name as c from information_schema.columns where table_schema = 'ops' and table_name = 'staff_change_log'");
    expect(cols.length).toBe(18);
    const all = await owner.query<{ t: string }>("select to_jsonb(l)::text as t from ops.staff_change_log l");
    expect(all.length).toBeGreaterThanOrEqual(3);
    for (const { t } of all) for (const n of needles) expect(t.includes(n), "a PIN hash, salt or hash bytes in the log").toBe(false);
    expect(cols.map((c) => c.c)).not.toContain("pin_hash");
  });
});

// ── 2. By hand ─────────────────────────────────────────────

describe("by hand with the app's login (the leaked-login case) and as the owner", () => {
  it("ops_app, no setting: making someone an admin still succeeds, and leaves a row with a blank actor and the login ops_app", async () => {
    await asLogin(testDb.appUrl, async (c) => {
      const r = await c.query("update ops.staff set role = 'admin' where staff_id = 'S_004'");
      expect(r.rowCount).toBe(1);
    });
    expect(await logRows()).toMatchObject([{ staff_id: "S_004", fields: ["role"], role_before: "employee", role_after: "admin", actor: null, db_session_user: "ops_app", db_current_user: "ops_app" }]);
    await owner.query("update ops.staff set role = 'employee' where staff_id = 'S_004'");
  });

  it("ops_app inside a transaction with no setting, and with an empty setting: blank actor", async () => {
    await asLogin(testDb.appUrl, async (c) => {
      await c.query("begin");
      await c.query("update ops.staff set hourly_rate = 99 where staff_id = 'S_003'");
      await c.query("select set_config('ops.actor', '', true)");
      await c.query("update ops.staff set hourly_rate = 17.2 where staff_id = 'S_003'");
      await c.query("commit");
    });
    expect((await logRows()).map((r) => r.actor)).toEqual([null, null]);
  });

  it("the owner by hand: a row with a blank actor and the login ops_owner", async () => {
    await owner.query("update ops.staff set active = false where staff_id = 'S_005'");
    await owner.query("update ops.staff set active = true where staff_id = 'S_005'");
    expect(await logRows()).toMatchObject([
      { fields: ["active"], actor: null, db_session_user: "ops_owner", db_current_user: "ops_owner" },
      { fields: ["active"], actor: null, db_session_user: "ops_owner" },
    ]);
  });

  it("a login that SET ROLE: both names are kept (the login, and the role it acted as)", async () => {
    await asLogin(superUrl(testDb), async (c) => {
      await c.query("set role ops_app");
      await c.query("update ops.staff set hourly_rate = 20 where staff_id = 'S_004'");
      await c.query("reset role");
      await c.query("update ops.staff set hourly_rate = 17.6 where staff_id = 'S_004'");
    });
    const su = new URL(process.env["OPS_DB_SUPERUSER_URL"] as string).username;
    expect(await logRows()).toMatchObject([
      { actor: null, db_session_user: su, db_current_user: "ops_app" },
      { actor: null, db_session_user: su, db_current_user: su },
    ]);
  });

  it("a staff row inserted by hand as ops_app: an insert row with a blank actor", async () => {
    await asLogin(testDb.appUrl, (c) => c.query("insert into ops.staff (staff_id, name, active, role, pin_hash) values ('S_HAND', 'Ivo Hand', true, 'admin', 'pbkdf2-sha256$1$c2FsdHNhbHQ=$aGFzaA==')"));
    expect(await logRows()).toMatchObject([{ staff_id: "S_HAND", operation: "insert", role_after: "admin", pin_changed: true, actor: null, db_session_user: "ops_app" }]);
    await owner.query("update ops.staff set active = false where staff_id = 'S_HAND'");
  });

  it("the setting is the app's word, not proof: the app's login can name anyone (the docs say so), but the row is still written", async () => {
    await asLogin(testDb.appUrl, async (c) => {
      await c.query("begin");
      await c.query("select set_config('ops.actor', 'S_001', true)");
      await c.query("update ops.staff set role = 'admin' where staff_id = 'S_003'");
      await c.query("update ops.staff set role = 'employee' where staff_id = 'S_003'");
      await c.query("commit");
    });
    expect(await logRows()).toMatchObject([{ actor: "S_001", db_session_user: "ops_app" }, { actor: "S_001" }]);
  });
});

describe("nothing the app's login can do quietly undoes the record", () => {
  async function refused(sql: string, code = "42501"): Promise<string> {
    return asLogin(testDb.appUrl, async (c) => {
      try {
        await c.query(sql);
      } catch (err) {
        expect((err as { code?: string }).code, sql).toBe(code);
        return `${(err as { code?: string }).code} ${(err as Error).message}`;
      }
      throw new Error(`not refused: ${sql}`);
    });
  }
  beforeEach(async () => {
    await asLogin(testDb.appUrl, (c) => c.query("update ops.staff set role = 'manager' where staff_id = 'S_004'"));
    await owner.query("update ops.staff set role = 'employee' where staff_id = 'S_004'");
  });

  it("update, delete, truncate and a direct insert on the log are each refused (42501), and the rows are still there", async () => {
    const answers = [
      await refused("update ops.staff_change_log set actor = 'S_001'"),
      await refused("delete from ops.staff_change_log"),
      await refused("truncate ops.staff_change_log"),
      await refused("insert into ops.staff_change_log (staff_id, operation, fields, pin_changed, db_session_user, db_current_user, txid) values ('S_001', 'update', '{role}', false, 'x', 'x', 1)"),
      await refused("insert into ops.staff_change_log (staff_id, operation, fields, pin_changed, db_session_user, db_current_user, txid) overriding system value values ('S_001', 'update', '{role}', false, 'x', 'x', 1)"),
    ];
    expect(answers.every((a) => a.startsWith("42501 permission denied"))).toBe(true);
    expect(await logRows()).toHaveLength(2);
  });

  it("the trigger cannot be disabled, dropped or replaced by the app's login, nor its function called or changed", async () => {
    await refused("alter table ops.staff disable trigger staff_change_log");
    await refused("alter table ops.staff disable trigger all");
    await refused("drop trigger staff_change_log on ops.staff");
    await refused("drop table ops.staff_change_log");
    await refused("select ops.staff_change_log_write()");
    await refused("create or replace function ops.staff_change_log_write() returns trigger language plpgsql as $$ begin return null; end $$");
    await refused("select nextval('ops.staff_change_log_change_id_seq')");
    await refused("set session_replication_role = replica");
    // And it still records.
    await asLogin(testDb.appUrl, (c) => c.query("update ops.staff set role = 'admin' where staff_id = 'S_004'"));
    expect(await logRows()).toHaveLength(3);
    await owner.query("update ops.staff set role = 'employee' where staff_id = 'S_004'");
  });

  it("the read-only role reads the log and changes nothing", async () => {
    expect((await asLogin(testDb.readUrl, (c) => c.query("select count(*)::int as n from ops.staff_change_log"))).rows).toEqual([{ n: 2 }]);
    await asLogin(testDb.readUrl, async (c) => {
      await expect(c.query("delete from ops.staff_change_log")).rejects.toMatchObject({ code: "42501" });
    });
  });

  it("the shape that makes it so: SECURITY DEFINER owned by ops_owner, search_path pinned, ENABLE ALWAYS, ops_app may only SELECT", async () => {
    const f = await owner.one<{ definer: boolean; owner: string; config: string[] | null; public_exec: boolean; app_exec: boolean }>(
      `select p.prosecdef as definer, pg_get_userbyid(p.proowner) as owner, p.proconfig as config,
              has_function_privilege('public', p.oid, 'execute') as public_exec, has_function_privilege('ops_app', p.oid, 'execute') as app_exec
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ops' and p.proname = 'staff_change_log_write'`,
    );
    expect(f).toEqual({ definer: true, owner: "ops_owner", config: ["search_path=pg_catalog, pg_temp"], public_exec: false, app_exec: false });
    const t = await owner.one<{ enabled: string; def: string }>("select tgenabled::text as enabled, pg_get_triggerdef(oid) as def from pg_trigger where tgname = 'staff_change_log'");
    expect(t.enabled).toBe("A");
    expect(t.def).toMatch(/AFTER INSERT OR UPDATE ON ops\.staff FOR EACH ROW EXECUTE FUNCTION (ops\.)?staff_change_log_write\(\)/);
    const privs = await owner.query<{ p: string }>("select privilege_type as p from information_schema.role_table_grants where table_schema = 'ops' and table_name = 'staff_change_log' and grantee = 'ops_app' order by 1");
    expect(privs.map((r) => r.p)).toEqual(["SELECT"]);
    const seq = await owner.one<{ u: boolean; s: boolean }>("select has_sequence_privilege('ops_app', 'ops.staff_change_log_change_id_seq', 'usage') as u, has_sequence_privilege('ops_app', 'ops.staff_change_log_change_id_seq', 'select') as s");
    expect(seq).toEqual({ u: false, s: false });
  });

  it("the honest limit: the table's owner can switch the trigger off (and a superuser can too); here inside a transaction rolled back", async () => {
    await asLogin(testDb.ownerUrl, async (c) => {
      await c.query("begin");
      await c.query("alter table ops.staff disable trigger staff_change_log");
      await c.query("update ops.staff set role = 'admin' where staff_id = 'S_004'");
      expect((await c.query("select count(*)::int as n from ops.staff_change_log")).rows).toEqual([{ n: 2 }]);
      await c.query("rollback");
    });
    expect(await owner.one<{ role: string }>("select role from ops.staff where staff_id = 'S_004'")).toEqual({ role: "employee" });
  });
});

// ── 3. One place each ──────────────────────────────────────

describe("every INSERT or UPDATE of ops.staff in the code tells the database who is acting first", () => {
  const files = (dir: string): string[] =>
    readdirSync(join(OPS, dir), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".ts"))
      .map((e) => join(e.parentPath ?? (e as unknown as { path: string }).path, e.name).slice(OPS.length));
  const STAFF_WRITE = /\b(insert\s+into|update)\s+ops\.staff\b(?!_)/gi;

  it("each one is preceded, in its own function, by actAs (or a set_config of ops.actor)", () => {
    const sites: string[] = [];
    const problems: string[] = [];
    for (const f of [...files("src"), ...files("tools")]) {
      const text = readFileSync(join(OPS, f), "utf8");
      for (const m of text.matchAll(STAFF_WRITE)) {
        const at = m.index ?? 0;
        const fnStart = Math.max(text.lastIndexOf("\nexport async function ", at), text.lastIndexOf("\nasync function ", at), text.lastIndexOf("\nfunction ", at));
        const fnName = /function\s+([A-Za-z0-9_]+)/.exec(text.slice(fnStart))?.[1] ?? "?";
        const body = text.slice(fnStart, at);
        sites.push(`${f.replace(/\\/g, "/")}#${fnName}`);
        if (!/\bactAs\(|set_config\('ops\.actor'/.test(body)) problems.push(`${f}#${fnName}: writes ops.staff without telling the database who is acting (call actAs from src/db/actor.ts first)`);
      }
    }
    expect(problems).toEqual([]);
    // The places app-updates.json names for ops.staff, plus the one insert (an add). A new one is found here.
    expect([...new Set(sites)].sort()).toEqual(["src/auth/pin.ts#setPin", "src/modules/access.ts#giveNewPerson", "src/modules/access.ts#labelFollowsRole", "src/modules/access.ts#setLabel", "src/modules/staff-admin.ts#create", "src/modules/staff-admin.ts#update"]);
  });

  it("setPin given an actor outside a transaction is refused (the setting would end with its statement)", async () => {
    const plain = await connect(testDb.appUrl);
    try {
      await expect(setPin(plain, "S_003", "3333", PEPPER, { actorId: "S_001" })).rejects.toThrow(/inside withTransaction/);
    } finally {
      await plain.close();
    }
  });
});

// ── 4. The tool pin:set ────────────────────────────────────

describe("the tool pin:set", () => {
  it("still works, and the row names the tool, as ops_app", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await setPinTool(["S_003", "3333"], { OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: PEPPER }, { out: (l) => out.push(l), err: (l) => err.push(l) });
    expect([code, out, err]).toEqual([0, ["this database says it is: not marked", "PIN set for S_003"], []]);
    hashesSeen.add((await owner.one<{ h: string }>("select pin_hash as h from ops.staff where staff_id = 'S_003'")).h);
    expect(await logRows()).toMatchObject([{ staff_id: "S_003", fields: ["pin"], actor: "tool:pin:set", db_session_user: "ops_app" }]);
    // and its audit row is in the same transaction as before
    expect((await owner.query("select 1 from ops.audit_log where action = 'staff.pin_set' and target_id = 'S_003'")).length).toBeGreaterThan(0);
  });
});

// ── 5. The call and what the page is told ──────────────────

describe("rpcGetStaffChangeLog", () => {
  beforeEach(async () => {
    // The three people as they started, then an empty log again.
    await owner.query("update ops.staff set role = 'employee', active = true, companies_authorized = 'cstore,vape', hourly_rate = case staff_id when 'S_003' then 17.2 when 'S_004' then 17.6 else 16.55 end where staff_id in ('S_003', 'S_004', 'S_005')");
    await owner.query("truncate ops.staff_change_log restart identity");
    // One app change, one tool change, two outside changes (one 100 days ago), oldest first.
    await owner.query("insert into ops.staff_change_log (changed_at, staff_id, operation, fields, role_before, role_after, active_before, active_after, pin_changed, db_session_user, db_current_user, txid, actor) values (now() - interval '100 days', 'S_004', 'update', '{role}', 'employee', 'admin', true, true, false, 'ops_app', 'ops_app', 1, null)");
    await update("S_005", { hourlyRate: 17, role: "manager", reason: "Raise and promotion" });
    await setPinTool(["S_003", "3333"], { OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: PEPPER }, { out: () => undefined, err: () => undefined });
    await asLogin(testDb.appUrl, (c) => c.query("update ops.staff set role = 'admin', companies_authorized = 'vape' where staff_id = 'S_004'"));
  });

  it("the warning count is only the blank-actor rows of the last 90 days", async () => {
    const r = await call("rpcGetStaffChangeLog", [await tokenOf("S_001"), {}]);
    expect(r.ok).toBe(true);
    expect(r.result.outsideCount).toBe(1);
    expect(r.result.outsideDays).toBe(90);
    expect(r.result.rows).toHaveLength(4);
    // an app change more does not move it; an outside one does
    await update("S_005", { role: "employee", reason: "Back" });
    expect((await call("rpcGetStaffChangeLog", [await tokenOf("S_001"), {}])).result.outsideCount).toBe(1);
    await owner.query("update ops.staff set role = 'employee', companies_authorized = 'cstore,vape' where staff_id = 'S_004'");
    expect((await call("rpcGetStaffChangeLog", [await tokenOf("S_001"), {}])).result.outsideCount).toBe(2);
  });

  it("rows newest first, with who was changed, what, and by whom in the page's terms", async () => {
    const r = await call("rpcGetStaffChangeLog", [await tokenOf("S_001"), {}]);
    const [outside, tool, app, old] = r.result.rows as staffChangeLog.ChangeRow[];
    expect(outside).toMatchObject({ staffId: "S_004", staffName: "Dara Vance", operation: "update", changes: [{ field: "role", before: "employee", after: "admin" }, { field: "tills", before: ["cstore", "vape"], after: ["vape"] }], by: { kind: "outside", actor: null, name: null, dbUser: "ops_app", dbRole: "ops_app" } });
    expect(tool).toMatchObject({ staffId: "S_003", changes: [{ field: "pin" }], by: { kind: "tool", name: "pin:set", dbUser: "ops_app" } });
    expect(app).toMatchObject({ staffId: "S_005", staffName: "Eli Ford", changes: [{ field: "role", before: "employee", after: "manager" }, { field: "hourlyRate", before: 16.55, after: 17 }], by: { kind: "app", actor: "S_001", name: "Ada Quill" } });
    expect(old?.by.kind).toBe("outside");
    expect(r.result.rows.map((x: { changeId: number }) => x.changeId)).toEqual([4, 3, 2, 1]);
    expect(typeof outside?.at).toBe("string");
    expect(JSON.stringify(r.result)).not.toMatch(/pbkdf2|pin_hash/);
  });

  it("outsideOnly, limit and before page through the log", async () => {
    const t = await tokenOf("S_001");
    const out = await call("rpcGetStaffChangeLog", [t, { outsideOnly: true }]);
    expect(out.result.rows.map((x: { changeId: number }) => x.changeId)).toEqual([4, 1]);
    const first = await call("rpcGetStaffChangeLog", [t, { limit: 3 }]);
    expect([first.result.rows.length, first.result.nextBefore]).toEqual([3, 2]);
    const next = await call("rpcGetStaffChangeLog", [t, { limit: 3, before: first.result.nextBefore }]);
    expect([next.result.rows.map((x: { changeId: number }) => x.changeId), next.result.nextBefore]).toEqual([[1], null]);
    for (const bad of [{ limit: 0 }, { limit: 101 }, { before: "x" }, [1]]) expect((await call("rpcGetStaffChangeLog", [t, bad])).ok).toBe(false);
  });

  it("admin only: a manager and an employee are refused by the router; no token is NOT_LOGGED_IN", async () => {
    for (const id of ["S_002", "S_003"]) {
      const r = await call("rpcGetStaffChangeLog", [await tokenOf(id), {}]);
      expect(r.ok, id).toBe(false);
      expect(r.error?.message, id).toMatch(/^FORBIDDEN: requires admin, got (manager|employee)$/);
    }
    expect((await call("rpcGetStaffChangeLog", ["nope", {}])).error?.message).toBe("NOT_LOGGED_IN");
    expect(contract.get("rpcGetStaffChangeLog")).toMatchObject({ roles: ["admin"], needs_session: true, migrate: true });
  });

  it("a rate is shown only to someone who may see pay (the module, asked for a manager)", async () => {
    const app = await connect(testDb.appUrl);
    try {
      const asManager = await staffChangeLog.page(app, { role: "manager" }, {});
      const rate = asManager.rows.flatMap((r) => r.changes).find((c) => c.field === "hourlyRate");
      expect(rate).toEqual({ field: "hourlyRate", hidden: true });
      expect(JSON.stringify(asManager)).not.toContain("16.55");
      const asAdmin = await staffChangeLog.page(app, { role: "admin" }, {});
      expect(asAdmin.rows.flatMap((r) => r.changes).find((c) => c.field === "hourlyRate")).toEqual({ field: "hourlyRate", before: 16.55, after: 17 });
    } finally {
      await app.close();
    }
  });
});

// ── 6. Round trips ─────────────────────────────────────────

describe("round trips: the setting is sent only on a staff write", () => {
  it("a read call (rpcGetAuditLog) sends no setting and exactly the statements it sent before card R9", async () => {
    const t = await tokenOf("S_001");
    sent.length = 0;
    expect((await call("rpcGetAuditLog", [t, {}])).ok).toBe(true);
    const mine = sent[0] as string[];
    expect(mine.filter((s) => s.includes("ops.actor"))).toEqual([]);
    // The session in one statement (card R8), then the page and its two lists in the handler's transaction: no setting among them.
    expect(mine.length).toBe(READ_CALL_STATEMENTS);
  });

  it("a staff write (rpcUpdateStaff) sends the setting once", async () => {
    const t = await tokenOf("S_001");
    sent.length = 0;
    await update("S_005", { hourlyRate: 17.75, reason: "Small raise" });
    const mine = sent.find((s) => s.some((x) => x.startsWith("update ops.staff"))) as string[];
    expect(mine.filter((s) => s.includes("ops.actor"))).toEqual(["select set_config('ops.actor', $1, true)"]);
    expect(mine.length).toBe(WRITE_CALL_STATEMENTS);
    void t;
  });
});
/**
 * What a read sent before card R9, unchanged by it (no statement is added to a read): 9 when R9 was written, 6
 * since card R8 made the session check one statement where it was four (begin, settings, session, commit).
 */
const READ_CALL_STATEMENTS = 6;
/** rpcUpdateStaff of a rate with no unpaid days: the 15 statements it sends without card R9 (18 before card R8), plus the one set_config. */
const WRITE_CALL_STATEMENTS = 16;

// ── 7. The migration ───────────────────────────────────────

describe("migration 0023", () => {
  const FILE = readdirSync(DEFAULT_MIGRATIONS_DIR).find((f) => f.startsWith("0023_")) as string;
  async function catalog(url: string): Promise<unknown> {
    return asLogin(url, async (c) => ({
      tables: (await c.query("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'ops' and grantee in ('ops_app', 'ops_read') order by 1, 2, 3")).rows,
      columns: (await c.query("select table_name, column_name, grantee, privilege_type from information_schema.column_privileges where table_schema = 'ops' and grantee in ('ops_app', 'ops_read') order by 1, 2, 3, 4")).rows,
      sequences: (await c.query("select c.relname, has_sequence_privilege('ops_app', c.oid, 'usage') as u from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'ops' and c.relkind = 'S' order by 1")).rows,
      triggers: (await c.query("select c.relname, t.tgname, t.tgenabled::text as e, pg_get_triggerdef(t.oid) as def from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'ops' and not t.tgisinternal order by 1, 2")).rows,
      functions: (await c.query("select p.proname, p.prosecdef, pg_get_userbyid(p.proowner) as owner, p.proconfig, md5(p.prosrc) as src, p.proacl::text as acl from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ops' order by 1")).rows,
      columnsOf: (await c.query("select column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'ops' and table_name = 'staff_change_log' order by ordinal_position")).rows,
    }));
  }

  it("applied twice, and onto a database at 0022 that holds staff rows, gives the same catalog as a fresh migration, and logs nobody already there", async () => {
    const empty = await createEmptyDb();
    const dir = mkdtempSync(join(tmpdir(), "ops-r9-"));
    try {
      for (const f of readdirSync(DEFAULT_MIGRATIONS_DIR)) if (/^00(0\d|1\d|2[0-2])_/.test(f)) copyFileSync(join(DEFAULT_MIGRATIONS_DIR, f), join(dir, f));
      expect((await migrate(empty.ownerUrl, { dir })).applied.at(-1)).toMatch(/^0022_/);
      await asLogin(empty.appUrl, async (c) => {
        await c.query("insert into ops.staff (staff_id, name, active, role, hourly_rate, pin_hash) values ('S_001', 'Ada Quill', true, 'admin', 20, 'pbkdf2-sha256$1$c2FsdA==$aGFzaA=='), ('S_002', 'Bram Hale', true, 'employee', null, null)");
        await c.query("update ops.staff set role = 'manager' where staff_id = 'S_002'");
      });
      const done = await migrate(empty.ownerUrl);
      expect(done.applied[0]).toBe(FILE.slice(0, -4));
      const fresh = await catalog(testDb.ownerUrl);
      expect(await catalog(empty.ownerUrl)).toEqual(fresh);
      expect(await asLogin(empty.ownerUrl, async (c) => (await c.query("select count(*)::int as n from ops.staff_change_log")).rows)).toEqual([{ n: 0 }]);
      // Twice: the same file again, as the owner, changes nothing.
      await asLogin(empty.ownerUrl, (c) => c.query(readFileSync(join(DEFAULT_MIGRATIONS_DIR, FILE), "utf8")));
      expect(await catalog(empty.ownerUrl)).toEqual(fresh);
      // And from here it records.
      await asLogin(empty.appUrl, (c) => c.query("update ops.staff set role = 'admin' where staff_id = 'S_002'"));
      expect(await asLogin(empty.ownerUrl, async (c) => (await c.query("select staff_id, fields, actor from ops.staff_change_log")).rows)).toEqual([{ staff_id: "S_002", fields: ["role"], actor: null }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await empty.drop();
    }
  }, 60_000);

  it("migrated twice from empty: the second run applies nothing and the catalog is the same", async () => {
    const empty = await createEmptyDb();
    try {
      await migrate(empty.ownerUrl);
      const first = await catalog(empty.ownerUrl);
      expect((await migrate(empty.ownerUrl)).applied).toEqual([]);
      expect(await catalog(empty.ownerUrl)).toEqual(first);
      expect(first).toEqual(await catalog(testDb.ownerUrl));
    } finally {
      await empty.drop();
    }
  }, 60_000);
});
