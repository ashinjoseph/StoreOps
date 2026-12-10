// Card K2 (ADR-0045): the database says which environment it is, against a real local database.
//
// Every row of the card's "what can go wrong", each as a test:
//   1. the staging workflow (its environment check, its migrate step) and the seed refuse a database that says
//      production, before touching it (nothing migrated, nothing loaded);
//   2. a staging Worker over the production database runs no scheduled job: no nightly copy in the bucket, no
//      Monday run, no keep-awake read; one log line;
//   3. the production workflow refuses a database that says staging, or holds the fictional store (staging.seeded);
//   4/5 are the workflow file's and the preflight's (test/production-config.test.ts).
// And: the first workflow that migrates an unmarked database marks it, a marked one is never re-marked by a
// workflow, the owner's command refuses without the current value and audits, ops_app can never write the mark,
// /health says a mismatch in words, the local case (owner's decision, Dec 10: a computer's database is marked
// local by the local migrate command and served by `wrangler dev`, whose Worker says local), the line on the page.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { memoryBackupBucket } from "../src/backup/storage";
import { DEFAULT_MIGRATIONS_DIR } from "../src/db/migrate";
import { ENVIRONMENT_VAR, markPage, SKIPPED_EVENT } from "../src/environment";
import worker from "../src/index";
import { seedStaging } from "../src/staging/seed";
import { main as envTool } from "../tools/environment";
import { createEmptyDb, createTestDb, type TestDb } from "./helpers/db";
import { bootFixture } from "./helpers/fixture";

const OPS = fileURLToPath(new URL("../", import.meta.url));
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const dbs: TestDb[] = [];
const tmp = mkdtempSync(join(tmpdir(), "k2-env-"));
async function newDb(empty = false): Promise<TestDb> {
  const d = empty ? await createEmptyDb() : await createTestDb();
  dbs.push(d);
  return d;
}
afterAll(async () => {
  await Promise.all(dbs.map((d) => d.drop()));
  rmSync(tmp, { recursive: true, force: true });
});

async function q<T = Record<string, unknown>>(url: string, sql: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query(sql, params)).rows as T[];
  } finally {
    await c.end();
  }
}
const markAs = (db: TestDb, e: string) =>
  q(db.ownerUrl, "insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (true, $1, now(), 'unknown', 'owner') on conflict (only_row) do update set environment = excluded.environment", [e]);
const markOf = async (db: TestDb): Promise<string> => (await q<{ environment: string }>(db.ownerUrl, "select environment from ops.environment"))[0]?.environment ?? "unmarked";

async function tool(args: string[], db: TestDb, extra: Record<string, string | undefined> = {}, migrationsDir?: string) {
  const out: string[] = [];
  const summaryFile = join(tmp, `summary-${Math.random().toString(36).slice(2)}.md`);
  writeFileSync(summaryFile, "");
  const code = await envTool(args, { env: { OPS_DB_OWNER_URL: db.ownerUrl, GITHUB_SHA: COMMIT, GITHUB_STEP_SUMMARY: summaryFile, ...extra }, print: (l) => out.push(l), ...(migrationsDir ? { migrationsDir } : {}) });
  return { code, out: out.join("\n"), summary: readFileSync(summaryFile, "utf8") };
}

/** A copy of the migrations with one more, which makes a table: if it exists afterwards, the migrate step ran. */
function migrationsPlusProbe(): string {
  const dir = mkdtempSync(join(tmp, "mig-"));
  for (const f of readdirSync(DEFAULT_MIGRATIONS_DIR)) copyFileSync(join(DEFAULT_MIGRATIONS_DIR, f), join(dir, f));
  const next = String(readdirSync(dir).filter((f) => f.endsWith(".sql")).length + 1).padStart(4, "0");
  writeFileSync(join(dir, `${next}_k2_probe.sql`), "create table ops.k2_probe (x integer);\n");
  return dir;
}
const probeExists = async (db: TestDb) => (await q<{ t: string | null }>(db.ownerUrl, "select to_regclass('ops.k2_probe')::text as t"))[0]?.t !== null;

// ── the table and who may write it ───────────────────────────────────────────

