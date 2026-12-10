// Card K4: the owner's tools reach a hosted database only over checked TLS, and say which database they are in.
//
// On the morning of the switch the owner runs the Sheet import and the check from their own computer against the
// hosted production database. These tests prove, against a real database:
//
//   1. THE CONNECTION. A database that is not on this computer is reached only over TLS, with the server's
//      certificate checked against the CA the owner gives (OPS_DB_CA_CERT_FILE, or OPS_DB_CA_CERT): the right CA
//      connects and the whole import and check run over TLS; another CA is refused in words; no CA, or an address
//      that asks for unchecked or no TLS, is refused before a single byte is sent. A database on this computer is
//      connected to exactly as before (plain).
//   2. THE MARK. The import and set-pin print "this database says it is: ..." before writing; a database that says
//      staging or production is written only with --environment naming it (a dry run too); an unmarked database
//      elsewhere is refused; "nothing was written" is checked by counting rows. The check prints the line and
//      needs no flag.
//
// THE TLS SERVER. A name that is not local cannot be made to resolve here without editing the hosts file, so the
// tools are told "this host is not local" (their `isLocal` dependency, as the migration runner's tests use
// "localhost" with a CA) and reach the server as `localhost`, the name in its certificate. Two servers:
//   - always: a small TLS front made here (certificates made by openssl from a throwaway CA) that answers the
//     Postgres SSL request, completes the handshake with the tool and passes the decrypted bytes on to the local
//     Postgres. It counts every connection and every completed handshake, so "nothing was sent" is a count of 0.
//   - when OPS_TEST_PG_TLS_CA names the CA file of a local Postgres started with ssl=on and a certificate for
//     `localhost` signed by it (and OPS_TEST_PG_TLS_WRONG_CA another CA's file): that server itself, and the
//     server's own pg_stat_ssl says the tool's connection is TLS. CI's Postgres has no TLS, so there it is skipped
//     (the front above still runs); docs/guides/testing.md is not needed to run it.
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OPS_ONLY_TABLES } from "../src/cutover/compare";
import { readCaCert, TlsSettingError, toolClientConfig } from "../src/db/tls";
import { readContract } from "../src/import/load";
import type { SheetTab } from "../src/import/sheet-to-db";
import { exportWorkbook } from "../tools/export-sheet";
import { main as importMain } from "../tools/import";
import { main as checkMain } from "../tools/reconcile-import";
import { main as envTool } from "../tools/environment";
import { main as setPinMain } from "../tools/set-pin";
import { createTestDb, superuserUrl, type TestDb } from "./helpers/db";
import { bootFixture, type BootedFixture } from "./helpers/fixture";
import { buildWorkbook, type WCell, type WSheet } from "./helpers/xlsx-write";

const PEPPER = "k4-test-pepper-0123456789abcdef";
const contract = readContract();
const LOADED_TABLES = Object.keys(contract.tables).filter((t) => !OPS_ONLY_TABLES.includes(t) && t !== "stores");
const NOT_LOCAL = (): boolean => false;

const root = mkdtempSync(join(tmpdir(), "k4-"));
let counter = 0;
const fresh = (name: string): string => join(root, `${name}-${++counter}`);

