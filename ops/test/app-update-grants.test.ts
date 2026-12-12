// Card R7 (ADR-0039): the app role may update only the columns the app's code updates.
//
// Every query here that is meant to be refused connects AS ops_app (db.appUrl) and checks the database's
// own answer: SQLSTATE 42501, insufficient privilege. Rows are set up as the owner (db.ownerUrl).
//
//   1. The catalog and the list (ops/src/db/app-updates.json) agree, table by table, column by column:
//      a column ops_app may update is listed, a listed column is granted, and a table with UPDATE for
//      ops_app that is not in the list (a later migration's new table, with roles.sql's defaults) fails
//      with what to do.
//   2. The code and the list agree: every UPDATE in ops/src and ops/tools (helpers/update-scan.ts) names
//      only listed columns, from a listed place; a listed column some code really sets; a builder's
//      columns are its entry's; a table the code locks FOR UPDATE keeps an updatable column.
//   3. What a leaked app login (or a bug) can no longer do to a money record, refused by the database.
//   4. The audit log stays append-only.
//   5. The migration runs twice, and onto a database at 0021 holding rows, to the same catalog.
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_MIGRATIONS_DIR, migrate } from "../src/db/migrate";
import { createEmptyDb, createTestDb, type TestDb } from "./helpers/db";
import { scanUpdates, type UpdateSite } from "./helpers/update-scan";

const OPS = fileURLToPath(new URL("..", import.meta.url));
const LIST_PATH = "ops/src/db/app-updates.json";

interface ColumnEntry {
  by: string[];
  why: string;
  noCodeToday?: boolean;
}
interface TableEntry {
  grant: "columns" | "table";
  migration: string;
  why: string;
  columns: Record<string, ColumnEntry>;
}
interface AppUpdates {
  tables: Record<string, TableEntry>;
  builders: Array<{ site: string; table: string; columns: string[] }>;
  ownerOnly: Array<{ file: string; role: string; why: string; test: string }>;
}
const list = JSON.parse(readFileSync(join(OPS, "src/db/app-updates.json"), "utf8")) as AppUpdates;

async function as<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Per table of schema ops: does ops_app have table-wide UPDATE, and which columns may it update. */
interface Grants {
  tableWide: boolean;
  columns: string[];
  all: string[];
}
async function appGrants(url: string): Promise<Map<string, Grants>> {
  const rows = await as(url, async (c) =>
    (
      await c.query<{ t: string; table_wide: boolean; col: string; can: boolean }>(
        `select cl.relname as t,
                has_table_privilege('ops_app', cl.oid, 'UPDATE') as table_wide,
                a.attname as col,
                has_column_privilege('ops_app', cl.oid, a.attname, 'UPDATE') as can
           from pg_class cl
           join pg_namespace n on n.oid = cl.relnamespace and n.nspname = 'ops'
           join pg_attribute a on a.attrelid = cl.oid and a.attnum > 0 and not a.attisdropped
          where cl.relkind in ('r', 'p')
          order by cl.relname, a.attnum`,
      )
    ).rows,
  );
  const out = new Map<string, Grants>();
  for (const r of rows) {
    const g = out.get(r.t) ?? { tableWide: r.table_wide, columns: [], all: [] };
    g.all.push(r.col);
    if (r.can) g.columns.push(r.col);
    out.set(r.t, g);
  }
  return out;
}

/** Every privilege of the three roles on schema ops's tables and columns: the catalog this card shapes. */
async function catalog(url: string): Promise<unknown> {
  return as(url, async (c) => {
    const tables = await c.query(
      `select table_name, grantee, privilege_type from information_schema.role_table_grants
        where table_schema = 'ops' and grantee in ('ops_app', 'ops_read') order by 1, 2, 3`,
    );
    const columns = await c.query(
      `select table_name, column_name, grantee, privilege_type from information_schema.column_privileges
        where table_schema = 'ops' and grantee in ('ops_app', 'ops_read') order by 1, 2, 3, 4`,
    );
    return { tables: tables.rows, columns: columns.rows };
  });
}

