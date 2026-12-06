// The staging seed (card P2-10b), end to end against a real local database: the tool's decisions from the
// environment (asked, not asked, an unknown value; every missing or weak setting, with no secret in any message),
// the load (the counts are the test fixture's own, every PIN is the owner's and nothing else), a second run that
// does nothing, a database that holds anything left untouched, the marker, the outward settings all off, and
// the real import refusing a seeded database. The CLI is also run once as the workflow runs it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyPin } from "../src/auth/pin";
import { connect } from "../src/db/client";
import { readContract } from "../src/import/load";
import { sheetTables } from "../src/import/run";
import type { SheetTab } from "../src/import/sheet-to-db";
import { loadConfig } from "../src/lib/config";
import * as notifier from "../src/modules/notifier";
import * as clover from "../src/modules/clover";
import { tillClientFor } from "../src/till";
import { fictionalPeople } from "../src/staging/fictional-store";
import { ALREADY, FICTIONAL, MARKER_ACTION, MARKER_LOG_ID, OUTWARD_OVERRIDES, pinProblem, seedStaging, SETTING_OVERRIDES } from "../src/staging/seed";
import { exportWorkbook } from "../tools/export-sheet";
import { main as importMain } from "../tools/import";
import { main as toolMain } from "../tools/seed-staging";
import { createTestDb, TEST_PASSWORDS, type TestDb } from "./helpers/db";
import { bootFixture, loadFixture, type BootedFixture } from "./helpers/fixture";
import { buildWorkbook, type WCell, type WSheet } from "./helpers/xlsx-write";

const PEPPER = "seed-test-pepper-0123456789-abc";
const OTHER_PEPPER = "another-pepper-0123456789-xyz";
const PIN = "583920";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const FIXTURE_CODES = ["1111", "2222", "3333", "4444", "5555"];
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const contract = readContract();
const TABLES = sheetTables(contract);
const ALL_TABLES = Object.keys(contract.tables);

let boot: BootedFixture;
const root = mkdtempSync(join(tmpdir(), "p210b-"));
const dbs: TestDb[] = [];
async function newDb(): Promise<TestDb> {
  const d = await createTestDb();
  dbs.push(d);
  return d;
}
beforeAll(() => {
  boot = bootFixture();
}, 120_000);
afterAll(async () => {
  await Promise.all(dbs.map((d) => d.drop()));
  rmSync(root, { recursive: true, force: true });
});

const envFor = (db: TestDb, extra: Record<string, string | undefined> = {}): Record<string, string | undefined> => ({
  OPS_SEED_TARGET: "staging",
  OPS_STAGING_SEED: FICTIONAL,
  OPS_DB_OWNER_URL: db.ownerUrl,
  OPS_STAGING_PIN_PEPPER: PEPPER,
  OPS_STAGING_SEED_PIN: PIN,
  GITHUB_SHA: COMMIT,
  ...extra,
});

async function seed(env: Record<string, string | undefined>): Promise<{ code: number; outcome: string; out: string; booted: number }> {
  const out: string[] = [];
  let booted = 0;
  const r = await seedStaging({
    env,
    print: (l) => out.push(l),
    boot: () => {
      booted++;
      return boot;
    },
  });
  return { ...r, out: out.join("\n"), booted };
}

async function sql(url: string, text: string, params: unknown[] = []): Promise<Record<string, any>[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as Record<string, any>[];
  } finally {
    await c.end();
  }
}
const count = async (db: TestDb, table: string): Promise<number> => ((await sql(db.ownerUrl, `select count(*)::int as n from ops."${table}"`))[0] as { n: number }).n;
/** Every table, every row, as text: the same rows give the same dump. */
async function dump(db: TestDb): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const t of ALL_TABLES) out[t] = (await sql(db.ownerUrl, `select to_jsonb(x)::text as j from ops."${t}" x`)).map((x) => x["j"] as string).sort();
  return out;
}