describe("ops.environment: one row at most, written only by the owner", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await newDb();
  });

  it("is there after the migrations, and empty: a freshly migrated database is unmarked", async () => {
    expect(await q(db.ownerUrl, "select * from ops.environment")).toEqual([]);
  });

  it("ops_app may read it and may never insert, change or remove it (the database refuses: 42501)", async () => {
    await markAs(db, "staging");
    expect(await q(db.appUrl, "select environment from ops.environment")).toEqual([{ environment: "staging" }]);
    for (const sql of [
      "update ops.environment set environment = 'production'",
      "delete from ops.environment",
      "insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (true, 'production', now(), 'unknown', 'owner')",
      "truncate ops.environment",
    ]) {
      await expect(q(db.appUrl, sql), sql).rejects.toMatchObject({ code: "42501" });
    }
    const grants = await q<{ privilege_type: string }>(db.ownerUrl, "select privilege_type from information_schema.role_table_grants where table_schema = 'ops' and table_name = 'environment' and grantee = 'ops_app'");
    expect(grants.map((g) => g.privilege_type)).toEqual(["SELECT"]);
    expect(await markOf(db)).toBe("staging");
  });

  it("holds one row at most, and only staging, production or local", async () => {
    await expect(q(db.ownerUrl, "insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (false, 'staging', now(), 'unknown', 'owner')")).rejects.toMatchObject({ code: "23514" });
    await expect(q(db.ownerUrl, "update ops.environment set environment = 'prod'")).rejects.toMatchObject({ code: "23514" });
  });
});

// ── the workflows' check and migrate ────────────────────────────────────────

describe("the staging workflow (environment.ts check / migrate staging)", () => {
  it("an unmarked, empty database: the check passes and writes nothing; the migrate step migrates it and marks it staging, in one summary line", async () => {
    const db = await newDb(true);
    const c = await tool(["check", "staging"], db);
    expect(c.code).toBe(0);
    expect(c.out).toContain("not marked yet");
    const m = await tool(["migrate", "staging"], db);
    expect(m.code, m.out).toBe(0);
    expect(await markOf(db)).toBe("staging");
    expect(m.summary.trim()).toBe("Environment: this database was not marked; it is now marked staging (commit 0123456).");
    const row = (await q<{ marked_by: string; marked_commit: string }>(db.ownerUrl, "select marked_by, marked_commit from ops.environment"))[0];
    expect(row).toEqual({ marked_by: "workflow", marked_commit: COMMIT });
  });

  it("a database that says production: the check and the migrate step stop before touching it, in one sentence naming OPS_DB_OWNER_URL; nothing is migrated", async () => {
    const db = await newDb();
    await markAs(db, "production");
    const dir = migrationsPlusProbe();
    for (const cmd of ["check", "migrate"]) {
      const r = await tool([cmd, "staging"], db, {}, dir);
      expect(r.code, cmd).toBe(1);
      expect(r.out).toMatch(/^::error::The database that the GitHub secret OPS_DB_OWNER_URL points at says it is production, not staging: the staging workflow stopped before touching it/);
      expect(r.out).not.toContain(db.ownerUrl);
      expect(r.summary).toContain("STOPPED");
    }
    expect(await probeExists(db)).toBe(false);
    expect(await markOf(db)).toBe("production");
  });

  it("a computer's own (local) database is nobody's staging either", async () => {
    const db = await newDb();
    await markAs(db, "local");
    expect((await tool(["check", "staging"], db)).code).toBe(1);
  });

  it("a marked staging database is never re-marked: the row stays as it was", async () => {
    const db = await newDb();
    await markAs(db, "staging");
    const before = await q(db.ownerUrl, "select * from ops.environment");
    const r = await tool(["migrate", "staging"], db);
    expect(r.code).toBe(0);
    expect(r.summary.trim()).toBe("Environment: the database says staging.");
    expect(await q(db.ownerUrl, "select * from ops.environment")).toEqual(before);
  });
});

