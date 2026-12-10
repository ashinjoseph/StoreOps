// The import, from an export directory to the database (card P4-02).
//
//   readExportDir      the manifest and every tab file, checksummed before it is read
//   sort the tabs      migrated, deprecated (skipped, counted) or unknown (the import stops)
//   loadTabs           one transaction, foreign-key order, each tab top to bottom, with the
//                      rules of rules.ts; every check on the database runs inside it
//   decide             commit only for a real run whose rejects are exactly the number the
//                      person accepted; otherwise roll back. Nothing is ever deleted.
//
// The caller (tools/import.ts) owns the process: arguments, environment, printing, files.
import type pg from "pg";
import { markLine, ownerReadMark, toolWriteRefusal } from "../db/environment-owner";
import { isLocalAddress, TlsSettingError } from "../db/tls";
import { openToolClient as openClient, ToolConnectError } from "../db/tool-connect";
import type { Environment } from "../environment";
import { checkCounts, checkEmpty, checkMigrations, checkSchemaShape, checkStore } from "./database-checks";
import { ImportRefused } from "./errors";
import { readExportDir, type ExportDir } from "./export-dir";
import { loadTabs, readContract, type LoadResult } from "./load";
import { checkPepper, createRules, EXTRA_COLUMNS, OPS_ONLY_TABLES, type RulesReport } from "./rules";
import type { HeaderIssue, Reject, SheetTab, Contract } from "./sheet-to-db";

export interface RunOptions {
  dir: string;
  dryRun: boolean;
  /** --accept-rejects: the exact number of rejects the person has seen and accepts. null: none accepted. */
  acceptRejects: number | null;
  openSessionsBlank: boolean;
  databaseUrl: string;
  pepper: string | undefined;
  contract?: Contract;
  migrationsDir?: string;
  storeId?: string;
  /** Card K4: the database's CA certificate (PEM text); required for a database that is not on this computer. */
  caCert?: string | undefined;
  /** Is this host this computer? Tests replace it to reach a TLS server by a name that is not local. */
  isLocal?: (host: string) => boolean;
  /** --environment: what the person says the database is. Required for one marked staging or production. */
  environment?: Environment | null;
  /** Where the line "this database says it is: ..." goes, before anything is written. */
  say?: (line: string) => void;
}

export type Outcome = "committed" | "dry-run" | "not-committed";

export interface SkippedTab {
  tab: string;
  rows: number;
  reason: string;
}

export interface TableRow {
  table: string;
  /** Data rows in the tab. */
  tabRows: number;
  loaded: number;
  rejected: number;
  reKeyed: number;
  /** Rows with a blank key (empty trailing rows), not loaded and not rejects. */
  blankKey: number;
  /** Rows a rule left out (config secrets, the seeded placeholders). */
  leftOut: number;
}

export interface RunResult {
  outcome: Outcome;
  startedAt: Date;
  finishedAt: Date;
  options: { dryRun: boolean; acceptRejects: number | null; openSessionsBlank: boolean };
  exportDir: ExportDir;
  skippedTabs: SkippedTab[];
  tables: TableRow[];
  rejects: Reject[];
  headerIssues: HeaderIssue[];
  rules: RulesReport;
  /** True when the number of rejects is the number the person accepted (0 when none was given). */
  rejectsAccepted: boolean;
}

/** Tabs of the Sheet: every table of the contract except those that exist only in Operations. */
export function sheetTables(contract: Contract): string[] {
  return Object.keys(contract.tables).filter((t) => !OPS_ONLY_TABLES.includes(t));
}

/** Sort the export's tabs: those to load, those skipped as deprecated, and refuse the rest. */
export function classifyTabs(contract: Contract, exported: ExportDir): { load: SheetTab[]; skipped: SkippedTab[] } {
  const tables = new Set(sheetTables(contract));
  const load: SheetTab[] = [];
  const skipped: SkippedTab[] = [];
  const unknown: string[] = [];
  const withErrors: string[] = [];
  for (const { entry, sheet } of exported.tabs) {
    const deprecated = contract.leftTabs.get(entry.name);
    if (deprecated !== undefined) skipped.push({ tab: entry.name, rows: entry.rows, reason: deprecated });
    else if (tables.has(entry.name)) {
      load.push(sheet);
      if (entry.errors > 0) withErrors.push(`${entry.name} (${entry.errors})`);
    } else unknown.push(entry.name);
  }
  if (unknown.length > 0) {
    throw new ImportRefused(
      `the export has ${unknown.length} tab(s) this importer neither loads nor lists as deprecated: ${unknown.join(", ")}. ` +
        "Nothing is guessed: delete them from the Sheet (or have the contract list them) and export again.",
    );
  }
  const missing = [...tables].filter((t) => !load.some((s) => s.tab === t));
  if (missing.length > 0) {
    throw new ImportRefused(`the export has no tab for: ${missing.join(", ")}. The Sheet must have them (an empty tab is fine); a tab missing from the export would be records lost.`);
  }
  if (withErrors.length > 0) {
    throw new ImportRefused(`tabs with error cells (#REF!, #N/A ...): ${withErrors.join(", ")}. An error cell is not data; fix them in the Sheet and export again.`);
  }
  return { load, skipped };
}

/** The tables in the order of the export's tabs, for a stable report. */
const rank = (exported: ExportDir): Map<string, number> => new Map(exported.tabs.map((t) => [t.entry.name, t.entry.index]));