function openssl(args: string[]): void {
  execFileSync("openssl", args, { cwd: root, stdio: "pipe" });
}
function makeCa(name: string): string {
  openssl(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.crt`, "-days", "2", "-subj", `/CN=${name} k4 test CA`]);
  return join(root, `${name}.crt`);
}

// ---- the fixture export ---------------------------------------------------------------------------------------

let boot: BootedFixture;
let exportDir: string;
function asSheet(t: SheetTab): WSheet {
  const cell = (v: unknown): WCell => (v === "" || v === null || v === undefined ? undefined : (v as WCell));
  return { name: t.tab, hidden: t.tab.startsWith("_"), grid: [[`StoreOps ${t.tab}`], t.header.map(cell), ...t.rows.map((r) => r.map(cell))] };
}

// ---- databases ------------------------------------------------------------------------------------------------

const dbs: TestDb[] = [];
async function newDb(mark: "staging" | "production" | "local" | null): Promise<TestDb> {
  const d = await createTestDb();
  dbs.push(d);
  if (mark !== null) {
    await sql(d.ownerUrl, "insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (true, $1, now(), 'unknown', 'owner')", [mark]);
  }
  return d;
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
/** Rows in every table the import loads: 0 means nothing was written. */
async function rowsIn(db: TestDb): Promise<number> {
  let n = 0;
  for (const t of LOADED_TABLES) n += ((await sql(db.ownerUrl, `select count(*)::int as n from ops."${t}"`))[0] as { n: number }).n;
  return n;
}
/** The same address with another host and port. */
function via(url: string, host: string, port?: number): string {
  const u = new URL(url);
  u.hostname = host;
  if (port !== undefined) u.port = String(port);
  return u.toString();
}

// ---- the TLS front --------------------------------------------------------------------------------------------

interface Front {
  port: number;
  /** TCP connections made to it. */
  tcp: number;
  /** TLS handshakes completed (the tool checked the certificate and went on). */
  tls: number;
  /** Connections that spoke plain Postgres (no SSL request). */
  plain: number;
}
const SSL_REQUEST = 80877103;
let front: Front;
let frontServer: Server;
let superHost: string;
let superPort: number;

function startFront(key: Buffer, cert: Buffer): Promise<void> {
  front = { port: 0, tcp: 0, tls: 0, plain: 0 };
  const upstream = (): Socket => createConnection({ host: superHost, port: superPort });
  frontServer = createServer((socket) => {
    front.tcp++;
    socket.on("error", () => undefined);
    socket.once("data", (first: Buffer) => {
      if (first.length >= 8 && first.readInt32BE(4) === SSL_REQUEST) {
        socket.write("S");
        const secure = new TLSSocket(socket, { isServer: true, key, cert });
        secure.on("error", () => undefined);
        secure.on("secure", () => {
          front.tls++;
          const up = upstream();
          up.on("error", () => secure.destroy());
          secure.on("close", () => up.destroy());
          up.on("close", () => secure.destroy());
          secure.pipe(up);
          up.pipe(secure);
        });
      } else {
        front.plain++;
        const up = upstream();
        up.on("error", () => socket.destroy());
        up.write(first);
        socket.pipe(up);
        up.pipe(socket);
      }
    });
  });
  return new Promise((resolve) => {
    frontServer.listen(0, "127.0.0.1", () => {
      front.port = (frontServer.address() as AddressInfo).port;
      resolve();
    });
  });
}

let caFile: string;
let caText: string;
let otherCaFile: string;

beforeAll(async () => {
  boot = bootFixture();
  const book = join(root, "book.xlsx");
  writeFileSync(book, buildWorkbook({ sheets: boot.tabs.map(asSheet) }));
  exportDir = fresh("export");
  exportWorkbook(book, exportDir);

  caFile = makeCa("ca");
  caText = readFileSync(caFile, "utf8");
  otherCaFile = makeCa("other");
  writeFileSync(join(root, "ext.cnf"), "subjectAltName=DNS:localhost\n");
  openssl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=localhost"]);
  openssl(["x509", "-req", "-in", "srv.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.crt", "-days", "2", "-extfile", "ext.cnf"]);
  const su = new URL(superuserUrl());
  superHost = su.hostname;
  superPort = Number(su.port || 5432);
  await startFront(readFileSync(join(root, "srv.key")), readFileSync(join(root, "srv.crt")));
}, 120_000);

afterAll(async () => {
  await new Promise<void>((resolve) => frontServer.close(() => resolve()));
  await Promise.all(dbs.map((d) => d.drop().catch(() => undefined)));
  rmSync(root, { recursive: true, force: true });
});

// ---- running the tools ----------------------------------------------------------------------------------------

interface Ran {
  code: number;
  out: string;
  err: string;
  report: string;
}
type Env = Record<string, string | undefined>;
async function runImport(url: string, args: string[], env: Env = {}, local = true): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const report = fresh("report");
  const code = await importMain([exportDir, ...args, "--report", report], { OPS_DB_APP_URL: url, PIN_PEPPER: PEPPER, ...env }, { out: (l) => out.push(l), err: (l) => err.push(l) }, local ? {} : { isLocal: NOT_LOCAL });
  return { code, out: out.join("\n"), err: err.join("\n"), report };
}
async function runCheck(url: string, importReport: string, env: Env = {}, local = true): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const dir = fresh("check");
  const code = await checkMain([exportDir, "--import-report", join(importReport, "import-report.json"), "--out", dir], { OPS_DB_READ_URL: url, ...env }, { out: (l) => out.push(l), err: (l) => err.push(l) }, local ? {} : { isLocal: NOT_LOCAL });
  return { code, out: out.join("\n"), err: err.join("\n"), report: dir };
}
async function runSetPin(url: string, args: string[], env: Env = {}, local = true): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await setPinMain(args, { OPS_DB_APP_URL: url, PIN_PEPPER: PEPPER, ...env }, { out: (l) => out.push(l), err: (l) => err.push(l) }, local ? {} : { isLocal: NOT_LOCAL });
  return { code, out: out.join("\n"), err: err.join("\n"), report: "" };
}
/** Nothing the tools print may hold an address, a password or the CA's text. */
function noSecrets(r: Ran, db: TestDb): void {
  const all = `${r.out}\n${r.err}`;
  for (const s of [db.appUrl, db.readUrl, db.ownerUrl, "local-only-app", "local-only-read", "local-only-owner", "BEGIN CERTIFICATE", db.name]) expect(all, s).not.toContain(s);
}

// ---- 1. the connection: the TLS front --------------------------------------------------------------------------

describe("a database that is not on this computer: TLS with the certificate checked, or nothing", () => {
  let imported: { db: TestDb; report: string };

  it("the right CA (as a file): the import connects over TLS, says which database it is, and commits", async () => {
    const db = await newDb("production");
    const before = { ...front };
    const r = await runImport(via(db.appUrl, "localhost", front.port), ["--environment", "production", "--accept-rejects", "0"], { OPS_DB_CA_CERT_FILE: caFile }, false);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out.split("\n")[0]).toBe("this database says it is: production");
    expect(r.out).toContain("committed.");
    expect(front.tls - before.tls).toBe(1);
    expect(front.plain - before.plain).toBe(0);
    expect(await rowsIn(db)).toBeGreaterThan(1500);
    noSecrets(r, db);
    imported = { db, report: r.report };
  }, 180_000);

  it("the right CA (as text): the check connects over TLS, prints the line, needs no flag, and finds no difference", async () => {
    const before = { ...front };
    const r = await runCheck(via(imported.db.readUrl, "localhost", front.port), imported.report, { OPS_DB_CA_CERT: caText }, false);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out.split("\n")[0]).toBe("this database says it is: production");
    expect(r.out).toContain("RESULT: no unexplained difference.");
    expect(front.tls - before.tls).toBe(1);
    expect(front.plain - before.plain).toBe(0);
    noSecrets(r, imported.db);
  }, 120_000);

  it("another CA: the import and the check are refused in words; nothing is written", async () => {
    const db = await newDb("production");
    const before = { ...front };
    const a = await runImport(via(db.appUrl, "localhost", front.port), ["--environment", "production"], { OPS_DB_CA_CERT_FILE: otherCaFile }, false);
    expect(a.code).toBe(1);
    expect(a.err).toMatch(/could not connect to the database: the database's certificate could not be verified \([A-Z_]+\): check that OPS_DB_CA_CERT \(or the file OPS_DB_CA_CERT_FILE names\) holds the CA certificate/);
    expect(a.err).toContain("Nothing was written.");
    expect(a.out).toBe("");
    const c = await runCheck(via(imported.db.readUrl, "localhost", front.port), imported.report, { OPS_DB_CA_CERT_FILE: otherCaFile }, false);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/certificate could not be verified/);
    expect(front.tls - before.tls).toBe(0);
    expect(front.plain - before.plain).toBe(0);
    expect(await rowsIn(db)).toBe(0);
    noSecrets(a, db);
    noSecrets(c, imported.db);
  }, 60_000);

  it("no CA: refused before a single byte is sent (no connection is even opened), in one sentence", async () => {
    const db = await newDb("production");
    const before = { ...front };
    for (const env of [{}, { OPS_DB_CA_CERT: "  " }]) {
      const a = await runImport(via(db.appUrl, "localhost", front.port), ["--environment", "production", "--dry-run"], env, false);
      expect(a.code).toBe(1);
      expect(a.err).toBe(
        "import-sheet: the database is on another computer and no CA certificate was given, so its certificate cannot be checked: set OPS_DB_CA_CERT_FILE to the CA certificate file downloaded from Supabase (Database settings, SSL configuration). Nothing was written.",
      );
      const c = await runCheck(via(imported.db.readUrl, "localhost", front.port), imported.report, env, false);
      expect(c.code).toBe(1);
      expect(c.err).toMatch(/^reconcile-import: the database is on another computer and no CA certificate was given/);
      noSecrets(a, db);
      noSecrets(c, imported.db);
    }
    expect(front.tcp - before.tcp).toBe(0);
    expect(await rowsIn(db)).toBe(0);
  }, 60_000);

  it("an address that asks for no TLS or unchecked TLS is refused, with the right CA given, before anything is sent", async () => {
    const db = await newDb("production");
    const before = { ...front };
    for (const mode of ["disable", "no-verify", "allow", "prefer"]) {
      const a = await runImport(`${via(db.appUrl, "localhost", front.port)}?sslmode=${mode}`, ["--environment", "production"], { OPS_DB_CA_CERT_FILE: caFile }, false);
      expect(a.code, mode).toBe(1);
      expect(a.err).toContain(`asks for sslmode ${mode}, which would not check the server's certificate`);
      const c = await runCheck(`${via(imported.db.readUrl, "localhost", front.port)}?sslmode=${mode}`, imported.report, { OPS_DB_CA_CERT_FILE: caFile }, false);
      expect(c.code, mode).toBe(1);
      expect(c.err).toContain(`asks for sslmode ${mode}`);
      noSecrets(a, db);
    }
    expect(front.tcp - before.tcp).toBe(0);
    expect(await rowsIn(db)).toBe(0);
  }, 60_000);

  it("the CA as a file and as text: both given and different is refused; the same certificate twice is fine; an unreadable file names the variable only", async () => {
    const db = await newDb("production");
    const before = { ...front };
    const both = await runImport(via(db.appUrl, "localhost", front.port), ["--environment", "production", "--dry-run"], { OPS_DB_CA_CERT_FILE: caFile, OPS_DB_CA_CERT: readFileSync(otherCaFile, "utf8") }, false);
    expect(both.code).toBe(1);
    expect(both.err).toContain("OPS_DB_CA_CERT and OPS_DB_CA_CERT_FILE are both set and hold different certificates: set only one of them");
    const missing = join(root, "no-such-dir", "prod-ca.crt");
    const gone = await runImport(via(db.appUrl, "localhost", front.port), ["--environment", "production", "--dry-run"], { OPS_DB_CA_CERT_FILE: missing }, false);
    expect(gone.code).toBe(1);
    expect(gone.err).toContain("OPS_DB_CA_CERT_FILE names a file that cannot be read (ENOENT)");
    expect(gone.err).not.toContain("no-such-dir");
    expect(front.tcp - before.tcp).toBe(0);
    // the same certificate, with Windows line ends and quotes round the path as Command Prompt keeps them
    const crlf = join(root, "ca-crlf.crt");
    writeFileSync(crlf, `\uFEFF${caText.replace(/\n/g, "\r\n")}`);
    const same = await runImport(via(db.appUrl, "localhost", front.port), ["--environment", "production", "--dry-run"], { OPS_DB_CA_CERT_FILE: `"${crlf}"`, OPS_DB_CA_CERT: caText }, false);
    expect(same.err).toBe("");
    expect(same.code).toBe(0);
    expect(front.tls - before.tls).toBe(1);
    expect(await rowsIn(db)).toBe(0);
  }, 120_000);

  it("readCaCert: not a certificate is refused naming the variable, never quoting the file", () => {
    const notPem = join(root, "not-a-cert.txt");
    writeFileSync(notPem, "secret-looking-MARKER");
    expect(() => readCaCert({ OPS_DB_CA_CERT_FILE: notPem })).toThrow(TlsSettingError);
    try {
      readCaCert({ OPS_DB_CA_CERT_FILE: notPem });
    } catch (e) {
      expect((e as Error).message).toMatch(/^OPS_DB_CA_CERT_FILE is not a certificate file in PEM text/);
      expect((e as Error).message).not.toContain("MARKER");
    }
    expect(readCaCert({})).toBeUndefined();
    expect(readCaCert({ OPS_DB_CA_CERT: caText })).toBe(readCaCert({ OPS_DB_CA_CERT_FILE: caFile }));
  });

  it("Supabase's Transaction pooler (port 6543) is refused in words, before anything is sent; the Session pooler (5432) is not", () => {
    const tx = "postgresql://ops_app.abcdefghijklmnopqrst:pw-MARKER@aws-0-ca-central-1.pooler.supabase.com:6543/postgres";
    expect(() => toolClientConfig(tx, { caCert: caText })).toThrow(/Transaction pooler \(port 6543\).*Session pooler address \(port 5432\)/);
    try {
      toolClientConfig(tx, { caCert: caText });
    } catch (e) {
      expect((e as Error).message).not.toContain("pw-MARKER");
      expect((e as Error).message).not.toContain("pooler.supabase.com");
    }
    // The session pooler: the user name carries the project; nothing here reads it (who signed in is asked of the database).
    expect(toolClientConfig(tx.replace(":6543/", ":5432/"), { caCert: caText })).toMatchObject({ ssl: { ca: caText, rejectUnauthorized: true } });
  });
});

