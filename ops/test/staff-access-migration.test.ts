// Card A2 of per-person access (docs/plans/2026-12-access-per-person.md): migration 0031 adds the labels, each
// person's ticks and each person's label, filled from today's role so that day one is today. Nothing reads them
// yet. Invented people only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { ABILITY_IDS, DAY_ONE } from "../src/auth/abilities";
import { ROLES } from "../src/auth/types";
import { DEFAULT_MIGRATIONS_DIR, migrate } from "../src/db/migrate";
import { createEmptyDb } from "./helpers/db";

const FILE = readdirSync(DEFAULT_MIGRATIONS_DIR).find((f) => /^0031_/.test(f)) as string;

async function asLogin<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const rows = async (url: string, sql: string): Promise<any[]> => asLogin(url, async (c) => (await c.query(sql)).rows);
const ticksOf = async (url: string): Promise<Record<string, string[]>> => {
  const out: Record<string, string[]> = {};
  for (const r of await rows(url, "select staff_id, ability from ops.staff_access where revoked_at is null order by staff_id, ability")) (out[r.staff_id] ??= []).push(r.ability);
  return out;
};
const PEOPLE: Array<[string, string, string]> = [
  ["S_001", "Ada Quill", "admin"],
  ["S_002", "Bram Hale", "manager"],
  ["S_003", "Cleo Marsh", "employee"],
  ["S_006", "Ezra Pell", "payroll_admin"],
];

describe("migration 0031: labels and ticks, filled from today's role", () => {
  it("exists", () => expect(FILE).toMatch(/^0031_[a-z_]+\.sql$/));

  it("on a database with people: each gets their role's day-one ticks and their role as label; twice changes nothing; a tick taken away is not put back", async () => {
    const empty = await createEmptyDb();
    const dir = mkdtempSync(join(tmpdir(), "mig-0031-"));
    try {
      for (const f of readdirSync(DEFAULT_MIGRATIONS_DIR)) if (/^00([0-2]\d|30)_/.test(f)) copyFileSync(join(DEFAULT_MIGRATIONS_DIR, f), join(dir, f));
      expect((await migrate(empty.ownerUrl, { dir })).applied.at(-1)).toMatch(/^0030_/);
      await asLogin(empty.ownerUrl, async (c) => {
        for (const [id, name, role] of PEOPLE) await c.query("insert into ops.staff (staff_id, name, active, role) values ($1, $2, true, $3)", [id, name, role]);
      });
      expect((await migrate(empty.ownerUrl)).applied[0]).toBe(FILE.slice(0, -4));

      // The four built-in labels, each with its role's day-one ticks.
      const labels = await rows(empty.ownerUrl, "select label_id, name, built_in, abilities from ops.access_labels order by label_id");
      expect(labels.map((l) => l.label_id)).toEqual([...ROLES].sort());
      for (const l of labels) {
        expect(l.built_in, l.label_id).toBe(true);
        expect([...l.abilities].sort(), l.label_id).toEqual([...DAY_ONE[l.label_id as keyof typeof DAY_ONE]].sort());
      }
      expect(labels.find((l) => l.label_id === "payroll_admin").name).toBe("Payroll admin");

      // Each person: their role as label, their role's ticks (an employee none), from the system, with the reason.
      expect(await rows(empty.ownerUrl, "select staff_id, access_label from ops.staff order by staff_id")).toEqual(PEOPLE.map(([id, , role]) => ({ staff_id: id, access_label: role })));
      const ticks = await ticksOf(empty.ownerUrl);
      for (const [id, , role] of PEOPLE) expect(ticks[id] ?? [], id).toEqual([...DAY_ONE[role as keyof typeof DAY_ONE]].sort());
      expect(await rows(empty.ownerUrl, "select distinct granted_by, grant_reason from ops.staff_access")).toEqual([{ granted_by: "SYSTEM", grant_reason: "Day one: the ticks of their role" }]);

      // Twice: nothing more.
      const before = await rows(empty.ownerUrl, "select count(*)::int as n from ops.staff_access");
      await asLogin(empty.ownerUrl, (c) => c.query(readFileSync(join(DEFAULT_MIGRATIONS_DIR, FILE), "utf8")));
      expect(await rows(empty.ownerUrl, "select count(*)::int as n from ops.staff_access")).toEqual(before);

      // A tick an admin took away stays away when the file runs again.
      await asLogin(empty.ownerUrl, (c) => c.query("update ops.staff_access set revoked_by = 'S_001', revoked_at = now(), revoke_reason = 'Not this month' where staff_id = 'S_002' and ability = 'deliveries'"));
      await asLogin(empty.ownerUrl, (c) => c.query(readFileSync(join(DEFAULT_MIGRATIONS_DIR, FILE), "utf8")));
      expect((await ticksOf(empty.ownerUrl))["S_002"]).not.toContain("deliveries");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await empty.drop();
    }
  }, 60_000);

  it("the app may add a tick or a label and, since card B3 (0032), mark a tick taken away, rename a label or change its ticks, and change a person's label; nothing else, and never delete; a tick is a known ability, once per person while it stands", async () => {
    const empty = await createEmptyDb();
    try {
      await migrate(empty.ownerUrl);
      await asLogin(empty.ownerUrl, (c) => c.query("insert into ops.staff (staff_id, name, active, role) values ('S_002', 'Bram Hale', true, 'manager')"));
      await asLogin(empty.appUrl, async (c) => {
        await c.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at, grant_reason) values ('S_002', 'pay', 'S_001', now(), 'Covers payroll in January')");
        await c.query("insert into ops.access_labels (label_id, name, abilities, created_by, created_at) values ('shift_lead', 'Shift lead', '{tills.others}', 'S_001', now())");
        await c.query("update ops.staff_access set revoked_at = now(), revoked_by = 'S_001', revoke_reason = 'Back to normal' where staff_id = 'S_002'");
        await c.query("update ops.access_labels set name = 'Lead', abilities = '{}' where label_id = 'shift_lead'");
        await c.query("update ops.staff set access_label = 'shift_lead' where staff_id = 'S_002'");
        for (const sql of [
          "update ops.staff_access set ability = 'settings'",
          "update ops.staff_access set granted_by = 'S_002'",
          "delete from ops.staff_access",
          "update ops.access_labels set built_in = true",
          "delete from ops.access_labels where label_id = 'shift_lead'",
        ]) await expect(c.query(sql), sql).rejects.toThrow(/permission denied/);
        await c.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at) values ('S_002', 'pay', 'S_001', now())");
        await expect(c.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at) values ('S_002', 'pay', 'S_001', now())")).rejects.toThrow(/duplicate key|unique/);
        await expect(c.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at) values ('S_002', 'Pay Everyone', 'S_001', now())")).rejects.toThrow(/check constraint/);
      });
    } finally {
      await empty.drop();
    }
  }, 60_000);

  it("the labels' ticks are known abilities", async () => {
    const empty = await createEmptyDb();
    try {
      await migrate(empty.ownerUrl);
      for (const l of await rows(empty.ownerUrl, "select abilities from ops.access_labels")) for (const a of l.abilities) expect(ABILITY_IDS).toContain(a);
    } finally {
      await empty.drop();
    }
  }, 60_000);
});
