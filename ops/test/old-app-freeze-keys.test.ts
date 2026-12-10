// Card K1 (ADR-0044): the old app's freeze settings never reach, and never steer, the Operations app.
//
// The owner sets app_read_only to TRUE (and app_moved_to_url) in the Sheet BEFORE downloading it, so
// the export carries both keys. Here:
//   - the import leaves both rows out on purpose and counts them where it counts the keys it leaves
//     out; the Sheet-against-database check expects them left out by its OWN statement of the rule;
//     the fixture workbook imports with zero rejects and reconciles with zero differences, with the
//     two keys (frozen values) and without them;
//   - planted in ops.config anyway, the Operations app reads neither: a write works, no answer
//     carries a read-only field, and the Settings screen does not offer them.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import { configKeyLeftOut, type SheetTab } from "../src/import/sheet-to-db";
import { leftOutConfigKeys } from "../src/import/rules";
import * as settings from "../src/modules/settings";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { exportWorkbook } from "../tools/export-sheet";
import { main as importMain } from "../tools/import";
import { main as reconcileMain } from "../tools/reconcile-import";
import { createTestDb, type TestDb } from "./helpers/db";
import { bootFixture, type BootedFixture } from "./helpers/fixture";
import { buildWorkbook, type WCell, type WSheet } from "./helpers/xlsx-write";

const KEYS = ["app_read_only", "app_moved_to_url"] as const;
const FROZEN: Record<(typeof KEYS)[number], string> = { app_read_only: "TRUE", app_moved_to_url: "https://ops.example.test/" };

// ── The import's rule, and the report's count ─────────────────

describe("the import leaves the two old-app settings out on purpose", () => {
  it("both keys, whatever their case or spaces, are left out", () => {
    for (const k of KEYS) {
      expect(configKeyLeftOut(k), k).toBe(true);
      expect(configKeyLeftOut(` ${k.toUpperCase()} `), k).toBe(true);
    }
  });

  it("the report lists them by name and row, never their value", () => {
    const raw: SheetTab = {
      tab: "config",
      header: ["key", "value", "description"],
      rows: [
        ["session_hours", "24", ""],
        ["app_read_only", "TRUE", ""],
        ["app_moved_to_url", "https://ops.example.test/", ""],
      ],
    };
    const listed = leftOutConfigKeys(raw);
    expect(listed).toEqual([
      { row: 4, key: "app_read_only" },
      { row: 5, key: "app_moved_to_url" },
    ]);
    expect(JSON.stringify(listed)).not.toContain("ops.example.test");
  });
});

// ── The fixture workbook, end to end ──────────────────────────

const PEPPER = "freeze-keys-test-pepper-0123456789";
const root = mkdtempSync(join(tmpdir(), "k1-"));
let counter = 0;
const fresh = (name: string): string => join(root, `${name}-${++counter}`);
const dbs: TestDb[] = [];
afterAll(async () => {
  await Promise.all(dbs.map((d) => d.drop().catch(() => undefined)));
  rmSync(root, { recursive: true, force: true });
});

let boot: BootedFixture;
beforeAll(() => {
  boot = bootFixture();
}, 120_000);

function asSheet(t: SheetTab): WSheet {
  const cell = (v: unknown): WCell => (v === "" || v === null || v === undefined ? undefined : (v as WCell));
  return { name: t.tab, hidden: t.tab.startsWith("_"), grid: [[`StoreOps ${t.tab}`], t.header.map(cell), ...t.rows.map((r) => r.map(cell))] };
}

/** The fixture's tabs with the config tab's two freeze rows set (`values`) or removed (null). */
function fixtureWith(values: Record<string, string> | null): SheetTab[] {
  const tabs: SheetTab[] = structuredClone(boot.tabs);
  const config = tabs.find((t) => t.tab === "config")!;
  const keyAt = config.header.findIndex((h) => String(h).trim() === "key");
  const valueAt = config.header.findIndex((h) => String(h).trim() === "value");
  if (values === null) {
    config.rows = config.rows.filter((r) => !(KEYS as readonly string[]).includes(String(r[keyAt])));
  } else {
    for (const k of KEYS) {
      const row = config.rows.find((r) => String(r[keyAt]) === k);
      if (!row) throw new Error(`the fixture's config tab has no ${k} row (Setup.gs defaults)`);
      row[valueAt] = values[k];
    }
  }
  return tabs;
}

async function importAndReconcile(tabs: SheetTab[]): Promise<{ importCode: number; importErr: string; report: Record<string, any>; db: TestDb; reconcileCode: number; reconcileOut: string; reconcileJson: Record<string, any> }> {
  const book = join(root, `book-${++counter}.xlsx`);
  writeFileSync(book, buildWorkbook({ sheets: tabs.map(asSheet) }));
  const dir = fresh("export");
  exportWorkbook(book, dir);
  const db = await createTestDb();
  dbs.push(db);
  const reportDir = fresh("import-report");
  const err: string[] = [];
  const importCode = await importMain([dir, "--report", reportDir], { OPS_DB_APP_URL: db.appUrl, PIN_PEPPER: PEPPER }, { out: () => undefined, err: (l) => err.push(l) });
  const report = JSON.parse(readFileSync(join(reportDir, "import-report.json"), "utf8")) as Record<string, any>;
  const out: string[] = [];
  const outDir = fresh("reconcile");
  const reconcileCode = await reconcileMain([dir, "--import-report", join(reportDir, "import-report.json"), "--out", outDir], { OPS_DB_READ_URL: db.readUrl }, { out: (l) => out.push(l), err: (l) => out.push(l) });
  const reconcileJson = JSON.parse(readFileSync(join(outDir, "reconcile-report.json"), "utf8")) as Record<string, any>;
  return { importCode, importErr: err.join("\n"), report, db, reconcileCode, reconcileOut: out.join("\n"), reconcileJson };
}