describe("a database on this computer: exactly as before", () => {
  it("no CA, no flag: plain (the front is not used), the import commits and the check finds no difference; one new line each", async () => {
    const db = await newDb(null);
    const before = { ...front };
    const r = await runImport(db.appUrl, []);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out.split("\n")[0]).toBe("this database says it is: not marked");
    expect(r.out).toContain("committed.");
    expect(r.out.split("\n").filter((l) => l.startsWith("this database says it is:"))).toHaveLength(1);
    const c = await runCheck(db.readUrl, r.report);
    expect(c.code).toBe(0);
    expect(c.out.split("\n")[0]).toBe("this database says it is: not marked");
    expect(c.out).toContain("RESULT: no unexplained difference.");
    expect(front.tcp - before.tcp).toBe(0);
    // the settings the tool uses for it: the connection string alone, no TLS (as before card K4)
    expect(toolClientConfig(db.appUrl, {})).toEqual({ connectionString: db.appUrl });
  }, 180_000);
});

// ---- 2. the mark -----------------------------------------------------------------------------------------------

describe("the import writes only to the database the command names", () => {
  it("a database that says production, with no --environment: refused in one sentence, nothing written; a dry run too", async () => {
    const db = await newDb("production");
    for (const extra of [[], ["--dry-run"]]) {
      const r = await runImport(db.appUrl, extra);
      expect(r.code).toBe(1);
      expect(r.out).toBe("this database says it is: production");
      expect(r.err).toBe("import-sheet: this database says it is production, so nothing was written: to write to it, add --environment production to the command (a dry run needs it too).");
      noSecrets(r, db);
    }
    expect(await rowsIn(db)).toBe(0);
  }, 60_000);

  it("--environment that is not what the database says: refused, nothing written (a dry run too)", async () => {
    const db = await newDb("production");
    for (const extra of [[], ["--dry-run"]]) {
      const r = await runImport(db.appUrl, ["--environment", "staging", ...extra]);
      expect(r.code).toBe(1);
      expect(r.err).toBe("import-sheet: this database says it is production, but --environment staging was given, so nothing was written: point the tool at the staging database, or give --environment production if this is the database you mean.");
    }
    const local = await newDb("local");
    const l = await runImport(local.appUrl, ["--environment", "production", "--dry-run"]);
    expect(l.code).toBe(1);
    expect(l.err).toContain("this database says it is local, but --environment production was given");
    const unmarked = await newDb(null);
    const u = await runImport(unmarked.appUrl, ["--environment=production", "--dry-run"]);
    expect(u.code).toBe(1);
    expect(u.err).toContain("this database says it is not marked, but --environment production was given");
    expect(await rowsIn(db)).toBe(0);
    expect(await rowsIn(local)).toBe(0);
    expect(await rowsIn(unmarked)).toBe(0);
  }, 60_000);

  it("--environment equal to the mark: production and staging go on (here a dry run, so nothing is kept)", async () => {
    for (const mark of ["production", "staging"] as const) {
      const db = await newDb(mark);
      const r = await runImport(db.appUrl, ["--environment", mark, "--dry-run"]);
      expect(r.err).toBe("");
      expect(r.code).toBe(0);
      expect(r.out.split("\n")[0]).toBe(`this database says it is: ${mark}`);
      expect(r.out).toContain("dry run: everything was done and rolled back");
      expect(await rowsIn(db)).toBe(0);
    }
  }, 120_000);

  it("a database that says local needs no flag (and the flag, given, must say local)", async () => {
    const db = await newDb("local");
    const r = await runImport(db.appUrl, ["--dry-run"]);
    expect(r.code).toBe(0);
    expect(r.out.split("\n")[0]).toBe("this database says it is: local");
    const f = await runImport(db.appUrl, ["--dry-run", "--environment", "local"]);
    expect(f.code).toBe(0);
  }, 120_000);

  it("an unmarked database that is not on this computer is refused, whatever the flag; the sentence says the workflow marks it first", async () => {
    const db = await newDb(null);
    for (const extra of [[], ["--dry-run"], ["--environment", "production"]]) {
      const r = await runImport(via(db.appUrl, "localhost", front.port), extra, { OPS_DB_CA_CERT_FILE: caFile }, false);
      expect(r.code).toBe(1);
      expect(r.out).toBe("this database says it is: not marked");
      expect(r.err).toBe(
        "import-sheet: this database is on another computer and does not say which environment it is, so nothing was written: the production workflow marks a hosted database when it first migrates it (docs/guides/hosted-deploy.md); run that first, then this again.",
      );
    }
    expect(await rowsIn(db)).toBe(0);
  }, 60_000);

  it("the arguments: --environment takes staging, production or local only", async () => {
    const db = await newDb(null);
    for (const bad of [["--environment"], ["--environment", "prod"], ["--environment="]]) {
      const r = await runImport(db.appUrl, bad);
      expect(r.code, bad.join(" ")).toBe(2);
      expect(r.err).toMatch(/--environment/);
    }
  });
});