/** No secret, no connection detail and no person's name in what the tool printed. */
function nothingSecretIn(text: string, db?: TestDb): void {
  for (const s of [PIN, PEPPER, OTHER_PEPPER, TEST_PASSWORDS.owner, ...(db ? [db.ownerUrl, db.name] : [])]) expect(text).not.toContain(s);
  for (const p of fictionalPeople()) expect(text).not.toContain(p.name);
  for (const c of FIXTURE_CODES) expect(text).not.toContain(c);
}

// ── decided from the environment, before any connection ──────

describe("the switch: OPS_STAGING_SEED and OPS_SEED_TARGET", () => {
  const unreachable = "postgres://ops_owner:x@127.0.0.1:1/nowhere";

  it("empty or absent: says not asked for, does nothing, needs no secret and opens no connection", async () => {
    for (const v of [undefined, "", "  "]) {
      const r = await seed({ OPS_SEED_TARGET: "staging", OPS_STAGING_SEED: v, OPS_DB_OWNER_URL: unreachable });
      expect(r.code, String(v)).toBe(0);
      expect(r.outcome).toBe("not-asked");
      expect(r.out).toMatch(/not asked for/);
      expect(r.booted).toBe(0);
    }
  });

  it("any value but fictional fails in words, and there is no value that loads real data", async () => {
    const db = await newDb();
    for (const v of ["real", "Fictional", "production", "true", "yes", "1", "fictional,real", "sheet"]) {
      const r = await seed(envFor(db, { OPS_STAGING_SEED: v }));
      expect(r.code, v).toBe(1);
      expect(r.out).toMatch(/OPS_STAGING_SEED holds a value this step does not know/);
      expect(r.out).toMatch(/No value loads real data/);
      expect(r.out).not.toContain(`"${v}"`);
      expect(r.booted).toBe(0);
    }
    for (const t of TABLES) expect(await count(db, t), t).toBe(0);
  });

  it("refuses unless OPS_SEED_TARGET=staging (only the staging workflow's step sets it)", async () => {
    const db = await newDb();
    for (const target of [undefined, "", "production", "Staging", "staging "]) {
      const r = await seed(envFor(db, { OPS_SEED_TARGET: target }));
      expect(r.code, String(target)).toBe(1);
      expect(r.out).toMatch(/runs only from the staging workflow/);
      expect(r.booted).toBe(0);
    }
    for (const t of TABLES) expect(await count(db, t), t).toBe(0);
  });
});