async function configKeysIn(db: TestDb): Promise<string[]> {
  const c = new pg.Client({ connectionString: db.readUrl });
  await c.connect();
  try {
    return (await c.query<{ key: string }>("select key from ops.config order by key")).rows.map((r) => r.key);
  } finally {
    await c.end();
  }
}

describe("the fictional fixture through export, import and the check", () => {
  it("frozen (both keys set): zero rejects, both rows left out and counted, zero differences", async () => {
    const r = await importAndReconcile(fixtureWith(FROZEN));
    expect(r.importCode, r.importErr).toBe(0);
    expect(r.report["totals"]["rejected"]).toBe(0);
    const leftOut = (r.report["rules"]["configKeysLeftOut"] as { key: string }[]).map((k) => k.key);
    expect(leftOut).toEqual(expect.arrayContaining([...KEYS]));
    const keys = await configKeysIn(r.db);
    for (const k of KEYS) expect(keys, k).not.toContain(k);
    expect(r.reconcileCode, r.reconcileOut).toBe(0);
    expect(r.reconcileJson["unexplainedDifferences"]).toBe(0);
  }, 180_000);

  it("without the two rows (a Sheet that never had them): the same, two fewer left out", async () => {
    const r = await importAndReconcile(fixtureWith(null));
    expect(r.importCode, r.importErr).toBe(0);
    expect(r.report["totals"]["rejected"]).toBe(0);
    const leftOut = (r.report["rules"]["configKeysLeftOut"] as { key: string }[]).map((k) => k.key);
    for (const k of KEYS) expect(leftOut).not.toContain(k);
    expect(r.reconcileCode, r.reconcileOut).toBe(0);
    expect(r.reconcileJson["unexplainedDifferences"]).toBe(0);
  }, 180_000);
});

// ── The Operations app never reads them ──────────────────────

describe("planted in ops.config, the Operations app ignores both", () => {
  let testDb: TestDb;
  let db: Db & { close(): Promise<void> };
  let owner: Db & { close(): Promise<void> };
  const clock = new Date("2026-09-12T12:00:00-04:00");
  const contract = parseRpcContract(
    mergeOpsContract(
      JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
      JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
    ),
  );
  const noNetwork = (() => Promise.reject(new Error("no network in this test"))) as unknown as typeof fetch;
  async function call(name: string, args: unknown[]): Promise<{ ok: boolean; result?: any; error?: { message: string } }> {
    const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => clock, log: () => undefined, fetch: noNetwork });
    const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
    return (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
  }
  const token = async (staffId: string): Promise<string> => (await createSession(db, staffId, Config.fromRows([]), clock)).token;

  beforeAll(async () => {
    testDb = await createTestDb();
    dbs.push(testDb);
    db = await connect(testDb.appUrl);
    owner = await connect(testDb.ownerUrl);
    for (const s of [
      ["S_001", "Ada Quill", 25, "admin"],
      ["S_003", "Cleo Marsh", 20, "employee"],
    ])
      await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,'cstore,vape')", s);
    for (const [k, v] of Object.entries({ vape_default_opening_float: "100", ...FROZEN })) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  });
  afterAll(async () => {
    await db?.close();
    await owner?.close();
  });

  it("a till opens and closes as always, and no answer carries a read-only field", async () => {
    const t = await token("S_003");
    const opened = await call("rpcOpenShift", [t, { company: "vape", openingCount: 100 }]);
    expect(opened.ok, opened.error?.message).toBe(true);
    const closed = await call("rpcCloseShift", [t, { sessionId: opened.result.sessionId, cashSales: 40, creditCardSales: 10, debitCardSales: 5, miscCashSales: 0, miscCreditSales: 0, miscDebitSales: 0, physicalCount: 140 }]);
    expect(closed.ok, closed.error?.message).toBe(true);
    const answers = [await call("rpcGetBootstrap", [t]), await call("rpcGetActiveStaffForLogin", []), await call("rpcGetMyShiftState", [t]), opened, closed];
    for (const a of answers) {
      expect(a.ok, a.error?.message).toBe(true);
      expect(JSON.stringify(a.result)).not.toMatch(/readOnly|read_only|ops\.example\.test|StoreOps has moved/);
    }
  });

  it("the Settings screen does not offer them, and saving one is refused", async () => {
    const listed = await settings.list(db, {}, clock);
    const shown = [...listed.settings.map((s) => s.key), ...listed.other.map((o) => o.key), ...listed.secrets.map((s) => s.key)];
    for (const k of KEYS) expect(shown, k).not.toContain(k);
    for (const k of KEYS) {
      await expect(withTransaction(db, (tx) => settings.update(tx, { key: k, value: "FALSE", actorId: "S_001" }, { now: clock }))).rejects.toThrow(/old app/);
    }
  });

  it("no code of the Operations app reads either key (only the import's and the check's left-out rules and the Settings screen's hidden list name them)", () => {
    const srcDir = fileURLToPath(new URL("../src", import.meta.url));
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts")) files.push(p);
      }
    };
    walk(srcDir);
    const allowed = ["import/sheet-to-db.ts", "cutover/compare.ts", "modules/settings.ts"];
    const naming = files.filter((f) => /app_read_only|app_moved_to_url/.test(readFileSync(f, "utf8"))).map((f) => f.slice(srcDir.length + 1));
    expect(naming.filter((f) => !allowed.includes(f))).toEqual([]);
    expect(naming.sort()).toEqual([...allowed].sort());
  });
});