describe("set-pin writes only to the database the command names", () => {
  const hashOf = async (db: TestDb): Promise<unknown> => (await sql(db.ownerUrl, "select pin_hash from ops.staff where staff_id = 'S_K4'"))[0]?.["pin_hash"];
  async function withPerson(mark: "staging" | "production" | "local" | null): Promise<TestDb> {
    const db = await newDb(mark);
    await sql(db.ownerUrl, "select set_config('ops.actor', 'test:k4', false); insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S_K4', 'Kai Tester', true, 'employee', 'vape')");
    return db;
  }

  it("production with no flag, or the wrong flag: refused, the PIN unchanged; with --environment production it is set", async () => {
    const db = await withPerson("production");
    const before = await hashOf(db);
    const a = await runSetPin(db.appUrl, ["S_K4", "4821"]);
    expect(a.code).toBe(1);
    expect(a.out).toBe("this database says it is: production");
    expect(a.err).toBe("refusing: this database says it is production, so nothing was written: to write to it, add --environment production to the command (a dry run needs it too).");
    const b = await runSetPin(db.appUrl, ["S_K4", "4821", "--environment", "staging"]);
    expect(b.code).toBe(1);
    expect(await hashOf(db)).toEqual(before);
    const c = await runSetPin(db.appUrl, ["--environment", "production", "S_K4", "4821"]);
    expect(c).toMatchObject({ code: 0, out: "this database says it is: production\nPIN set for S_K4", err: "" });
    expect(await hashOf(db)).not.toEqual(before);
    for (const r of [a, b, c]) expect(`${r.out}${r.err}`).not.toContain("4821");
  }, 60_000);

  it("an unmarked database on another computer: refused over TLS, the PIN unchanged; without a CA, refused before anything is sent", async () => {
    const db = await withPerson(null);
    const before = { ...front };
    const a = await runSetPin(via(db.appUrl, "localhost", front.port), ["S_K4", "4821"], { OPS_DB_CA_CERT_FILE: caFile }, false);
    expect(a.code).toBe(1);
    expect(a.err).toContain("this database is on another computer and does not say which environment it is");
    expect(front.tls - before.tls).toBe(1);
    const b = await runSetPin(via(db.appUrl, "localhost", front.port), ["S_K4", "4821"], {}, false);
    expect(b.code).toBe(1);
    expect(b.err).toContain("no CA certificate was given");
    expect(front.tcp - before.tcp).toBe(1);
    expect(await hashOf(db)).toBeNull();
    noSecrets(a, db);
    noSecrets(b, db);
  }, 60_000);
});