describe("the settings: each missing or weak one is named, with the guide section, before connecting", () => {
  it("each missing secret is named, all at once, and nothing is printed of any value", async () => {
    const db = await newDb();
    for (const name of ["OPS_DB_OWNER_URL", "OPS_STAGING_PIN_PEPPER", "OPS_STAGING_SEED_PIN"]) {
      for (const empty of [undefined, ""]) {
        const r = await seed(envFor(db, { [name]: empty }));
        expect(r.code, name).toBe(1);
        expect(r.out).toContain(name);
        expect(r.out).toContain("docs/guides/hosted-deploy.md");
        expect(r.out).toMatch(/nothing was loaded/);
        nothingSecretIn(r.out, db);
      }
    }
    const none = await seed({ OPS_SEED_TARGET: "staging", OPS_STAGING_SEED: FICTIONAL });
    for (const name of ["OPS_DB_OWNER_URL", "OPS_STAGING_PIN_PEPPER", "OPS_STAGING_SEED_PIN"]) expect(none.out).toContain(name);
    for (const t of TABLES) expect(await count(db, t), t).toBe(0);
  });

  it("a pepper shorter than 16 characters is refused (the import's own rule)", async () => {
    const db = await newDb();
    const short = "short-pepper-15";
    expect(short).toHaveLength(15);
    const r = await seed(envFor(db, { OPS_STAGING_PIN_PEPPER: short }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/OPS_STAGING_PIN_PEPPER is shorter than 16 characters/);
    expect(r.out).not.toContain(short);
    expect(r.out).toContain('"Try it with the fictional store"');
  });

  it("the PIN: 6 to 8 digits, and none anyone would try first (never shown in the words)", async () => {
    const bad = ["12345", "123456789", "abcdef", "12 3456", " 583920", "583920\n", "000000", "111111", "123456", "654321", "999999", "2222222", "77777777", "234567", "3456789", "98765432", "876543", "01234567"];
    for (const pin of bad) expect(pinProblem(pin), pin).not.toBeNull();
    for (const pin of ["583920", "1029384", "73920165", "112233", "135791"]) expect(pinProblem(pin), pin).toBeNull();
    const db = await newDb();
    for (const pin of ["123456", "111111", "234567", "12345"]) {
      const r = await seed(envFor(db, { OPS_STAGING_SEED_PIN: pin }));
      expect(r.code, pin).toBe(1);
      expect(r.out).toMatch(/OPS_STAGING_SEED_PIN/);
      expect(r.out, pin).not.toContain(pin);
      expect(r.booted).toBe(0);
    }
    for (const t of TABLES) expect(await count(db, t), t).toBe(0);
  });

  it("the migrations' TLS rule: a connection string that would not check the certificate is refused before connecting", async () => {
    const db = await newDb();
    const r = await seed(envFor(db, { OPS_DB_OWNER_URL: "postgresql://ops_owner.ref:pw-MARKER@pooler.example.test:5432/postgres?sslmode=disable" }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/sslmode/);
    expect(r.out).not.toContain("pw-MARKER");
  });
});

// ── the load ─────────────────────────────────────────────────

describe("an empty database: the fictional store is loaded", () => {
  let db: TestDb;
  let first: Awaited<ReturnType<typeof seed>>;
  let direct: TestDb;

  beforeAll(async () => {
    db = await newDb();
    direct = await newDb();
    await loadFixture(direct, boot);
    first = await seed(envFor(db));
  }, 180_000);

  it("exits 0 and prints counts only: no name, no PIN, no pepper, no connection string", () => {
    expect(first.code).toBe(0);
    expect(first.outcome).toBe("seeded");
    expect(first.out).toMatch(/seed: loaded the fictional store .*: \d+ tables, \d+ rows, in one transaction/);
    expect(first.out).toMatch(/seed: 5 people, every one with the PIN in OPS_STAGING_SEED_PIN/);
    nothingSecretIn(first.out, db);
  });

  it("every table holds what the test fixture loads, plus the one marker row in audit_log", async () => {
    for (const t of TABLES) {
      const want = (await count(direct, t)) + (t === "audit_log" ? 1 : 0);
      expect(await count(db, t), t).toBe(want);
    }
    expect(await count(db, "staff")).toBe(5);
    expect(await count(db, "till_sessions")).toBeGreaterThan(300);
  });

  it("the rows are the fixture's own (the PIN hashes, the overridden settings and the marker apart)", async () => {
    const a = await dump(direct);
    const b = await dump(db);
    for (const t of TABLES) {
      if (t === "staff" || t === "config" || t === "audit_log") continue;
      expect(b[t], t).toEqual(a[t]);
    }
    const withoutMarker = (await sql(db.ownerUrl, "select to_jsonb(x)::text as j from ops.audit_log x where log_id <> $1", [MARKER_LOG_ID])).map((x) => x["j"]).sort();
    expect(withoutMarker).toEqual(a["audit_log"]);
    const staff = (await sql(db.ownerUrl, "select (to_jsonb(x) - 'pin_hash')::text as j from ops.staff x")).map((x) => x["j"]).sort();
    expect(staff).toEqual((await sql(direct.ownerUrl, "select (to_jsonb(x) - 'pin_hash')::text as j from ops.staff x")).map((x) => x["j"]).sort());
    const cfg = async (d: TestDb) => (await sql(d.ownerUrl, "select key, value from ops.config where not (key = any($1::text[])) order by key", [[...Object.keys(OUTWARD_OVERRIDES), ...Object.keys(SETTING_OVERRIDES)]])).map((r) => `${r["key"]}=${r["value"]}`);
    expect(await cfg(db)).toEqual(await cfg(direct));
  });

  it("card R9: the database logged each of the 5 people the seed added, under the seed's name, as the owner", async () => {
    const log = await sql(db.ownerUrl, "select operation, actor, db_session_user, pin_changed from ops.staff_change_log");
    expect(log).toHaveLength(5);
    expect(new Set(log.map((r) => `${r["operation"]} ${r["actor"]} ${r["db_session_user"]} ${r["pin_changed"]}`))).toEqual(new Set(["insert tool:seed-staging ops_owner true"]));
  });

  it("card R5: the wrong-PIN lockout is stored as a day (1440), where the fixture (the old app) has 60", async () => {
    expect(SETTING_OVERRIDES).toEqual({ login_lockout_mins: "1440" });
    const stored = await sql(db.ownerUrl, "select value from ops.config where key = 'login_lockout_mins'");
    expect(stored).toEqual([{ value: "1440" }]);
    const fixtureConfig = boot.tabs.find((t) => t.tab === "config") as SheetTab;
    expect(String(fixtureConfig.rows.find((r) => r[0] === "login_lockout_mins")?.[1] ?? "")).toBe("60");
    expect(await sql(direct.ownerUrl, "select value from ops.config where key = 'login_lockout_mins'")).toEqual([{ value: "60" }]);
  });

  it("every person's stored PIN is the owner's, under the given pepper, and nothing else verifies", async () => {
    const rows = await sql(db.ownerUrl, "select staff_id, pin_hash from ops.staff order by staff_id");
    expect(rows.map((r) => r["staff_id"])).toEqual(fictionalPeople().map((p) => p.id));
    for (const r of rows) {
      const h = r["pin_hash"] as string;
      expect(h).toMatch(/^pbkdf2-sha256\$100000\$/);
      expect(await verifyPin(PIN, h, PEPPER), String(r["staff_id"])).toBe(true);
      expect(await verifyPin(PIN, h, OTHER_PEPPER)).toBe(false);
      expect(await verifyPin("583921", h, PEPPER)).toBe(false);
    }
  });

  it("no fixture PIN (1111 ...) reaches the database: no stored hash verifies against any fixture login code", async () => {
    const staffTab = boot.tabs.find((t) => t.tab === "staff") as SheetTab;
    const codes = staffTab.rows.map((r) => String(r[staffTab.header.indexOf("login_code")]).trim());
    expect(codes.sort()).toEqual(FIXTURE_CODES);
    const rows = await sql(db.ownerUrl, "select pin_hash from ops.staff");
    for (const r of rows) for (const code of codes) expect(await verifyPin(code, r["pin_hash"] as string, PEPPER), code).toBe(false);
    // and the booted fixture itself was not changed by the seed
    expect(staffTab.rows.map((r) => String(r[staffTab.header.indexOf("login_code")]).trim()).sort()).toEqual(FIXTURE_CODES);
  });

  it("is marked as the fictional load: one audit row staging.seeded, by SYSTEM, naming the fixture and the commit", async () => {
    const rows = await sql(db.ownerUrl, "select log_id, actor_id, action, target_type, target_id, details from ops.audit_log where action = $1", [MARKER_ACTION]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ log_id: MARKER_LOG_ID, actor_id: "SYSTEM", target_type: "database", target_id: "ops" });
    expect(rows[0]?.["details"]).toContain("scripts/docs/fixtures.js");
    expect(rows[0]?.["details"]).toContain(COMMIT);
    expect(rows[0]?.["details"]).toMatch(/Not real data/);
    // The app's own role can read it, and can never change or remove it.
    expect(await sql(db.appUrl, "select count(*)::int as n from ops.audit_log where action = $1", [MARKER_ACTION])).toEqual([{ n: 1 }]);
    await expect(sql(db.appUrl, "delete from ops.audit_log where action = $1", [MARKER_ACTION])).rejects.toMatchObject({ code: "42501" });
    await expect(sql(db.appUrl, "update ops.audit_log set action = 'x' where action = $1", [MARKER_ACTION])).rejects.toMatchObject({ code: "42501" });
  });

  it("switches nothing outward on: WhatsApp, Clover, the till link and the assistants' door are all off, and no phone number is stored", async () => {
    const c = await connect(db.appUrl);
    try {
      const config = await loadConfig(c);
      expect(config.boolean("notifier_enabled", "false")).toBe(false);
      expect(config.list("whatsapp_target_number")).toEqual([]);
      expect(config.value("whatsapp_api_url")).toBe("");
      expect(config.boolean("clover_enabled", "false")).toBe(false);
      expect(clover.isEnabled(config)).toBe(false);
      expect(config.boolean("till_enabled")).toBe(false);
      expect(config.boolean("assistants_enabled")).toBe(false);
      // Each override is written as "off", and the fixture really did have it on (so the override is doing work).
      const stored = Object.fromEntries((await c.query<{ key: string; value: string | null }>("select key, value from ops.config")).map((r) => [r.key, r.value]));
      for (const [k, v] of Object.entries(OUTWARD_OVERRIDES)) expect(stored[k] ?? "", k).toBe(v);
      const fixtureConfig = boot.tabs.find((t) => t.tab === "config") as SheetTab;
      const fixtureValue = (k: string) => String(fixtureConfig.rows.find((r) => r[0] === k)?.[1] ?? "");
      expect(fixtureValue("notifier_enabled")).toBe("TRUE");
      expect(fixtureValue("whatsapp_target_number")).toMatch(/\d{10}/);
      // No secret row (the import never stores one), no key of the till link or the door, no phone number anywhere in config.
      for (const k of ["whatsapp_api_token", "clover_cstore_token", "clover_vape_token", "till_api_key", "till_enabled", "assistants_enabled"]) expect(k in stored, k).toBe(false);
      for (const [k, v] of Object.entries(stored)) expect(String(v ?? ""), k).not.toMatch(/\d{10}/);
      expect((await c.one<{ n: number }>("select count(*)::int as n from ops.assistant_keys")).n).toBe(0);

      // And the modules themselves, even with every token the Worker could hold: no request is made.
      const calls: string[] = [];
      const fetchSpy = (async (url: RequestInfo | URL) => {
        calls.push(String(url));
        throw new Error("no request may be made");
      }) as typeof fetch;
      const env = { WHATSAPP_API_TOKEN: "tok", CLOVER_CSTORE_TOKEN: "tok", CLOVER_VAPE_TOKEN: "tok", TILL_API_KEY: "tok" };
      const deps = { config, env, fetch: fetchSpy, db: c, now: new Date() };
      expect(await notifier.sendOp(deps, "shift_open", ["a", "b", "c"], "plain")).toEqual({ sent: false, reason: "disabled" });
      expect(await notifier.sendWhatsApp(deps, "plain")).toEqual({ sent: false, reason: "disabled" });
      await notifier.diagnose(deps);
      const merchant = clover.merchantFor({ config, env }, "vape");
      expect(merchant.merchantId).toBe("");
      const till = tillClientFor(env, config, { fetch: fetchSpy, sleep: async () => undefined, now: () => new Date() });
      expect(JSON.stringify(await till.listStores())).toContain("not_configured");
      expect(calls).toEqual([]);
    } finally {
      await c.close();
    }
  });

  it("a second run is a no-op: exits 0, says so, and changes nothing", async () => {
    const before = await dump(db);
    const again = await seed(envFor(db));
    expect(again.code).toBe(0);
    expect(again.outcome).toBe("already");
    expect(again.out).toContain(ALREADY);
    expect(again.booted).toBe(0);
    expect(await dump(db)).toEqual(before);
    // even with another PIN and pepper: the PINs stay as they were
    const other = await seed(envFor(db, { OPS_STAGING_SEED_PIN: "740193", OPS_STAGING_PIN_PEPPER: OTHER_PEPPER }));
    expect(other.code).toBe(0);
    expect(await dump(db)).toEqual(before);
  });

  it("the real import (tools/import.ts) refuses the seeded database: fictional and real data never mix", async () => {
    const asSheet = (t: SheetTab): WSheet => {
      const cell = (v: unknown): WCell => (v === "" || v === null || v === undefined ? undefined : (v as WCell));
      return { name: t.tab, hidden: t.tab.startsWith("_"), grid: [[`StoreOps ${t.tab}`], t.header.map(cell), ...t.rows.map((r) => r.map(cell))] };
    };
    const book = join(root, "book.xlsx");
    writeFileSync(book, buildWorkbook({ sheets: boot.tabs.map(asSheet) }));
    const dir = join(root, "export");
    exportWorkbook(book, dir);
    const before = await dump(db);
    const err: string[] = [];
    const code = await importMain([dir, "--report", join(root, "report")], { OPS_DB_APP_URL: db.appUrl, PIN_PEPPER: PEPPER }, { out: () => undefined, err: (l) => err.push(l) });
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/these tables already hold rows: .*audit_log/);
    expect(await dump(db)).toEqual(before);
  }, 120_000);
});