describe("the production workflow (environment.ts check / migrate production)", () => {
  it("a database that says staging: stops, naming OPS_PROD_DB_OWNER_URL; nothing migrated", async () => {
    const db = await newDb();
    await markAs(db, "staging");
    const dir = migrationsPlusProbe();
    for (const cmd of ["check", "migrate"]) {
      const r = await tool([cmd, "production"], db, {}, dir);
      expect(r.code, cmd).toBe(1);
      expect(r.out).toContain("The database that the GitHub secret OPS_PROD_DB_OWNER_URL points at says it is staging, not production");
    }
    expect(await probeExists(db)).toBe(false);
  });

  it("an unmarked database holding the fictional store (the audit row staging.seeded): stops, in words", async () => {
    const db = await newDb();
    await q(db.ownerUrl, "insert into ops.audit_log (log_id, timestamp, actor_id, action) values ('LOG_K2_TEST', now(), 'SYSTEM', 'staging.seeded')");
    const r = await tool(["check", "production"], db);
    expect(r.code).toBe(1);
    expect(r.out).toContain("holds the fictional store (its audit log has the row staging.seeded)");
    expect(await markOf(db)).toBe("unmarked");
  });

  it("a production-marked database that holds the fictional store is refused too (whichever is found)", async () => {
    const db = await newDb();
    await markAs(db, "production");
    await q(db.ownerUrl, "insert into ops.audit_log (log_id, timestamp, actor_id, action) values ('LOG_K2_TEST', now(), 'SYSTEM', 'staging.seeded')");
    expect((await tool(["migrate", "production"], db)).code).toBe(1);
  });

  it("a clean unmarked database is migrated and marked production; a second run leaves the mark alone", async () => {
    const db = await newDb(true);
    const r = await tool(["migrate", "production"], db);
    expect(r.code, r.out).toBe(0);
    expect(await markOf(db)).toBe("production");
    const again = await tool(["migrate", "production"], db);
    expect(again.summary.trim()).toBe("Environment: the database says production.");
  });
});

// ── the owner's deliberate change ───────────────────────────────────────────

describe("npm --prefix ops run environment:set (the owner's own command)", () => {
  it("refuses unless told the current value and a different new one; nothing changes", async () => {
    const db = await newDb();
    await markAs(db, "staging");
    for (const args of [["set"], ["set", "--to", "production"], ["set", "--from", "staging"], ["set", "--from", "staging", "--to", "staging"], ["set", "--from", "staging", "--to", "prod"]]) {
      const r = await tool(args, db);
      expect(r.code, args.join(" ")).toBe(2);
      expect(r.out).toContain("Nothing was changed");
    }
    const wrong = await tool(["set", "--from", "production", "--to", "local"], db);
    expect(wrong.code).toBe(1);
    expect(wrong.out).toContain("the database says staging, not production");
    expect(await markOf(db)).toBe("staging");
    expect(await q(db.ownerUrl, "select * from ops.audit_log where action = 'environment.changed'")).toEqual([]);
  });

  it("with the right current value: changes the mark and writes one audit row, in one transaction", async () => {
    const db = await newDb();
    await markAs(db, "staging");
    const r = await tool(["set", "--from", "staging", "--to", "production"], db);
    expect(r.code, r.out).toBe(0);
    expect(await markOf(db)).toBe("production");
    const rows = await q<{ actor_id: string; before: string; after: string }>(db.ownerUrl, "select actor_id, before, after from ops.audit_log where action = 'environment.changed'");
    expect(rows).toEqual([{ actor_id: "tool:environment-set", before: '{"environment":"staging"}', after: '{"environment":"production"}' }]);
    expect((await q<{ marked_by: string }>(db.ownerUrl, "select marked_by from ops.environment"))[0]?.marked_by).toBe("owner");
    const unmarked = await newDb();
    expect((await tool(["set", "--from", "unmarked", "--to", "local"], unmarked)).code).toBe(0);
    expect(await markOf(unmarked)).toBe("local");
  });
});

// ── the seed ─────────────────────────────────────────────────────────────────