// ---- the CA from a file for the migrations and environment:set (owner-run too) -------------------------------

describe("the migration tool and environment:set take the CA from a file too", () => {
  it("environment:set over TLS with OPS_DB_CA_CERT_FILE; an unreadable file is one sentence naming the variable", async () => {
    const db = await newDb(null);
    const before = { ...front };
    const out: string[] = [];
    const missing = await envTool(["set", "--from", "unmarked", "--to", "local"], { env: { OPS_DB_OWNER_URL: via(db.ownerUrl, "localhost", front.port), OPS_DB_CA_CERT_FILE: join(root, "gone.crt") }, print: (l) => out.push(l) });
    expect(missing).toBe(1);
    expect(out.join("\n")).toContain("OPS_DB_CA_CERT_FILE names a file that cannot be read (ENOENT)");
    expect(out.join("\n")).not.toContain("gone.crt");
    expect(front.tcp - before.tcp).toBe(0);
    const done = await envTool(["set", "--from", "unmarked", "--to", "local"], { env: { OPS_DB_OWNER_URL: via(db.ownerUrl, "localhost", front.port), OPS_DB_CA_CERT_FILE: caFile }, print: (l) => out.push(l) });
    expect(done, out.join("\n")).toBe(0);
    expect(front.tls - before.tls).toBe(1);
    expect((await sql(db.ownerUrl, "select environment from ops.environment"))[0]?.["environment"]).toBe("local");
  }, 60_000);

  it("npm run db:migrate (a process of its own) over TLS with OPS_DB_CA_CERT_FILE; the file and the text disagreeing is refused", async () => {
    const db = await newDb("local");
    const before = { ...front };
    const migrateTool = fileURLToPath(new URL("../tools/db-migrate.ts", import.meta.url));
    const run = (env: Env): Promise<{ code: number; out: string }> =>
      new Promise((resolve) => {
        execFile(process.execPath, ["--experimental-strip-types", "--no-warnings", migrateTool], { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { PATH: process.env["PATH"], ...env } as NodeJS.ProcessEnv }, (err, stdout, stderr) => {
          resolve({ code: err === null ? 0 : typeof err.code === "number" ? err.code : 1, out: `${stdout}${stderr}` });
        });
      });
    const ok = await run({ OPS_DB_OWNER_URL: via(db.ownerUrl, "localhost", front.port), OPS_DB_CA_CERT_FILE: caFile });
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toContain("nothing to apply: database is up to date");
    expect(front.tls - before.tls).toBeGreaterThanOrEqual(1);
    const clash = await run({ OPS_DB_OWNER_URL: via(db.ownerUrl, "localhost", front.port), OPS_DB_CA_CERT_FILE: caFile, OPS_DB_CA_CERT: readFileSync(otherCaFile, "utf8") });
    expect(clash.code).toBe(1);
    expect(clash.out).toContain("OPS_DB_CA_CERT and OPS_DB_CA_CERT_FILE are both set and hold different certificates");
    expect(clash.out).not.toContain("local-only-owner");
  }, 60_000);
});