export interface ImportTabsOptions {
  /** The tabs to load: already sorted by classifyTabs (or, for the staging seed, the fictional store's own). */
  load: readonly SheetTab[];
  dryRun: boolean;
  /** The exact number of rejects accepted (0: none). The transaction commits only for a real run with exactly these. */
  accepted: number;
  openSessionsBlank: boolean;
  pepper: string;
  contract: Contract;
  migrationsDir?: string;
  storeId: string;
  /** Card R9: the name the staff change log gives the people this load adds. Default "tool:import:sheet". */
  actor?: string;
}

export interface ImportTabsResult {
  result: LoadResult;
  rules: RulesReport;
  committed: boolean;
}

/**
 * The import's database half, on a connection the caller owns (connected, not in a transaction): the rules,
 * then ONE transaction that checks the database (migrated, the expected shape, the store, every table it loads
 * into empty), loads every tab, checks the counts and commits only as `accepted` says. runImport calls it for
 * an export directory; the staging seed (src/staging/seed.ts, card P2-10b) calls it for the fictional store, so
 * both go through the same path. Nothing is ever deleted.
 */
export async function importTabs(client: pg.Client, options: ImportTabsOptions): Promise<ImportTabsResult> {
  const { contract, storeId } = options;
  const { report: rules, prepare } = createRules({ openSessionsBlank: options.openSessionsBlank, pepper: options.pepper });
  const tableNames = sheetTables(contract);
  let committed = false;
  const result = await loadTabs(client, options.load, {
    contract,
    storeId,
    extraColumns: EXTRA_COLUMNS,
    prepare,
    afterBegin: async (db) => {
      // Card R9 (db/actor.ts): every staff row this load inserts is logged by the database under this tool's name.
      await db.query("select set_config('ops.actor', $1, true)", [options.actor ?? "tool:import:sheet"]);
      await checkMigrations(db, options.migrationsDir);
      await checkSchemaShape(db, contract, tableNames, EXTRA_COLUMNS);
      await checkStore(db, storeId);
      await checkEmpty(db, tableNames);
    },
    beforeFinish: async (db, r) => {
      await checkCounts(db, Object.fromEntries(tableNames.map((t) => [t, r.counts[t]?.inserted ?? 0])));
    },
    finish: (r) => {
      committed = !options.dryRun && r.rejects.length === options.accepted;
      return committed ? "commit" : "rollback";
    },
  });
  return { result, rules, committed };
}

/** The connection, by the owner's tools' TLS rule (src/db/tls.ts); a refusal or a failure is an ImportRefused in words. */
async function openToolClient(options: RunOptions): Promise<pg.Client> {
  try {
    return await openClient(options.databaseUrl, { caCert: options.caCert, ...(options.isLocal !== undefined ? { isLocal: options.isLocal } : {}) });
  } catch (e) {
    if (e instanceof TlsSettingError || e instanceof ToolConnectError) throw new ImportRefused(`${e.message}. Nothing was written.`);
    throw e;
  }
}

export async function runImport(options: RunOptions): Promise<RunResult> {
  const startedAt = new Date();
  const pepper = checkPepper(options.pepper);
  const contract = options.contract ?? readContract();
  const exported = readExportDir(options.dir);
  const { load, skipped } = classifyTabs(contract, exported);
  const storeId = options.storeId ?? "store_main";
  const accepted = options.acceptRejects ?? 0;
  const tableNames = sheetTables(contract);

  const client = await openToolClient(options);
  let result: LoadResult;
  let rules: RulesReport;
  let committed = false;
  try {
    // Card K4: which database this is, said before anything is written; a staging or production one only when the
    // command names it (--environment), and an unmarked one only on this computer.
    const mark = await ownerReadMark(client);
    options.say?.(markLine(mark));
    const refusal = toolWriteRefusal(mark, isLocalAddress(options.databaseUrl, options.isLocal), options.environment ?? null);
    if (refusal !== null) throw new ImportRefused(`${refusal}.`);
    ({ result, rules, committed } = await importTabs(client, {
      load,
      dryRun: options.dryRun,
      accepted,
      openSessionsBlank: options.openSessionsBlank,
      pepper,
      contract,
      ...(options.migrationsDir !== undefined ? { migrationsDir: options.migrationsDir } : {}),
      storeId,
    }));
  } finally {
    await client.end().catch(() => undefined);
  }

  const order = rank(exported);
  const rekeyedBy = new Map<string, number>();
  for (const k of rules.rekeyed) rekeyedBy.set(k.table, (rekeyedBy.get(k.table) ?? 0) + 1);
  const tables: TableRow[] = tableNames.map((table) => {
    const c = result.counts[table];
    return {
      table,
      tabRows: c?.read ?? 0,
      loaded: c?.inserted ?? 0,
      rejected: c?.rejected ?? 0,
      reKeyed: rekeyedBy.get(table) ?? 0,
      blankKey: c?.skipped ?? 0,
      leftOut: c?.leftOut ?? 0,
    };
  });
  const rejects = [...result.rejects].sort((a, b) => (order.get(a.tab) ?? 0) - (order.get(b.tab) ?? 0) || a.row - b.row || a.column.localeCompare(b.column));
  return {
    outcome: options.dryRun ? "dry-run" : committed ? "committed" : "not-committed",
    startedAt,
    finishedAt: new Date(),
    options: { dryRun: options.dryRun, acceptRejects: options.acceptRejects, openSessionsBlank: options.openSessionsBlank },
    exportDir: exported,
    skippedTabs: skipped,
    tables,
    rejects,
    headerIssues: result.headerIssues,
    rules,
    rejectsAccepted: rejects.length === accepted,
  };
}
