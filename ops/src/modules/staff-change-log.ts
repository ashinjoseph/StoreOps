// The database's record of changes to people (card R9; migration 0023), read for the Audit log screen.
//
// ops.staff_change_log is written only by the trigger on ops.staff: one row per person added and per change of
// role, pay rate, on/off switch, tills or PIN, whoever made it. `actor` is who the app said was acting
// (db/actor.ts); NULL means nothing said so, i.e. the change did not come through the app's own code: someone
// with a database login. This module reads it, newest first, and counts those "outside the app" rows of the
// last OUTSIDE_DAYS days for the warning line.
//
// READ ONLY, one select and one count, no lock. Values go to SQL as parameters. What it never answers: a PIN
// hash (the table holds none; only THAT the PIN changed). A rate is answered only to someone who may see pay
// (viewerCanSeePay); anyone else is told the rate changed, not to what.
import { viewerCanSeePay } from "../auth/roles";
import type { Db } from "../db/client";
import { TOOL_PREFIX } from "../db/actor";

export const OUTSIDE_DAYS = 90;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;

export type Change =
  | { field: "role"; before: string | null; after: string | null }
  | { field: "active"; before: boolean | null; after: boolean | null }
  | { field: "hourlyRate"; before: number | null; after: number | null }
  | { field: "hourlyRate"; hidden: true }
  | { field: "tills"; before: string[] | null; after: string[] | null }
  | { field: "pin" };

export interface ChangeRow {
  changeId: number;
  at: string;
  staffId: string;
  staffName: string | null;
  operation: "insert" | "update";
  changes: Change[];
  by: { kind: "app" | "tool" | "outside"; actor: string | null; name: string | null; dbUser: string; dbRole: string };
}

export interface ChangeLogOut {
  /** Rows with no actor (made outside the app) in the last OUTSIDE_DAYS days. */
  outsideCount: number;
  outsideDays: number;
  rows: ChangeRow[];
  nextBefore: number | null;
}

interface Row {
  change_id: string;
  changed_at: Date;
  staff_id: string;
  staff_name: string | null;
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
  db_session_user: string;
  db_current_user: string;
  actor: string | null;
  actor_name: string | null;
}

const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const tills = (v: string | null): string[] | null => (v === null ? null : v.split(",").map((s) => s.trim()).filter((s) => s !== ""));

function readInput(input: unknown): { limit: number; before: string | null; outsideOnly: boolean } {
  if (input !== undefined && input !== null && (typeof input !== "object" || Array.isArray(input))) throw new Error("The question must be an object.");
  const o = (input ?? {}) as Record<string, unknown>;
  let limit = DEFAULT_LIMIT;
  if (!blank(o["limit"])) {
    const n = o["limit"];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_LIMIT) throw new Error(`limit must be a whole number from 1 to ${MAX_LIMIT}`);
    limit = n;
  }
  let before: string | null = null;
  if (!blank(o["before"])) {
    const b = o["before"];
    const ok = (typeof b === "number" && Number.isSafeInteger(b) && b >= 1) || (typeof b === "string" && /^[1-9][0-9]{0,15}$/.test(b));
    if (!ok) throw new Error("before must be the number of the last row of the page before");
    before = String(b);
  }
  const outsideOnly = o["outsideOnly"] === true;
  return { limit, before, outsideOnly };
}

function changesOf(r: Row, canSeePay: boolean): Change[] {
  const out: Change[] = [];
  const has = (f: string) => r.fields.includes(f);
  if (has("role")) out.push({ field: "role", before: r.role_before, after: r.role_after });
  if (has("active")) out.push({ field: "active", before: r.active_before, after: r.active_after });
  if (has("hourly_rate")) out.push(canSeePay ? { field: "hourlyRate", before: r.hourly_rate_before, after: r.hourly_rate_after } : { field: "hourlyRate", hidden: true });
  if (has("companies_authorized")) out.push({ field: "tills", before: tills(r.companies_before), after: tills(r.companies_after) });
  if (has("pin")) out.push({ field: "pin" });
  return out;
}

function byOf(r: Row): ChangeRow["by"] {
  const base = { dbUser: r.db_session_user, dbRole: r.db_current_user };
  if (r.actor === null || r.actor === "") return { kind: "outside", actor: null, name: null, ...base };
  if (r.actor.startsWith(TOOL_PREFIX)) return { kind: "tool", actor: r.actor, name: r.actor.slice(TOOL_PREFIX.length), ...base };
  const n = (r.actor_name ?? "").trim();
  return { kind: "app", actor: r.actor, name: n === "" ? r.actor : n, ...base };
}

/** rpcGetStaffChangeLog (admin): the count of changes made outside the app lately, and one page of the log, newest first. */
export async function page(db: Db, viewer: { role: string } | null, input: unknown): Promise<ChangeLogOut> {
  const q = readInput(input);
  // The window is the database's clock, as the rows' times are.
  const count = await db.one<{ n: number }>(
    "select count(*)::int as n from ops.staff_change_log where actor is null and changed_at >= now() - make_interval(days => $1)",
    [OUTSIDE_DAYS],
  );
  const rows = await db.query<Row>(
    `select l.change_id::text as change_id, l.changed_at, l.staff_id, s.name as staff_name, l.operation, l.fields,
            l.role_before, l.role_after, l.active_before, l.active_after, l.hourly_rate_before, l.hourly_rate_after,
            l.companies_before, l.companies_after, l.db_session_user, l.db_current_user, l.actor, a.name as actor_name
       from ops.staff_change_log l
       left join ops.staff s on s.staff_id = l.staff_id
       left join ops.staff a on a.staff_id = l.actor
      where ($1::bigint is null or l.change_id < $1::bigint) and (not $2::boolean or l.actor is null)
      order by l.change_id desc
      limit $3`,
    [q.before, q.outsideOnly, q.limit + 1],
  );
  const canSeePay = viewerCanSeePay(viewer);
  const more = rows.length > q.limit;
  const shown = more ? rows.slice(0, q.limit) : rows;
  const out: ChangeRow[] = shown.map((r) => ({
    changeId: Number(r.change_id),
    at: r.changed_at.toISOString(),
    staffId: r.staff_id.trim(),
    staffName: r.staff_name === null ? null : r.staff_name.trim(),
    operation: r.operation === "insert" ? "insert" : "update",
    changes: changesOf(r, canSeePay),
    by: byOf(r),
  }));
  return { outsideCount: count.n, outsideDays: OUTSIDE_DAYS, rows: out, nextBefore: more && out.length > 0 ? (out[out.length - 1] as ChangeRow).changeId : null };
}