// ---- the real server's own word (where a TLS Postgres is available) -------------------------------------------

const REAL_CA = process.env["OPS_TEST_PG_TLS_CA"];
const REAL_WRONG_CA = process.env["OPS_TEST_PG_TLS_WRONG_CA"];

/** While `run` is going, the server's pg_stat_ssl for the tool's connection (as `user`), caught waiting on a lock. */
async function sslSeenByServer<T>(db: TestDb, user: string, table: string, run: () => Promise<T>): Promise<{ ssl: boolean | null; result: T }> {
  const inDb = new URL(superuserUrl());
  inDb.pathname = `/${db.name}`;
  const admin = new pg.Client({ connectionString: inDb.toString() });
  await admin.connect();
  try {
    await admin.query("begin");
    await admin.query(`lock table ops."${table}" in access exclusive mode`);
    const running = run();
    let ssl: boolean | null = null;
    const watch = new pg.Client({ connectionString: superuserUrl() });
    await watch.connect();
    try {
      for (let i = 0; i < 300 && ssl === null; i++) {
        const r = await watch.query<{ ssl: boolean }>(
          "select s.ssl from pg_stat_activity a join pg_stat_ssl s on s.pid = a.pid where a.datname = $1 and a.usename = $2 and a.wait_event_type = 'Lock'",
          [db.name, user],
        );
        if (r.rows.length > 0) ssl = r.rows[0]?.ssl ?? null;
        else await new Promise((res) => setTimeout(res, 50));
      }
    } finally {
      await watch.end();
      await admin.query("rollback");
    }
    return { ssl, result: await running };
  } finally {
    await admin.end();
  }
}