describe("a database that holds anything else is refused and left exactly as it was", () => {
  for (const [table, insert] of [
    ["staff", "insert into ops.staff (staff_id, name, active, role) values ('X_1', 'Someone Else', true, 'admin')"],
    ["config", "insert into ops.config (key, value) values ('session_hours', '12')"],
    ["audit_log", "insert into ops.audit_log (log_id, action) values ('LOG_X', 'something.else')"],
  ] as const) {
    it(`one unrelated row in ${table}: exit 1, in words, nothing added, changed or deleted`, async () => {
      const db = await newDb();
      try {
        await sql(db.ownerUrl, insert);
      } catch (e) {
        throw new Error(`could not insert the unrelated row into ${table}: ${(e as Error).message}`);
      }
      const before = await dump(db);
      const r = await seed(envFor(db));
      expect(r.code).toBe(1);
      expect(r.out).toContain(ALREADY);
      expect(r.out).toMatch(/NOT the fictional load/);
      expect(r.booted).toBe(0);
      expect(await dump(db)).toEqual(before);
      nothingSecretIn(r.out, db);
    });
  }
});

describe("the guide's way back (hosted-deploy.md, item 7): its SQL, run as written, leaves an empty database the app can use", () => {
  const guide = readFileSync(new URL("../../docs/guides/hosted-deploy.md", import.meta.url), "utf8");
  const section = guide.slice(guide.indexOf("When you are done with the fictional store"));
  const block = /```sql\n([\s\S]*?)```/.exec(section)?.[1];
  const statements = (block ?? "").split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const superFor = (db: TestDb): string => {
    const u = new URL(process.env["OPS_DB_SUPERUSER_URL"] as string);
    u.pathname = `/${db.name}`;
    return u.toString();
  };
  const appCan = async (db: TestDb): Promise<boolean> => {
    try {
      await sql(db.appUrl, "select count(*) from ops.staff");
      return true;
    } catch {
      return false;
    }
  };

  it("the block is the drop, the create, and the four grants the roles script gave", () => {
    expect(statements[0]).toBe("drop schema ops cascade;");
    expect(statements[1]).toBe("create schema ops authorization ops_owner;");
    expect(statements).toHaveLength(6);
  });

  it("after it and the migrations: every table empty, the app reads and writes as before, the audit log is still append-only, and the seed loads again", async () => {
    const db = await newDb();
    expect((await seed(envFor(db))).code).toBe(0);
    await sql(superFor(db), statements.join("\n"));
    const { migrate } = await import("../src/db/migrate");
    await migrate(db.ownerUrl);
    for (const t of TABLES) expect(await count(db, t), t).toBe(0);
    expect(await appCan(db)).toBe(true);
    await sql(db.appUrl, "insert into ops.audit_log (log_id, action) values ('LOG_T', 't')");
    await expect(sql(db.appUrl, "delete from ops.audit_log")).rejects.toMatchObject({ code: "42501" });
    expect(await sql(db.readUrl, "select count(*)::int as n from ops.audit_log")).toEqual([{ n: 1 }]);
    await sql(db.ownerUrl, "delete from ops.audit_log");
    expect((await seed(envFor(db))).outcome).toBe("seeded");
  }, 180_000);

  it("the drop and the create alone are NOT enough: the app could no longer read its own tables (why the guide has the four grants)", async () => {
    const db = await newDb();
    await sql(superFor(db), statements.slice(0, 2).join("\n"));
    const { migrate } = await import("../src/db/migrate");
    await migrate(db.ownerUrl);
    expect(await appCan(db)).toBe(false);
  }, 60_000);
});