describe("the staging seed", () => {
  it("refuses a database that says production (or local) before anything is booted or loaded", async () => {
    for (const mark of ["production", "local"]) {
      const db = await newDb();
      await markAs(db, mark);
      const out: string[] = [];
      let booted = 0;
      const r = await seedStaging({
        env: { OPS_SEED_TARGET: "staging", OPS_STAGING_SEED: "fictional", OPS_DB_OWNER_URL: db.ownerUrl, OPS_STAGING_PIN_PEPPER: "seed-test-pepper-0123456789-abc", OPS_STAGING_SEED_PIN: "583920", GITHUB_SHA: COMMIT },
        print: (l) => out.push(l),
        boot: () => {
          booted++;
          return bootFixture();
        },
      });
      expect(r, mark).toEqual({ code: 1, outcome: "refused" });
      expect(booted).toBe(0);
      expect(out.join("\n")).toContain(`says it is ${mark}, not staging: nothing was loaded`);
      expect(await q(db.ownerUrl, "select 1 from ops.staff")).toEqual([]);
    }
  });
});

// ── the Worker: /health ───────────────────────────────────────────────────────

const assets = { fetch: async () => new Response('<!DOCTYPE html>\n<html lang="en">\n<head><title>StoreOps</title></head><body></body></html>', { headers: { "content-type": "text/html; charset=utf-8", etag: '"abc"' } }) };
const health = (db: TestDb, workerEnv?: string) =>
  worker.fetch(new Request("https://ops.test/health"), { ASSETS: assets, OPS_DB_APP_URL: db.appUrl, ...(workerEnv ? { [ENVIRONMENT_VAR]: workerEnv } : {}) });

describe("/health and the environment", () => {
  it("a staging Worker over a database that says production: 503, wrong_environment, in words", async () => {
    const db = await newDb();
    await markAs(db, "production");
    const res = await health(db, "staging");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      ok: false,
      service: "storeops-ops",
      db: "wrong_environment",
      reason: "the Worker is staging but its database says it is production: the Worker's database link points at the wrong database",
    });
  });

  it("the same word on both sides: 200, and the body says which", async () => {
    const db = await newDb();
    for (const e of ["staging", "production", "local"]) {
      await markAs(db, e);
      const res = await health(db, e);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, service: "storeops-ops", db: "ok", environment: e });
    }
  });

  it("a marked database and a Worker that says nothing: 503 (the production deploy without its flag would say local: 503 too)", async () => {
    const db = await newDb();
    await markAs(db, "production");
    expect((await health(db)).status).toBe(503);
    expect((await health(db, "local")).status).toBe(503);
  });

  it("an unmarked database: healthy exactly as before (no environment in the body), whatever the Worker says", async () => {
    const db = await newDb();
    for (const e of [undefined, "local", "staging"]) {
      const res = await health(db, e);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, service: "storeops-ops", db: "ok" });
    }
  });
});

// ── the Worker: the scheduled jobs ────────────────────────────────────────────