let db: TestDb;
let grants: Map<string, Grants>;
beforeAll(async () => {
  db = await createTestDb();
  grants = await appGrants(db.ownerUrl);
});
afterAll(async () => {
  await db?.drop();
});

// ── 1. The catalog and the list ─────────────────────────────

describe("the grants are the checked-in list (ops/src/db/app-updates.json)", () => {
  it("every table where ops_app may update anything is in the list", () => {
    const problems: string[] = [];
    for (const [t, g] of grants) {
      if (g.columns.length === 0 || t in list.tables) continue;
      problems.push(
        `ops.${t}: ops_app may UPDATE ${g.tableWide ? "the whole table (roles.sql's default for a new table)" : `(${g.columns.join(", ")})`} and the table is not in ${LIST_PATH}. ` +
          `Either lock it in the migration that made it (revoke update on ops.${t} from ops_app; grant update (<only the columns the code updates>) on ops.${t} to ops_app;), ` +
          `or add it to the list with the code that updates each column and why (ADR-0039; docs/guides/docs-process.md).`,
      );
    }
    expect(problems).toEqual([]);
  });

  it("a table listed column by column: ops_app may update exactly its listed columns, and has no table-wide UPDATE", () => {
    const problems: string[] = [];
    for (const [t, e] of Object.entries(list.tables)) {
      if (e.grant !== "columns") continue;
      const g = grants.get(t);
      if (!g) continue; // the next test
      if (g.tableWide) problems.push(`ops.${t}: ops_app has table-wide UPDATE; the list says columns only: revoke update on ops.${t} from ops_app, then grant the listed columns.`);
      const listed = Object.keys(e.columns).sort();
      const granted = [...g.columns].sort();
      for (const c of granted) if (!listed.includes(c)) problems.push(`ops.${t}.${c}: ops_app may update it, but it is not in ${LIST_PATH}: no code needs it, so lock it (revoke, then grant only the listed columns), or list it with its reason.`);
      for (const c of listed) if (!granted.includes(c)) problems.push(`ops.${t}.${c}: listed in ${LIST_PATH} (needed by ${e.columns[c]?.by.join(", ") || "nothing"}) but ops_app may not update it: the app would fail with "permission denied". Grant it in a migration.`);
    }
    expect(problems).toEqual([]);
  });

  it("a table left table-wide keeps table-wide UPDATE, and says why", () => {
    for (const [t, e] of Object.entries(list.tables)) {
      if (e.grant !== "table") continue;
      expect(e.why.length, `ops.${t} has no reason`).toBeGreaterThan(20);
      expect(grants.get(t)?.tableWide, `ops.${t}: the list says table-wide UPDATE`).toBe(true);
    }
  });

  it("every listed table and column exists, and every entry has a reason", () => {
    const problems: string[] = [];
    for (const [t, e] of Object.entries(list.tables)) {
      const g = grants.get(t);
      if (!g) {
        problems.push(`ops.${t} is in ${LIST_PATH} but not in the database`);
        continue;
      }
      if (!["columns", "table"].includes(e.grant)) problems.push(`ops.${t}: grant must be "columns" or "table"`);
      if (!e.why) problems.push(`ops.${t}: no why`);
      for (const [c, ce] of Object.entries(e.columns)) {
        if (!g.all.includes(c)) problems.push(`ops.${t}.${c} is listed but the table has no such column`);
        if (!ce.why) problems.push(`ops.${t}.${c}: no why`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("the money and time tables this card locked are listed column by column (none left table-wide)", () => {
    for (const t of ["payments", "payment_items", "cash_handovers", "cash_handover_items", "till_sessions", "sales", "bonuses", "commission_rules", "commission_runs", "validation_results", "attendance", "staff", "staff_stores"]) {
      expect(list.tables[t]?.grant, t).toBe("columns");
      expect(grants.get(t)?.tableWide, t).toBe(false);
    }
  });
});

// ── 2. The code and the list ────────────────────────────────

describe("every UPDATE in the code is in the list", () => {
  const sites = scanUpdates(OPS);
  const ownerFiles = new Set(list.ownerOnly.map((o) => o.file));
  const appSites = sites.filter((s) => !ownerFiles.has(s.file));
  const where = (s: UpdateSite) => `${s.file}#${s.fn ?? "?"}`;

  it("finds the UPDATEs (the scanner is not blind)", () => {
    // Nine of the card's tables are updated somewhere; a scanner that finds nothing proves nothing.
    expect(appSites.length).toBeGreaterThan(60);
    for (const t of ["payments", "cash_handovers", "till_sessions", "sales", "bonuses", "attendance", "staff", "commission_rules", "config"]) {
      expect(appSites.some((s) => s.table === t), t).toBe(true);
    }
  });

  it("each column an UPDATE sets is listed for its table, with that place in `by`", () => {
    const problems: string[] = [];
    for (const s of appSites) {
      const e = list.tables[s.table];
      if (!e) {
        problems.push(`${s.file}:${s.line} updates ops.${s.table}, which is not in ${LIST_PATH}: add the table, grant its columns in a migration`);
        continue;
      }
      for (const c of s.columns) {
        const ce = e.columns[c];
        if (!ce) {
          problems.push(
            `${s.file}:${s.line} (${s.fn ?? "?"}) updates ops.${s.table}.${c}, which ops_app may not update unless it is in ${LIST_PATH}: ` +
              `add it there with its reason AND grant it in a new migration (grant update (${c}) on ops.${s.table} to ops_app;), or do not update it`,
          );
        } else if (!ce.by.includes(where(s))) {
          problems.push(`${s.file}:${s.line} updates ops.${s.table}.${c}: add "${where(s)}" to its "by" in ${LIST_PATH}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("each listed column is set by the code it names (no stale entry)", () => {
    const problems: string[] = [];
    for (const [t, e] of Object.entries(list.tables)) {
      for (const [c, ce] of Object.entries(e.columns)) {
        if (ce.by.length === 0 && !ce.noCodeToday) problems.push(`ops.${t}.${c}: no code updates it and it is not marked noCodeToday: lock it (and remove it from the list)`);
        for (const b of ce.by) {
          if (!appSites.some((s) => s.table === t && where(s) === b && s.columns.includes(c))) problems.push(`ops.${t}.${c}: "${b}" no longer updates it: remove it from "by"`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("an UPDATE whose SET list is built at run time is a listed builder, with the columns it can put in", () => {
    const problems: string[] = [];
    for (const s of appSites.filter((x) => x.dynamic)) {
      if (s.unreadable) {
        problems.push(`${s.file}:${s.line}: an UPDATE of ops.${s.table} is built from parts the scanner cannot read: build its SET list from literals that start with "<column> =" or ["<column>", value] pairs (test/helpers/update-scan.ts)`);
        continue;
      }
      const b = list.builders.find((x) => x.site === where(s) && x.table === s.table);
      if (!b) problems.push(`${s.file}:${s.line}: a built UPDATE of ops.${s.table} is not in "builders" of ${LIST_PATH}`);
      else if (JSON.stringify([...b.columns].sort()) !== JSON.stringify(s.columns)) problems.push(`${where(s)}: the builder can put in (${s.columns.join(", ")}); the list says (${b.columns.join(", ")})`);
    }
    for (const b of list.builders) if (!appSites.some((s) => s.dynamic && where(s) === b.site && s.table === b.table)) problems.push(`builder ${b.site} (${b.table}) is no longer in the code`);
    expect(problems).toEqual([]);
  });

  it("only the owner-only files hold an UPDATE the scanner cannot place, and each says which role runs it and which test proves it", () => {
    for (const s of sites) if (s.table === "<unknown>" || s.table.startsWith("${")) expect(ownerFiles.has(s.file), `${s.file}:${s.line}`).toBe(true);
    for (const o of list.ownerOnly) {
      expect(existsSync(join(OPS, o.file)), o.file).toBe(true);
      expect(o.role).toMatch(/ops_owner/);
      const testFile = o.test.split(" ")[0] as string;
      expect(existsSync(join(OPS, testFile)), testFile).toBe(true);
    }
  });

  it("the restore (owner-only) connects as the owner in its tests, never as ops_app", () => {
    const text = readFileSync(join(OPS, "test/backup-restore.test.ts"), "utf8");
    const calls = [...text.matchAll(/restoreNightly\(\{[^}]*databaseUrl:\s*([A-Za-z.]+)/g)].map((m) => m[1]);
    expect(calls.length).toBeGreaterThan(3);
    expect(calls.every((u) => u === "url" || u === "target.ownerUrl" || u?.startsWith('"'))).toBe(true);
    expect(text).not.toMatch(/restoreNightly\(\{[^}]*appUrl/);
  });

  it("a table the code locks (lockRow, SELECT ... FOR UPDATE / FOR SHARE) keeps at least one column ops_app may update", () => {
    // Postgres asks for UPDATE on at least one column of a table locked FOR UPDATE or FOR SHARE.
    const locked = new Set<string>();
    const walk = (dir: string) => {
      for (const n of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, n.name);
        if (n.isDirectory()) walk(p);
        else if (n.name.endsWith(".ts")) {
          const text = readFileSync(p, "utf8");
          for (const m of text.matchAll(/lockRow\(\s*\w+\s*,\s*"([a-z_]+)"/g)) locked.add(m[1] as string);
          for (const m of text.matchAll(/from\s+ops\.([a-z_]+)[^`"]*?\bfor\s+(?:update|share|no key update|key share)\b/gi)) locked.add((m[1] as string).toLowerCase());
        }
      }
    };
    walk(join(OPS, "src"));
    expect(locked.size).toBeGreaterThan(5);
    for (const t of locked) expect(grants.get(t)?.columns.length ?? 0, `ops.${t} is locked FOR UPDATE by the code`).toBeGreaterThan(0);
  });
});

// ── 3. What ops_app may not do ──────────────────────────────

async function seed(url: string): Promise<void> {
  await as(url, async (c) => {
    await c.query(`insert into ops.staff (staff_id, name, hourly_rate, active, role) values
      ('R7_A', 'Ivy Brook', 20, true, 'admin'), ('R7_B', 'Noel Park', 17, true, 'employee')`);
    await c.query("insert into ops.attendance (attendance_id, staff_id, date, status, hours_worked) values ('A_20261201_R7_B', 'R7_B', '2026-12-01', 'worked', 8)");
    await c.query(`insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, expected_opening, opening_float, closing_cash_counted, cash_removed_at_close)
      values ('VAP-20261201-R7_B', 'A_20261201_R7_B', 'R7_B', 'vape', '2026-12-01', 'closed', '2026-12-01T14:00:00Z', 100, 100, 400, 300)`);
    await c.query("insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, credit_card_sales, debit_card_sales) values ('VAP-20261201-R7_B', 'VAP-20261201-R7_B', 'R7_B', 'vape', '2026-12-01', 300, 10, 20)");
    await c.query("insert into ops.commission_rules (rule_id, name, applies_to, company, threshold, percentage, active) values ('CR_R7', 'Vape weekly', 'all_staff', 'vape', 1000, 5, true)");
    await c.query("insert into ops.commission_runs (run_id, week_start, week_end, staff_count, bonuses_created, total_commission_amount) values ('RUN_R7', '2026-11-23', '2026-11-29', 1, 1, 12.5)");
    await c.query(`insert into ops.bonuses (bonus_id, staff_id, date, type, amount, status, source_run_id, source_rule_id)
      values ('B_R7', 'R7_B', '2026-11-30', 'commission', 12.5, 'pending', 'RUN_R7', 'CR_R7')`);
    await c.query("insert into ops.payments (payment_id, staff_id, paid_on, total_amount, method, recorded_by) values ('P_R7', 'R7_B', '2026-12-02', 172.5, 'cash', 'R7_A')");
    await c.query(`insert into ops.payment_items (item_id, payment_id, item_type, ref_id, amount) values
      ('PI_R7_1', 'P_R7', 'shift', 'A_20261201_R7_B', 160), ('PI_R7_2', 'P_R7', 'bonus', 'B_R7', 12.5)`);
    await c.query("insert into ops.cash_handovers (handover_id, from_staff_id, to_staff_id, amount, handed_on, recorded_by, method, status) values ('H_R7', 'R7_B', 'R7_A', 300, '2026-12-01', 'R7_B', 'cash', 'recorded')");
    await c.query("insert into ops.cash_handover_items (item_id, handover_id, session_id, amount) values ('HI_R7', 'H_R7', 'VAP-20261201-R7_B', 300)");
    await c.query("insert into ops.validation_results (validation_id, business_date, cash_counted, cash_variance, status) values ('V_R7', '2026-12-01', 400, 0, 'OK')");
    await c.query("insert into ops.staff_stores (staff_id, store_id, role) values ('R7_B', 'store_main', 'employee')");
    await c.query("insert into ops.audit_log (log_id, actor_id, action) values ('L_R7', 'R7_A', 'r7.seed')");
  });
}

/** What a leaked app login or a bug must not be able to do: each is refused by the database. */
const FORBIDDEN: ReadonlyArray<readonly [string, string]> = [
  ["a payment's amount", "update ops.payments set total_amount = 9999 where payment_id = 'P_R7'"],
  ["a payment's person", "update ops.payments set staff_id = 'R7_A' where payment_id = 'P_R7'"],
  ["a payment's date", "update ops.payments set paid_on = '2026-12-03' where payment_id = 'P_R7'"],
  ["a payment's method", "update ops.payments set method = 'bank' where payment_id = 'P_R7'"],
  ["who recorded a payment", "update ops.payments set recorded_by = 'R7_B' where payment_id = 'P_R7'"],
  ["a payment item's amount", "update ops.payment_items set amount = 9999 where item_id = 'PI_R7_1'"],
  ["a payment item's shift (attendance link)", "update ops.payment_items set ref_id = 'A_20261130_R7_B' where item_id = 'PI_R7_1'"],
  ["a payment item's bonus link", "update ops.payment_items set ref_id = 'B_OTHER' where item_id = 'PI_R7_2'"],
  ["a payment item's kind", "update ops.payment_items set item_type = 'bonus' where item_id = 'PI_R7_1'"],
  ["a handover's amount", "update ops.cash_handovers set amount = 1 where handover_id = 'H_R7'"],
  ["a handover's giver", "update ops.cash_handovers set from_staff_id = 'R7_A' where handover_id = 'H_R7'"],
  ["a handover's receiver", "update ops.cash_handovers set to_staff_id = 'R7_B' where handover_id = 'H_R7'"],
  ["a handover's day", "update ops.cash_handovers set handed_on = '2026-11-01' where handover_id = 'H_R7'"],
  ["who recorded a handover", "update ops.cash_handovers set recorded_by = 'R7_A' where handover_id = 'H_R7'"],
  ["a handover item's amount", "update ops.cash_handover_items set amount = 1 where item_id = 'HI_R7'"],
  ["a handover item's shift", "update ops.cash_handover_items set session_id = 'CST-X' where item_id = 'HI_R7'"],
  ["a till's person", "update ops.till_sessions set staff_id = 'R7_A' where session_id = 'VAP-20261201-R7_B'"],
  ["a till's company", "update ops.till_sessions set company = 'cstore' where session_id = 'VAP-20261201-R7_B'"],
  ["a till's day", "update ops.till_sessions set date = '2026-12-02' where session_id = 'VAP-20261201-R7_B'"],
  ["a till's attendance", "update ops.till_sessions set attendance_id = 'A_X' where session_id = 'VAP-20261201-R7_B'"],
  ["a till's opening time", "update ops.till_sessions set start_time = now() where session_id = 'VAP-20261201-R7_B'"],
  ["a till's expected opening", "update ops.till_sessions set expected_opening = 0 where session_id = 'VAP-20261201-R7_B'"],
  ["a sales row's person", "update ops.sales set staff_id = 'R7_A' where sales_id = 'VAP-20261201-R7_B'"],
  ["a sales row's till", "update ops.sales set company = 'cstore' where sales_id = 'VAP-20261201-R7_B'"],
  ["a sales row's day", "update ops.sales set date = '2026-12-02' where sales_id = 'VAP-20261201-R7_B'"],
  ["a sales row's session", "update ops.sales set session_id = 'X' where sales_id = 'VAP-20261201-R7_B'"],
  ["a bonus's amount", "update ops.bonuses set amount = 9999 where bonus_id = 'B_R7'"],
  ["a bonus's person", "update ops.bonuses set staff_id = 'R7_A' where bonus_id = 'B_R7'"],
  ["a bonus's source rule", "update ops.bonuses set source_rule_id = null where bonus_id = 'B_R7'"],
  ["a bonus's source run", "update ops.bonuses set source_run_id = null where bonus_id = 'B_R7'"],
  ["a bonus's type", "update ops.bonuses set type = 'bonus' where bonus_id = 'B_R7'"],
  ["a commission run's total", "update ops.commission_runs set total_commission_amount = 0 where run_id = 'RUN_R7'"],
  ["a reconciliation's figures", "update ops.validation_results set cash_variance = 0 where validation_id = 'V_R7'"],
  ["a commission rule's person and kind", "update ops.commission_rules set applies_to = 'specific_staff', staff_id = 'R7_B' where rule_id = 'CR_R7'"],
  ["a shift's person", "update ops.attendance set staff_id = 'R7_A' where attendance_id = 'A_20261201_R7_B'"],
  ["a shift's day", "update ops.attendance set date = '2026-12-02' where attendance_id = 'A_20261201_R7_B'"],
  ["a person's id", "update ops.staff set staff_id = 'R7_Z' where staff_id = 'R7_B'"],
  ["when a person was added", "update ops.staff set created_at = now() where staff_id = 'R7_B'"],
  ["a person's store role", "update ops.staff_stores set role = 'admin' where staff_id = 'R7_B'"],
];

/** What the app does today and must still be able to do. */
const ALLOWED: ReadonlyArray<readonly [string, string]> = [
  ["void a payment", "update ops.payments set voided_at = now(), voided_by = 'R7_A', void_reason = 'test' where payment_id = 'P_R7'"],
  ["void a handover", "update ops.cash_handovers set status = 'voided', voided_by = 'R7_A', voided_at = now() where handover_id = 'H_R7'"],
  ["move a bonus on, with a note", "update ops.bonuses set status = 'paid', notes = 'x' where bonus_id = 'B_R7'"],
  ["correct a till's figures", "update ops.till_sessions set opening_float = 90, closing_cash_counted = 410, cash_removed_at_close = 310, expected_cash = 400, closing_variance = 10, variance_status = 'minor', notes = 'recount' where session_id = 'VAP-20261201-R7_B'"],
  ["correct a sales row's figures", "update ops.sales set cash_sales = 310, credit_card_sales = 11 where sales_id = 'VAP-20261201-R7_B'"],
  ["edit a person (role, active, rate, PIN: the Staff screen)", "update ops.staff set role = 'manager', active = false, hourly_rate = 18, pin_hash = null where staff_id = 'R7_B'"],
  ["correct a shift", "update ops.attendance set hours_worked = 7.5, modified_by = 'R7_A', modified_at = now() where attendance_id = 'A_20261201_R7_B'"],
  ["edit a commission rule's terms", "update ops.commission_rules set percentage = 6, active = false where rule_id = 'CR_R7'"],
];

describe("what ops_app may not change: the database refuses (42501)", () => {
  beforeAll(() => seed(db.ownerUrl));

  it.each(FORBIDDEN)("refuses to change %s", (_what, sql) =>
    as(db.appUrl, async (c) => {
      await expect(c.query(sql)).rejects.toMatchObject({ code: "42501", message: expect.stringMatching(/permission denied for table/) });
    }),
  );

  it.each(ALLOWED)("still lets the app %s", (_what, sql) =>
    as(db.appUrl, async (c) => {
      await c.query("begin");
      const r = await c.query(sql);
      expect(r.rowCount).toBe(1);
      await c.query("rollback");
    }),
  );

  it("refuses a delete of any money record, as before", () =>
    as(db.appUrl, async (c) => {
      for (const t of ["payments", "payment_items", "cash_handovers", "cash_handover_items", "bonuses", "sales", "till_sessions", "attendance", "staff"]) {
        await expect(c.query(`delete from ops.${t}`)).rejects.toMatchObject({ code: "42501" });
      }
    }));
});

// ── 4. The audit log ────────────────────────────────────────

describe("the audit log stays append-only for ops_app", () => {
  it("no update, no delete, no truncate; insert and read work", () =>
    as(db.appUrl, async (c) => {
      await c.query("insert into ops.audit_log (log_id, actor_id, action) values ('L_R7_APP', 'R7_A', 'r7.app')");
      expect((await c.query("select action from ops.audit_log where log_id = 'L_R7_APP'")).rows).toEqual([{ action: "r7.app" }]);
      await expect(c.query("update ops.audit_log set action = 'x' where log_id = 'L_R7_APP'")).rejects.toMatchObject({ code: "42501" });
      await expect(c.query("update ops.audit_log set details = 'x'")).rejects.toMatchObject({ code: "42501" });
      await expect(c.query("delete from ops.audit_log where log_id = 'L_R7_APP'")).rejects.toMatchObject({ code: "42501" });
      await expect(c.query("truncate ops.audit_log")).rejects.toMatchObject({ code: "42501" });
    }));
  it("the list gives the audit log no updatable column", () => {
    expect(list.tables["audit_log"]).toBeUndefined();
    expect(grants.get("audit_log")?.columns).toEqual([]);
  });
});

// ── 5. The migration ────────────────────────────────────────

describe("migration 0022", () => {
  const FILE = readdirSync(DEFAULT_MIGRATIONS_DIR).find((f) => f.startsWith("0022_")) as string;

  it("is plain SQL of revokes and grants to ops_app only (no trigger, no function, no superuser)", () => {
    const sql = readFileSync(join(DEFAULT_MIGRATIONS_DIR, FILE), "utf8")
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    const statements = sql.split(";").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
    expect(statements.length).toBeGreaterThan(10);
    for (const s of statements) expect(s).toMatch(/^(revoke update on ops\.[a-z_]+ from ops_app|grant update \([a-z_, ]+\) on ops\.[a-z_]+ to ops_app)$/);
  });

  it("applied twice, and applied to a database at 0021 that holds rows, gives the same catalog as a fresh migration", async () => {
    const empty = await createEmptyDb();
    const dir = mkdtempSync(join(tmpdir(), "ops-r7-"));
    try {
      for (const f of readdirSync(DEFAULT_MIGRATIONS_DIR)) if (/^00(0\d|1\d|2[01])_/.test(f)) copyFileSync(join(DEFAULT_MIGRATIONS_DIR, f), join(dir, f));
      expect((await migrate(empty.ownerUrl, { dir })).applied.at(-1)).toMatch(/^0021_/);
      await seed(empty.appUrl); // rows in the money tables, written by the app role as at 0021
      const done = await migrate(empty.ownerUrl);
      // 0022 first; a later migration (another card's 0023) may follow it.
      expect(done.applied[0]).toBe(FILE.slice(0, -4));
      const fresh = await catalog(db.ownerUrl);
      expect(await catalog(empty.ownerUrl)).toEqual(fresh);
      // Twice: the same file again, as the owner, then every later file in order (each is safe to run again), changes
      // nothing. The later ones are run again because a later migration may grant a column of a table this file revokes
      // (0030 grants sales.etransfer_sales): run alone, this file would take that grant back, which the runner never does.
      await as(empty.ownerUrl, (c) => c.query(readFileSync(join(DEFAULT_MIGRATIONS_DIR, FILE), "utf8")));
      for (const f of readdirSync(DEFAULT_MIGRATIONS_DIR).filter((f) => f > FILE && f.endsWith(".sql")).sort()) {
        await as(empty.ownerUrl, (c) => c.query(readFileSync(join(DEFAULT_MIGRATIONS_DIR, f), "utf8")));
      }
      expect(await catalog(empty.ownerUrl)).toEqual(fresh);
      // And the rows are all still there.
      expect(await as(empty.appUrl, async (c) => (await c.query("select count(*)::int as n from ops.payment_items")).rows[0])).toEqual({ n: 2 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await empty.drop();
    }
  });
});
