// Card K5: a real recovery. The restore tool loads a nightly copy into a HOSTED database, under exactly the rules
// the Sheet import has (card K4): TLS with the certificate checked against the CA the owner gives, the line
// "this database says it is: ..." before anything is written, and --environment required and equal to the mark
// (an unmarked database elsewhere refused). Everything the restore already insisted on still holds there.
// The old purchase list's import gets the same "which database" rule.
//
// Against a real database, with "nothing was written" checked by comparing every table before and after. A
// database "elsewhere" is the local Postgres behind a TLS front (test/helpers/tls-front.ts), reached as
// `localhost` by a tool told that host is not local (its `isLocal` dependency), as in K4's own test.
//
// THE ROLE. The restore signs in as ops_owner, the role the owner already has on the hosted database (its
// password is the one the production workflow's OPS_PROD_DB_OWNER_URL carries). Every database here is built by
// ops/contracts/roles.sql and the migrations (run as ops_owner) and holds only the three real roles; ops_owner is
// not a superuser, and no grant is changed by a restore (a test compares them all before and after).
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPin } from "../src/auth/pin";
import { MANIFEST_NAME, type Manifest } from "../src/backup/nightly";
import { restoreNightly } from "../src/backup/restore";
import { memoryBackupBucket } from "../src/backup/storage";
import { connect } from "../src/db/client";
import { torontoWallToInstant } from "../src/export/xlsx";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { main as purchasesMain, REMOTE_FLAG as PURCHASES_FLAG } from "../tools/import-purchases";
import { main as restoreMain, REMOTE_FLAG } from "../tools/restore-nightly";
import { copyNow, downloadFolder, dumpAll, owner, PEPPER, sha256 } from "./helpers/backup";
import { createTestDb, superuserUrl, type TestDb } from "./helpers/db";
import { loadFixture } from "./helpers/fixture";
import { startTlsFront, type TlsFront } from "./helpers/tls-front";
import { buildWorkbook } from "./helpers/xlsx-write";

const NOT_LOCAL = (): boolean => false;
type Mark = "staging" | "production" | "local" | null;

let front: TlsFront;
let src: TestDb;
let folder: string;
const dbs: TestDb[] = [];
const dirs: string[] = [];

async function newDb(mark: Mark): Promise<TestDb> {
  const d = await createTestDb();
  dbs.push(d);
  if (mark !== null) await owner(d, "insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (true, $1, now(), 'unknown', 'owner')", [mark]);
  return d;
}

beforeAll(async () => {
  front = await startTlsFront(superuserUrl());
  src = await createTestDb();
  dbs.push(src);
  const c = await connect(src.appUrl);
  for (const [id, name, role, pin, rate] of [["S_001", "Ada Quill", "admin", "1111", "0"], ["S_002", "Bram Hale", "employee", "2222", "17.6000"]] as const) {
    await owner(src, "insert into ops.staff (staff_id, name, active, role, companies_authorized, hourly_rate) values ($1, $2, true, $3, 'cstore,vape', $4)", [id, name, role, rate]);
    await setPin(c, id, pin, PEPPER);
  }
  await c.close();
  await owner(src, "insert into ops.attendance (attendance_id, staff_id, date, status, hours_worked, rate_at_attendance) values ('A_1', 'S_002', '2026-11-02', 'worked', 7.50, 17.6000), ('A_2', 'S_002', '2026-11-03', 'worked', 8.25, 17.6000)");
  const bucket = memoryBackupBucket();
  folder = downloadFolder(bucket, (await copyNow(src, bucket)).folder);
  dirs.push(folder);
}, 120_000);