describe.skipIf(REAL_CA === undefined)("against a Postgres started with ssl=on (OPS_TEST_PG_TLS_CA): the server's own pg_stat_ssl", () => {
  it("the import and the check reach it over TLS with the right CA; another CA and no CA are refused; a local address is plain", async () => {
    const db = await newDb("production");
    const remote = (url: string): string => via(url, "localhost");
    const imp = await sslSeenByServer(db, "ops_app", "stores", () => runImport(remote(db.appUrl), ["--environment", "production"], { OPS_DB_CA_CERT_FILE: REAL_CA }, false));
    expect(imp.result.err).toBe("");
    expect(imp.result.out).toContain("committed.");
    expect(imp.ssl).toBe(true);
    const chk = await sslSeenByServer(db, "ops_read", "sales", () => runCheck(remote(db.readUrl), imp.result.report, { OPS_DB_CA_CERT_FILE: REAL_CA }, false));
    expect(chk.result.out).toContain("RESULT: no unexplained difference.");
    expect(chk.ssl).toBe(true);

    const other = await newDb("production");
    if (REAL_WRONG_CA !== undefined) {
      const wrong = await runImport(remote(other.appUrl), ["--environment", "production"], { OPS_DB_CA_CERT_FILE: REAL_WRONG_CA }, false);
      expect(wrong.code).toBe(1);
      expect(wrong.err).toMatch(/certificate could not be verified/);
      const wrongCheck = await runCheck(remote(db.readUrl), imp.result.report, { OPS_DB_CA_CERT_FILE: REAL_WRONG_CA }, false);
      expect(wrongCheck.err).toMatch(/certificate could not be verified/);
    }
    const none = await runImport(remote(other.appUrl), ["--environment", "production"], {}, false);
    expect(none.err).toContain("no CA certificate was given");
    expect(await rowsIn(other)).toBe(0);

    const local = await newDb(null);
    const plain = await sslSeenByServer(local, "ops_app", "stores", () => runImport(local.appUrl, ["--dry-run"]));
    expect(plain.result.code).toBe(0);
    expect(plain.ssl).toBe(false);
  }, 240_000);
});