describe("the scheduled jobs compare the two before anything", () => {
  // Card K3: one expression for every firing; the handler tells the jobs apart by the Toronto clock.
  const NIGHTLY_DUE = { cron: "0 7,8,13,14 * * *", at: "2026-07-15T07:00:00Z" }; // 03:00 in Toronto
  const MONDAY_DUE = { cron: "0 7,8,13,14 * * *", at: "2026-09-28T13:00:00Z" }; // Monday 09:00 in Toronto
  const fire = (f: { cron: string; at: string }, env: Record<string, unknown>) => worker.scheduled({ scheduledTime: new Date(f.at).getTime(), cron: f.cron }, env as never);

  async function run(mark: string | null, workerEnv: string | undefined) {
    const db = await newDb();
    if (mark !== null) await markAs(db, mark);
    // Paused, so a Monday run that does happen leaves exactly one audit row (commissions.run_skipped).
    await q(db.ownerUrl, "insert into ops.config (key, value) values ('commission_run_paused', 'true')");
    const bucket = memoryBackupBucket();
    const env = { OPS_DB_APP_URL: db.appUrl, PIN_PEPPER: "test-pepper-not-a-secret", BACKUPS: bucket, ...(workerEnv ? { [ENVIRONMENT_VAR]: workerEnv } : {}) };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await fire(NIGHTLY_DUE, env);
      await fire({ cron: "0 7,8,13,14 * * *", at: "2026-07-15T08:00:00Z" }, env); // the keep-awake firing
      await fire(MONDAY_DUE, env);
      const logs = spy.mock.calls.map((c) => JSON.stringify(c[0]));
      const audits = await q<{ action: string }>(db.ownerUrl, "select action from ops.audit_log order by timestamp");
      return { puts: bucket.puts(), keys: bucket.keys(), logs, audits: audits.map((a) => a.action) };
    } finally {
      spy.mockRestore();
    }
  }

  it("a staging Worker over the production database: no nightly copy (the bucket stub is never written), no Monday run, one line per firing", async () => {
    const r = await run("production", "staging");
    expect(r.puts).toBe(0);
    expect(r.keys).toEqual([]);
    expect(r.audits).toEqual([]);
    expect(r.logs).toHaveLength(3);
    for (const l of r.logs) {
      expect(l).toContain(SKIPPED_EVENT);
      expect(l).toContain("the Worker is staging but its database says it is production");
    }
  });

  it("an unmarked database, or a Worker that says nothing: nothing runs either", async () => {
    for (const [mark, w] of [[null, "local"], [null, "production"], ["production", undefined]] as const) {
      const r = await run(mark, w);
      expect(r.puts, `${mark} ${w}`).toBe(0);
      expect(r.audits).toEqual([]);
      expect(r.logs.every((l) => l.includes(SKIPPED_EVENT))).toBe(true);
    }
  });

  it("the same word on both sides: the copy is made and the Monday job runs (here: its pause row)", async () => {
    for (const e of ["production", "staging", "local"]) {
      const r = await run(e, e);
      expect(r.keys.filter((k) => k.endsWith("manifest.json")), e).toEqual(["nightly/2026-07-15/manifest.json"]);
      expect(r.audits).toContain("commissions.run_skipped");
      expect(r.logs.some((l) => l.includes(SKIPPED_EVENT))).toBe(false);
    }
  });

  it("a database that cannot be reached: nothing runs, one line, never thrown", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(fire(NIGHTLY_DUE, { OPS_DB_APP_URL: "postgres://ops_app:x@127.0.0.1:1/none", [ENVIRONMENT_VAR]: "production" })).resolves.toBeUndefined();
      expect(spy.mock.calls).toHaveLength(1);
      expect(JSON.stringify(spy.mock.calls[0])).toContain(SKIPPED_EVENT);
    } finally {
      spy.mockRestore();
    }
  });
});

// ── the local case (owner's decision, Dec 10) ─────────────────────────────────

describe("a computer's own database: the local migrate command, wrangler dev's Worker", () => {
  const migrateCli = (url: string) =>
    spawnSync(process.execPath, ["--experimental-strip-types", "tools/db-migrate.ts"], { cwd: OPS, env: { ...process.env, OPS_DB_OWNER_URL: url }, encoding: "utf8" });

  it("npm run db:migrate marks a fresh database on this computer local, once, and never anything else", async () => {
    const db = await newDb(true);
    const first = migrateCli(db.ownerUrl);
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain("environment: this database on this computer is now marked local");
    expect(await markOf(db)).toBe("local");
    const second = migrateCli(db.ownerUrl);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("environment: the database says local");
    // A local database someone marked otherwise keeps its mark: the local command never re-marks.
    await markAs(db, "staging");
    migrateCli(db.ownerUrl);
    expect(await markOf(db)).toBe("staging");
  });

  it("wrangler.toml's top level (what `npm run dev` runs) says local; .dev.vars.example says local; nothing local says production", () => {
    const toml = readFileSync(join(OPS, "wrangler.toml"), "utf8");
    expect(toml).toMatch(/^\[vars\]\nOPS_ENVIRONMENT = "local"$/m);
    expect(readFileSync(join(OPS, ".dev.vars.example"), "utf8")).toMatch(/^OPS_ENVIRONMENT=local$/m);
    expect(toml).not.toMatch(/OPS_ENVIRONMENT = "production"/);
  });

  it("served locally: healthy over a local or an unmarked database, the page carries the local line, sign-in needs nothing new", async () => {
    const db = await newDb(true);
    migrateCli(db.ownerUrl);
    const res = await health(db, "local");
    expect(await res.json()).toEqual({ ok: true, service: "storeops-ops", db: "ok", environment: "local" });
    const page = await worker.fetch(new Request("https://ops.test/"), { ASSETS: assets, OPS_DB_APP_URL: db.appUrl, [ENVIRONMENT_VAR]: "local" });
    expect(await page.text()).toContain('<html lang="en" data-ops-env="local">');
  });
});