afterAll(async () => {
  await front?.close();
  await Promise.all(dbs.map((d) => d.drop().catch(() => undefined)));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// ---- running the tool ------------------------------------------------------------------------------------------

interface Ran {
  code: number;
  out: string[];
  err: string[];
}
type Env = Record<string, string | undefined>;
async function restore(dir: string, url: string, args: string[], env: Env = {}, local = true): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await restoreMain([dir, ...args], { OPS_DB_OWNER_URL: url, ...env }, { out: (l) => out.push(l), err: (l) => err.push(l) }, local ? {} : { isLocal: NOT_LOCAL });
  return { code, out, err };
}
const hosted = (dir: string, db: TestDb, args: string[], env: Env = { OPS_DB_CA_CERT_FILE: "" }, url = db.ownerUrl): Promise<Ran> =>
  restore(dir, front.via(url), args, env.OPS_DB_CA_CERT_FILE === "" ? { OPS_DB_CA_CERT_FILE: front.caFile } : env, false);

/** Nothing the tool prints holds an address, a password, the CA's text or a row's value. */
function noSecrets(r: Ran, db: TestDb): void {
  const all = [...r.out, ...r.err].join("\n");
  for (const s of [db.appUrl, db.ownerUrl, front.via(db.ownerUrl), "local-only-owner", "local-only-app", "BEGIN CERTIFICATE", db.name, "Ada Quill", "Bram Hale"]) expect(all, s).not.toContain(s);
}

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "k5-copy-"));
  dirs.push(dir);
  for (const f of readdirSync(folder)) copyFileSync(join(folder, f), join(dir, f));
  return dir;
}
const manifestIn = (dir: string): Manifest => JSON.parse(readFileSync(join(dir, MANIFEST_NAME), "utf8")) as Manifest;

const PEPPER_LINE =
  "PIN_PEPPER: this tool cannot check it. Nobody can sign in to the restored app until the Worker's PIN_PEPPER is the value the copy's PIN hashes were made with (production's, from your password manager); with any other value every PIN has to be set again.";
const NO_CA =
  "restore-nightly: the database is on another computer and no CA certificate was given, so its certificate cannot be checked: set OPS_DB_CA_CERT_FILE to the CA certificate file downloaded from Supabase (Database settings, SSL configuration). Nothing was written.";

// ---- the rules, against a hosted database ------------------------------------------------------------------------

