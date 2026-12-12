// Per-person access (card B2): the ticks any person holds, read from the database (the session carries the
// caller's own; this is for the person acted on, or an actor known only by id). One statement.
import type { Db } from "../db/client";
import { abilitiesFrom } from "./abilities";
import type { Role } from "./types";

/** The two columns for the person `alias` (a row of ops.staff): their standing ticks and how many tick rows they have. */
export const ticksColumns = (alias: string): string =>
  `(select array_agg(a.ability order by a.ability) filter (where a.revoked_at is null) from ops.staff_access a where a.staff_id = ${alias}.staff_id) as abilities,
   (select count(*)::int from ops.staff_access a where a.staff_id = ${alias}.staff_id) as tick_rows`;

/** A person's role and ticks (their role's day-one ticks when never ticked), or null for no such person. */
export async function heldBy(db: Db, staffId: string): Promise<{ staffId: string; role: string; abilities: readonly string[] } | null> {
  const r = await db.maybeOne<{ staff_id: string; role: string; abilities: string[] | null; tick_rows: number }>(
    `select s.staff_id, s.role, ${ticksColumns("s")} from ops.staff s where s.staff_id = $1`,
    [staffId],
  );
  return r === null ? null : { staffId: r.staff_id.trim(), role: r.role, abilities: abilitiesFrom(r.role as Role, r.abilities, r.tick_rows) };
}