describe("the tool as the workflow runs it (a separate process, from the repository's root)", () => {
  const command = ["--import", "./ops/tools/ts-resolve.mjs", "--experimental-strip-types", "ops/tools/seed-staging.ts"];
  const runCli = (env: Record<string, string | undefined>) => {
    const clean: Record<string, string> = { PATH: process.env["PATH"] ?? "" };
    for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
    return spawnSync(process.execPath, command, { cwd: REPO, env: clean, encoding: "utf8", timeout: 170_000 });
  };

  it("not asked for: exit 0, and writes not-asked for the sign-in check", () => {
    const result = join(root, "not-asked.txt");
    const r = runCli({ OPS_SEED_TARGET: "staging", OPS_STAGING_SEED: "", OPS_SEED_RESULT_PATH: result });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/not asked for/);
    expect(readFileSync(result, "utf8").trim()).toBe("not-asked");
  });

  it("asked: loads an empty database and writes seeded; a refusal writes no result", async () => {
    const db = await newDb();
    const result = join(root, "seeded.txt");
    const summary = join(root, "summary.md");
    writeFileSync(summary, "");
    const r = runCli({ ...envFor(db), OPS_SEED_RESULT_PATH: result, GITHUB_STEP_SUMMARY: summary });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(readFileSync(result, "utf8").trim()).toBe("seeded");
    expect(readFileSync(summary, "utf8")).toMatch(/Seed: the fictional store was loaded/);
    nothingSecretIn(r.stdout + r.stderr, db);
    expect(await count(db, "staff")).toBe(5);
    const second = runCli({ ...envFor(db), OPS_SEED_RESULT_PATH: result });
    expect(second.status).toBe(0);
    expect(readFileSync(result, "utf8").trim()).toBe("already");

    const refused = join(root, "refused.txt");
    const bad = runCli({ ...envFor(db), OPS_STAGING_SEED: "real", OPS_SEED_RESULT_PATH: refused });
    expect(bad.status).toBe(1);
    expect(() => readFileSync(refused, "utf8")).toThrow();
  }, 180_000);

  it("toolMain writes the result only when it did not refuse", async () => {
    const result = join(root, "main.txt");
    const code = await toolMain({ env: { OPS_SEED_TARGET: "staging", OPS_STAGING_SEED: "real", OPS_SEED_RESULT_PATH: result }, print: () => undefined, boot: () => boot });
    expect(code).toBe(1);
    expect(() => readFileSync(result, "utf8")).toThrow();
  });
});