// ── the page ──────────────────────────────────────────────────────────────────

describe("the line on the page", () => {
  const ORIGINAL = '<!DOCTYPE html>\n<html lang="en">\n<head><title>StoreOps</title></head><body></body></html>';
  const page = () => new Response(ORIGINAL, { headers: { "content-type": "text/html; charset=utf-8", etag: '"abc"', "content-length": String(ORIGINAL.length) } });

  it("staging and local mark <html>; production, no word, a HEAD and a non-page are left byte for byte", async () => {
    expect(await (await markPage(page(), { OPS_ENVIRONMENT: "staging" }, "GET")).text()).toBe(ORIGINAL.replace('<html lang="en">', '<html lang="en" data-ops-env="staging">'));
    expect(await (await markPage(page(), { OPS_ENVIRONMENT: "local" }, "GET")).text()).toBe(ORIGINAL.replace('<html lang="en">', '<html lang="en" data-ops-env="local">'));
    for (const env of [{ OPS_ENVIRONMENT: "production" }, {}, { OPS_ENVIRONMENT: "Staging" }]) {
      const r = page();
      expect(await markPage(r, env, "GET")).toBe(r);
    }
    const head = page();
    expect(await markPage(head, { OPS_ENVIRONMENT: "staging" }, "HEAD")).toBe(head);
    const script = new Response("x", { headers: { "content-type": "text/javascript" } });
    expect(await markPage(script, { OPS_ENVIRONMENT: "staging" }, "GET")).toBe(script);
    const marked = await markPage(page(), { OPS_ENVIRONMENT: "staging" }, "GET");
    expect(marked.headers.get("etag")).toBe('"abc"');
    expect(marked.headers.get("content-length")).toBeNull();
  });

  it("through the Worker: the staging page is marked and keeps its security headers; production's is not", async () => {
    const staging = await worker.fetch(new Request("https://ops.test/"), { ASSETS: assets, [ENVIRONMENT_VAR]: "staging" });
    expect(await staging.text()).toContain('data-ops-env="staging"');
    expect(staging.headers.get("x-frame-options")).toBe("DENY");
    expect(staging.headers.get("cache-control")).toBe("no-cache");
    const prod = await worker.fetch(new Request("https://ops.test/"), { ASSETS: assets, [ENVIRONMENT_VAR]: "production" });
    expect(await prod.text()).not.toContain("data-ops-env");
  });

  it("the CSS (src/Index.html): every rule of the line hangs off html.ops-app[data-ops-env…]; staging says nothing there is kept, and neither line says the data is invented (a rehearsal loads the real Sheet)", () => {
    const html = readFileSync(join(REPO, "src/Index.html"), "utf8");
    const block = html.slice(html.indexOf("/* ── Operations app only (card K2)"), html.indexOf("/* end of card K2 */"));
    const rules = block.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((r) => r.split("{")[0]?.trim() ?? "").filter((s) => s !== "");
    expect(rules.length).toBeGreaterThanOrEqual(6);
    for (const sel of rules) expect(sel).toMatch(/^html\.ops-app\[data-ops-env(="(staging|local)")?\]/);
    expect(block).toContain("content: 'Staging: nothing here is kept'");
    expect(block).toContain("content: 'Local copy: not the live app'");
    expect(/data-ops-env="local"\][^{]*\{[^}]*invented/.test(block)).toBe(false);
    // Dec 10: the runbook's rehearsal imports the real Sheet into hosted staging, so "invented data" would be false there.
    expect(/content:\s*'[^']*invented/i.test(block)).toBe(false);
    // Nothing outside the block names the attribute: Apps Script and production can never show it.
    expect(html.split("data-ops-env").length - 1).toBe(block.split("data-ops-env").length - 1);
  });
});