describe("a hosted database: the restore loads it under the import's rules", () => {
  it("the right CA, a database that says production, --environment production: over TLS, the line first, every table matches and is kept, the PIN_PEPPER warning", async () => {
    const db = await newDb("production");
    const before = { ...front.counts };
    const r = await hosted(folder, db, ["--environment", "production"]);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    expect(r.out[0]).toMatch(/^copy: /);
    expect(r.out[1]).toMatch(/^files: /);
    expect(r.out[2]).toBe("this database says it is: production");
    expect(r.out.filter((l) => l.startsWith("this database says it is"))).toHaveLength(1);
    expect(r.out[r.out.length - 2]).toBe(PEPPER_LINE);
    expect(r.out[r.out.length - 1]).toMatch(/^every table matches: \d+ tables, \d+ rows, restored and kept\.$/);
    expect(front.counts.tls - before.tls).toBe(1);
    expect(front.counts.plain - before.plain).toBe(0);
    const a = await dumpAll(src.ownerUrl);
    const b = await dumpAll(db.ownerUrl);
    a["audit_log"] = (a["audit_log"] ?? []).filter((x) => !x.includes('"action": "backup.'));
    for (const t of manifestIn(folder).tables) expect(b[t.name], t.name).toEqual(a[t.name]);
    // The mark is the target's own, untouched by the copy.
    expect(b["environment"]?.[0]).toContain('"environment": "production"');
    noSecrets(r, db);
  }, 60_000);

  it("a dry run against it: the same line and warning, and nothing is kept", async () => {
    const db = await newDb("production");
    const fresh = await dumpAll(db.ownerUrl);
    const r = await hosted(folder, db, ["--environment", "production", "--dry-run"]);
    expect(r.code).toBe(0);
    expect(r.out[2]).toBe("this database says it is: production");
    expect(r.out[r.out.length - 2]).toBe(PEPPER_LINE);
    expect(r.out[r.out.length - 1]).toMatch(/^dry run: every table matches/);
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
  }, 60_000);

  it("no CA: refused before a single byte is sent, in one sentence; nothing is read or written", async () => {
    const db = await newDb("production");
    const fresh = await dumpAll(db.ownerUrl);
    const before = { ...front.counts };
    for (const env of [{}, { OPS_DB_CA_CERT: "  " }]) {
      const r = await hosted(folder, db, ["--environment", "production"], env);
      expect(r.code).toBe(1);
      expect(r.err).toEqual([NO_CA]);
      expect(r.out).toEqual([]);
      noSecrets(r, db);
    }
    expect(front.counts.tcp - before.tcp).toBe(0);
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
  }, 60_000);

  it("another CA: refused in words; nothing is written", async () => {
    const db = await newDb("production");
    const fresh = await dumpAll(db.ownerUrl);
    const before = { ...front.counts };
    const r = await hosted(folder, db, ["--environment", "production"], { OPS_DB_CA_CERT_FILE: front.otherCaFile });
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toMatch(/^restore-nightly: could not connect to the database: the database's certificate could not be verified \([A-Z_]+\): check that OPS_DB_CA_CERT/);
    expect(r.err.join("\n")).toMatch(/Nothing was written\.$/);
    expect(front.counts.tls - before.tls).toBe(0);
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
    noSecrets(r, db);
  }, 60_000);

  it("an unmarked database elsewhere: refused whatever the flag (the production workflow marks it first); nothing is written", async () => {
    const db = await newDb(null);
    const fresh = await dumpAll(db.ownerUrl);
    for (const extra of [[], ["--dry-run"], ["--environment", "production"]]) {
      const r = await hosted(folder, db, extra);
      expect(r.code).toBe(1);
      expect(r.out.slice(2)).toEqual(["this database says it is: not marked"]);
      expect(r.err).toEqual([
        "restore-nightly: this database is on another computer and does not say which environment it is, so nothing was written: the production workflow marks a hosted database when it first migrates it (docs/guides/hosted-deploy.md); run that first, then this again.",
      ]);
    }
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
  }, 60_000);

  it("a database that says production, without --environment: refused, a dry run too; nothing is written", async () => {
    const db = await newDb("production");
    const fresh = await dumpAll(db.ownerUrl);
    for (const extra of [[], ["--dry-run"]]) {
      const r = await hosted(folder, db, extra);
      expect(r.code).toBe(1);
      expect(r.out.slice(2)).toEqual(["this database says it is: production"]);
      expect(r.err).toEqual(["restore-nightly: this database says it is production, so nothing was written: to write to it, add --environment production to the command (a dry run needs it too)."]);
      noSecrets(r, db);
    }
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
  }, 60_000);

  it("--environment that is not what the database says: refused; nothing is written", async () => {
    const db = await newDb("production");
    const fresh = await dumpAll(db.ownerUrl);
    const r = await hosted(folder, db, ["--environment", "staging"]);
    expect(r.code).toBe(1);
    expect(r.err).toEqual([
      "restore-nightly: this database says it is production, but --environment staging was given, so nothing was written: point the tool at the staging database, or give --environment production if this is the database you mean.",
    ]);
    const staging = await newDb("staging");
    const s = await hosted(folder, staging, ["--environment=production", "--dry-run"]);
    expect(s.code).toBe(1);
    expect(s.err.join("\n")).toContain("this database says it is staging, but --environment production was given");
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
  }, 60_000);

  it("a database with rows: refused (the mark is not a row); nothing is written", async () => {
    const db = await newDb("production");
    await owner(db, "insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S_X', 'Someone Else', true, 'employee', 'cstore')");
    const before = await dumpAll(db.ownerUrl);
    const r = await hosted(folder, db, ["--environment", "production"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toMatch(/^restore-nightly: this database is not empty \(staff, staff_change_log hold rows\)\..*Nothing was written\.$/);
    expect(await dumpAll(db.ownerUrl)).toEqual(before);
  }, 60_000);

  it("a database whose migrations are older than the copy's: refused; nothing is written", async () => {
    const db = await newDb("production");
    const here = manifestIn(folder).database.newestMigration.version;
    await owner(db, `delete from ops.schema_migrations where version = ${here}`);
    const before = await dumpAll(db.ownerUrl);
    const r = await hosted(folder, db, ["--environment", "production"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain(`newest migration is ${here - 1}, older than the copy's ${here}`);
    expect(await dumpAll(db.ownerUrl)).toEqual(before);
  }, 60_000);

  it("a file of the copy changed by one byte: refused before the database is even contacted; nothing is written", async () => {
    const db = await newDb("production");
    const fresh = await dumpAll(db.ownerUrl);
    const dir = scratch();
    const f = manifestIn(dir).files.find((x) => x.table === "staff") as Manifest["files"][number];
    const bytes = Buffer.from(readFileSync(join(dir, f.file)));
    const at = bytes.indexOf("Ada Quill");
    bytes[at] = 0x42;
    writeFileSync(join(dir, f.file), bytes);
    const before = { ...front.counts };
    const r = await hosted(dir, db, ["--environment", "production"]);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toMatch(/has the right length but its SHA-256 is not the manifest's.*Nothing was written\.$/);
    expect(front.counts.tcp - before.tcp).toBe(0);
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
  }, 60_000);

  it("a table that does not match after loading: NOT RESTORED, exit 1, and nothing is kept", async () => {
    const db = await newDb("production");
    const fresh = await dumpAll(db.ownerUrl);
    const dir = scratch();
    const m = manifestIn(dir);
    const f = m.files.find((x) => x.table === "attendance") as Manifest["files"][number];
    const text = readFileSync(join(dir, f.file), "utf8").replace(/"hours_worked":"\d+\.\d+"/, '"hours_worked":"97.00"');
    writeFileSync(join(dir, f.file), text);
    f.bytes = Buffer.byteLength(text);
    f.sha256 = sha256(Buffer.from(text));
    writeFileSync(join(dir, MANIFEST_NAME), JSON.stringify(m, null, 2));
    const r = await hosted(dir, db, ["--environment", "production"]);
    expect(r.code).toBe(1);
    expect(r.out[r.out.length - 1]).toMatch(/^NOT RESTORED: .*attendance: sums differ in hours_worked.*Nothing was kept\.$/);
    expect(r.out).not.toContain(PEPPER_LINE);
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
  }, 60_000);

  it("the app's role cannot restore: refused in words before the transaction; nothing is written", async () => {
    const db = await newDb("production");
    const fresh = await dumpAll(db.ownerUrl);
    const r = await hosted(folder, db, ["--environment", "production"], { OPS_DB_CA_CERT_FILE: "" }, db.appUrl);
    expect(r.code).toBe(1);
    expect(r.err).toEqual([
      "restore-nightly: this database login is not the owner of schema ops, so nothing was written: a restore sets where the numbering of new rows continues, turns the staff change log's trigger off while it loads, and writes columns the app's role may not; sign in as ops_owner (on Supabase the user is ops_owner.<project ref>, with the owner password).",
    ]);
    expect(await dumpAll(db.ownerUrl)).toEqual(fresh);
  }, 60_000);

  it("the owner role is enough, and no grant is widened: ops_owner is not a superuser, and every grant of schema ops is the same after a restore", async () => {
    const db = await newDb("production");
    const grants = (d: TestDb) =>
      owner(
        d,
        `select c.relname, c.relkind::text, coalesce(c.relacl::text, '') as acl,
                coalesce((select string_agg(a.attname || '=' || a.attacl::text, ';' order by a.attname) from pg_attribute a where a.attrelid = c.oid and a.attacl is not null), '') as cols
           from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'ops' order by c.relname`,
      );
    const roles = () => owner(db, "select r.rolname, r.rolsuper, r.rolcreaterole, r.rolcreatedb, coalesce((select string_agg(m.rolname, ',' order by m.rolname) from pg_auth_members am join pg_roles m on m.oid = am.roleid where am.member = r.oid), '') as member_of from pg_roles r where r.rolname in ('ops_owner', 'ops_app', 'ops_read') order by 1");
    const before = { grants: await grants(db), roles: await roles() };
    expect(before.roles).toEqual([
      { rolname: "ops_app", rolsuper: false, rolcreaterole: false, rolcreatedb: false, member_of: "" },
      { rolname: "ops_owner", rolsuper: false, rolcreaterole: false, rolcreatedb: false, member_of: "" },
      { rolname: "ops_read", rolsuper: false, rolcreaterole: false, rolcreatedb: false, member_of: "" },
    ]);
    const r = await hosted(folder, db, ["--environment", "production"]);
    expect(r.code, r.err.join("\n")).toBe(0);
    expect(await grants(db)).toEqual(before.grants);
    expect(await roles()).toEqual(before.roles);
    // The staff change log's trigger is back as it was: on, always.
    expect(await owner(db, "select tgenabled::text as e from pg_trigger where tgname = 'staff_change_log'")).toEqual([{ e: "A" }]);
  }, 60_000);
});

// ---- the round trip: restore, use the app, copy, restore again -------------------------------------------------

const rpcJson = JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")) as { rpcs: Array<{ name: string }> };
const opsJson = JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")) as { rpcs: Array<{ name: string }> };
const contract = parseRpcContract(mergeOpsContract(rpcJson as never, opsJson as never));

function routerFor(db: TestDb) {
  const router = createRpcRouter({
    contract,
    handlers,
    openDb: () => connect(db.appUrl),
    resolveSession,
    errorPrefixed: ERROR_PREFIXED,
    env: { PIN_PEPPER: PEPPER },
    fetch: (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch,
    now: () => new Date(),
    log: () => undefined,
  });
  return async (rpc: string, args: unknown[]): Promise<any> => {
    const res = await router(new Request(`https://k5.test/rpc/${rpc}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
    const body = (await res.json()) as { ok: boolean; result?: any; error?: { message?: string } };
    if (!body.ok) throw new Error(`${rpc}: ${body.error?.message ?? "failed"}`);
    return body.result;
  };
}

describe("the round trip through the real router: restore, use the app, copy that, restore it into a third database", () => {
  it("sign in, close a till, pay a shift and copy all work after a hosted restore; the copy of that restores and matches; the restore itself adds no change-log row", async () => {
    const store = await createTestDb();
    dbs.push(store);
    await loadFixture(store);
    const app = await connect(store.appUrl);
    for (const [id, code] of [["S_001", "1111"], ["S_003", "3333"], ["S_005", "5555"]] as const) await setPin(app, id, code, PEPPER);
    await app.close();
    const bucket = memoryBackupBucket();
    const first = downloadFolder(bucket, (await copyNow(store, bucket)).folder);
    dirs.push(first);

    const two = await newDb("production");
    const r2 = await hosted(first, two, ["--environment", "production"]);
    expect(r2.err).toEqual([]);
    expect(r2.code).toBe(0);
    // The restore wrote no row of its own in the staff change log: it is the copy's, row for row, and so is the
    // count the "changed outside the app" warning shows (R9): nothing new for the restore itself.
    const log = (d: TestDb) => dumpAll(d.ownerUrl, ["staff_change_log"]);
    expect(await log(two)).toEqual(await log(store));
    const call = routerFor(two);
    const admin = await call("rpcLogin", ["Priya Nair", "1111"]);
    expect(admin.success).toBe(true);
    const shown = await call("rpcGetStaffChangeLog", [admin.token, {}]);
    const outsideAtSource = (await owner<{ n: number }>(store, "select count(*)::int as n from ops.staff_change_log where actor is null and changed_at >= now() - interval '90 days'"))[0]?.n;
    expect(shown.outsideCount).toBe(outsideAtSource);

    // The app's next writes work: every numbered table continues after the restored rows.
    const sam = await call("rpcLogin", ["Sam Patel", "5555"]);
    const opened = await call("rpcOpenShift", [sam.token, { company: "vape", openingCount: 100 }]);
    const sessionId = opened?.sessionId ?? opened?.session?.sessionId ?? opened?.record?.sessionId;
    expect(typeof sessionId).toBe("string");
    await call("rpcCloseShift", [sam.token, { sessionId, cashSales: 200, creditCard: 50, debitCard: 30, physicalCount: 300 }]);
    await call("rpcPayShifts", [admin.token, { staffId: "S_003", amount: 20, method: "cash" }]);
    const auditSeqs = await owner<{ n: number; d: number }>(two, "select count(*)::int as n, count(distinct seq)::int as d from ops.audit_log");
    expect(auditSeqs[0]?.n).toBe(auditSeqs[0]?.d);

    const bucket2 = memoryBackupBucket();
    const second = downloadFolder(bucket2, (await copyNow(two, bucket2)).folder);
    dirs.push(second);
    const three = await newDb("production");
    const r3 = await hosted(second, three, ["--environment", "production"]);
    expect(r3.err).toEqual([]);
    expect(r3.code).toBe(0);
    const a = await dumpAll(two.ownerUrl);
    const b = await dumpAll(three.ownerUrl);
    a["audit_log"] = (a["audit_log"] ?? []).filter((x) => !x.includes('"action": "backup.'));
    for (const t of manifestIn(second).tables) expect(b[t.name], t.name).toEqual(a[t.name]);
    // The till closed and the payment made after the first restore are in the third database.
    expect((await owner(three, "select 1 from ops.till_sessions where session_id = $1", [sessionId])).length).toBe(1);
    // And the third database takes the app's writes too.
    expect((await routerFor(three)("rpcLogin", ["Priya Nair", "1111"])).success).toBe(true);
  }, 240_000);
});

// ---- on this computer: nothing changes ------------------------------------------------------------------------

describe("on this computer the rehearsal is exactly as it was", () => {
  it("no new line (no 'this database says it is', no PIN_PEPPER warning), no flag, no CA; the same lines as the restore's own report", async () => {
    for (const mark of [null, "local"] as const) {
      const db = await newDb(mark);
      const dry = await restore(folder, db.ownerUrl, ["--dry-run"]);
      const real = await restore(folder, db.ownerUrl, []);
      for (const r of [dry, real]) {
        expect(r.err).toEqual([]);
        expect(r.code).toBe(0);
        expect(r.out.some((l) => l.startsWith("this database says it is") || l.includes("PIN_PEPPER"))).toBe(false);
      }
      // What the tool printed is exactly the lines the restore produces: copy, files, one per table and sum, the last line.
      const again = await newDb(mark);
      const lines: string[] = [];
      const report = await restoreNightly({ dir: folder, databaseUrl: again.ownerUrl, out: (l) => lines.push(l) });
      expect(real.out).toEqual(lines);
      expect(lines.length).toBe(2 + report.tables.reduce((n, t) => n + 1 + t.sums.length, 0) + 1);
      expect(lines[lines.length - 1]).toBe(report.finalLine);
    }
  }, 120_000);

  it("the old flag is refused, and its sentence says what to give instead; nothing is read", async () => {
    for (const url of ["postgres://u:p@db.example.com:5432/x", "postgres://ops_owner:local-only-owner@127.0.0.1:5432/x"]) {
      const r = await restore(folder, url, [REMOTE_FLAG]);
      expect(r.code).toBe(1);
      expect(r.out).toEqual([]);
      expect(r.err).toEqual([
        `restore-nightly: ${REMOTE_FLAG} is no longer accepted, and nothing was written. For a database on another computer give instead OPS_DB_CA_CERT_FILE (the database's CA certificate file) and --environment with what the database says it is: see "If the hosted database is lost: a real recovery" in docs/guides/restore-a-nightly-copy.md.`,
      ]);
      expect(r.err.join("")).not.toContain("local-only-owner");
    }
  });
});

// ---- the old purchase list: the same "which database" rule -------------------------------------------------------

const NOW = new Date("2026-11-27T15:00:00.000Z");
function workbook(): string {
  const dir = mkdtempSync(join(tmpdir(), "k5-book-"));
  dirs.push(dir);
  mkdirSync(dir, { recursive: true });
  const p = join(dir, "purchases.xlsx");
  const day = (y: number, m: number, d: number) => torontoWallToInstant(y, m, d, 0, 0, 0, 0);
  writeFileSync(p, buildWorkbook({ sheets: [{ name: "Purchase Invoices", grid: [["Date", "Supplier Name", "Amount", "Item"], [day(2026, 3, 2), "Quillmere Stores", 12.5, null], [day(2026, 4, 1), "Quillmere Stores", 30, "shelf"]] }] }));
  return p;
}
async function purchasesDb(mark: Mark): Promise<TestDb> {
  const db = await newDb(mark);
  await owner(db, "select set_config('ops.actor', 'test:k5', false); insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S_001', 'Ada Quill', true, 'admin', 'cstore,vape')");
  return db;
}
async function purchases(db: TestDb, args: string[], env: Env = {}, elsewhere = false): Promise<Ran & { rows: number }> {
  const out: string[] = [];
  const err: string[] = [];
  const report = mkdtempSync(join(tmpdir(), "k5-report-"));
  dirs.push(report);
  const code = await purchasesMain(
    [workbook(), "--as", "S_001", "--report", join(report, "r"), ...args],
    { OPS_DB_APP_URL: elsewhere ? front.via(db.appUrl) : db.appUrl, ...env },
    { out: (l) => out.push(l), err: (l) => err.push(l) },
    elsewhere ? { now: () => NOW, isLocal: NOT_LOCAL } : { now: () => NOW },
  );
  const rows = (await owner<{ n: number }>(db, "select count(*)::int as n from ops.legacy_purchases"))[0]?.n ?? -1;
  return { code, out, err, rows };
}

describe("import:purchases writes only to the database the command names", () => {
  it("a database that says production: refused without --environment (a dry run too) and with another; written with --environment production", async () => {
    const db = await purchasesDb("production");
    for (const extra of [[], ["--dry-run"]]) {
      const r = await purchases(db, extra);
      expect(r.code).toBe(1);
      expect(r.out).toEqual(["this database says it is: production"]);
      expect(r.err).toEqual(["import-purchases: this database says it is production, so nothing was written: to write to it, add --environment production to the command (a dry run needs it too)."]);
      expect(r.rows).toBe(0);
    }
    const wrong = await purchases(db, ["--environment", "staging"]);
    expect(wrong.code).toBe(1);
    expect(wrong.err.join("\n")).toContain("this database says it is production, but --environment staging was given");
    expect(wrong.rows).toBe(0);
    const ok = await purchases(db, ["--environment", "production"]);
    expect(ok.err).toEqual([]);
    expect(ok.code).toBe(0);
    expect(ok.out[0]).toBe("this database says it is: production");
    expect(ok.out[ok.out.length - 1]).toBe("committed: 2 rows are in the old purchase list.");
    expect(ok.rows).toBe(2);
  }, 60_000);

  it("on this computer, not marked or local: no flag needed, the line first", async () => {
    for (const mark of [null, "local"] as const) {
      const db = await purchasesDb(mark);
      const r = await purchases(db, []);
      expect(r.code).toBe(0);
      expect(r.out[0]).toBe(`this database says it is: ${mark === null ? "not marked" : "local"}`);
      expect(r.rows).toBe(2);
    }
  }, 60_000);

  it("elsewhere: over checked TLS; unmarked is refused; marked production is written with the flag; no CA sends nothing", async () => {
    const unmarked = await purchasesDb(null);
    let before = { ...front.counts };
    const u = await purchases(unmarked, ["--environment", "production"], { OPS_DB_CA_CERT_FILE: front.caFile }, true);
    expect(u.code).toBe(1);
    expect(u.out).toEqual(["this database says it is: not marked"]);
    expect(u.err.join("\n")).toContain("import-purchases: this database is on another computer and does not say which environment it is, so nothing was written");
    expect(front.counts.tls - before.tls).toBe(1);
    expect(u.rows).toBe(0);

    const prod = await purchasesDb("production");
    before = { ...front.counts };
    const none = await purchases(prod, ["--environment", "production"], {}, true);
    expect(none.code).toBe(1);
    expect(none.err.join("\n")).toContain("no CA certificate was given");
    expect(front.counts.tcp - before.tcp).toBe(0);
    const p = await purchases(prod, ["--environment", "production"], { OPS_DB_CA_CERT_FILE: front.caFile }, true);
    expect(p.err).toEqual([]);
    expect(p.code).toBe(0);
    expect(front.counts.tls - before.tls).toBe(1);
    expect(front.counts.plain - before.plain).toBe(0);
    expect(p.rows).toBe(2);
    for (const r of [u, none, p]) expect([...r.out, ...r.err].join("\n")).not.toContain("local-only-app");
  }, 60_000);

  it("the old warning flag is still accepted, says it is no longer needed, and changes nothing: an unmarked database elsewhere is still refused", async () => {
    const db = await purchasesDb(null);
    const r = await purchases(db, [PURCHASES_FLAG], { OPS_DB_CA_CERT_FILE: front.caFile }, true);
    expect(r.code).toBe(1);
    expect(r.out[0]).toBe(
      `note: ${PURCHASES_FLAG} is no longer needed, and changes nothing: a database on another computer is reached only over TLS with its certificate checked (OPS_DB_CA_CERT_FILE), and written only when --environment names what it says it is.`,
    );
    expect(r.out[1]).toBe("this database says it is: not marked");
    expect(r.rows).toBe(0);
  }, 60_000);
});
