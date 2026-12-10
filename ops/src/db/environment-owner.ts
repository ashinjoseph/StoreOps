// The owner's side of the environment marker (card K2, ADR-0045): reading and writing ops.environment as
// ops_owner, from Node (the workflows' tool ops/tools/environment.ts, the local migrate command, the staging seed).
// The Worker never imports this file; its side is src/environment.ts.
//
// With extensions on purpose: tools/db-migrate.ts runs it under plain Node, without the resolver.
import type pg from "pg";
import { isEnvironment, READ_MARK_SQL, type DbMark, type Environment } from "../environment.ts";

/** The fictional store's mark in the audit log (src/staging/seed.ts MARKER_ACTION; repeated here so this file needs no resolver). */
export const FICTIONAL_MARKER_ACTION = "staging.seeded";

const NOT_THERE = new Set(["42P01", "3F000"]);
const codeOf = (err: unknown): unknown => (err as { code?: unknown } | null)?.code;

/** What the database says; "unmarked" when there is no row, or no table yet (a database before migration 0026). */
export async function ownerReadMark(client: pg.Client): Promise<DbMark> {
  try {
    const r = await client.query<{ environment: unknown }>(READ_MARK_SQL);
    const e = r.rows[0]?.environment;
    if (e === undefined) return "unmarked";
    if (!isEnvironment(e)) throw new Error("ops.environment holds a value that is not staging, production or local");
    return e;
  } catch (err) {
    if (typeof codeOf(err) === "string" && NOT_THERE.has(codeOf(err) as string)) return "unmarked";
    throw err;
  }
}

/** Does the audit log carry the fictional store's mark? False when there is no audit log yet. */
export async function holdsFictionalStore(client: pg.Client): Promise<boolean> {
  try {
    const r = await client.query<{ yes: boolean }>("select exists (select 1 from ops.audit_log where action = $1) as yes", [FICTIONAL_MARKER_ACTION]);
    return r.rows[0]?.yes === true;
  } catch (err) {
    if (typeof codeOf(err) === "string" && NOT_THERE.has(codeOf(err) as string)) return false;
    throw err;
  }
}

export type MarkedBy = "workflow" | "local-migrate" | "owner";

/** A commit as the marker stores it: 7 to 40 hex digits, else "unknown". */
export const commitOf = (sha: string | undefined): string => (typeof sha === "string" && /^[0-9a-f]{7,40}$/.test(sha) ? sha : "unknown");

/**
 * Mark an UNMARKED database as `environment`. A marked one is never changed here (the insert does nothing on the
 * one row that is there). Returns what the database said before and says after.
 */
export async function markIfUnmarked(client: pg.Client, environment: Environment, commit: string, by: MarkedBy, now: Date): Promise<{ before: DbMark; after: DbMark }> {
  const before = await ownerReadMark(client);
  if (before === "unmarked") {
    await client.query(
      "insert into ops.environment (only_row, environment, marked_at, marked_commit, marked_by) values (true, $1, $2, $3, $4) on conflict (only_row) do nothing",
      [environment, now.toISOString(), commit, by],
    );
  }
  return { before, after: await ownerReadMark(client) };
}

/**
 * Why a workflow for `target` must stop before it touches anything, in one plain sentence naming the GitHub
 * secret that points at the wrong database; null when it may go on.
 *   staging     stops when the database says production (or local: a computer's database is nobody's staging).
 *   production  stops when the database says staging or local, or holds the fictional store (staging.seeded).
 * An unmarked database is not refused: the workflow marks it, after its migrations, as its own environment.
 */
export function workflowRefusal(target: "staging" | "production", mark: DbMark, fictional: boolean, secret: string): string | null {
  if (target === "staging") {
    if (mark === "production" || mark === "local") {
      return `The database that the GitHub secret ${secret} points at says it is ${mark}, not staging: the staging workflow stopped before touching it (nothing was migrated, seeded or deployed). Point ${secret} at the staging database, or pause staging deploys (the repository variable OPS_STAGING_DEPLOY = off).`;
    }
    return null;
  }
  if (mark === "staging" || mark === "local") {
    return `The database that the GitHub secret ${secret} points at says it is ${mark}, not production: the production workflow stopped before touching it (nothing was migrated or deployed). Point ${secret} at the production database; if this database really is to become production, the owner changes its mark first (npm --prefix ops run environment:set).`;
  }
  if (fictional) {
    return `The database that the GitHub secret ${secret} points at holds the fictional store (its audit log has the row ${FICTIONAL_MARKER_ACTION}): the production workflow stopped before touching it, so nobody signs in to invented data on the real address. Empty it and import the real data first (the cutover runbook), or point ${secret} at the production database.`;
  }
  return null;
}
