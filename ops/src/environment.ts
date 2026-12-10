// Which environment this is (card K2, ADR-0045): the Worker's own word and the database's, and what each place
// does when they disagree.
//
// THE WORKER'S WORD is the plain variable OPS_ENVIRONMENT. ops/wrangler.toml says "local" at the top level, which
// is what `npm --prefix ops run dev` (wrangler dev) uses on a developer's or the owner's computer, and "staging" in
// [env.staging.vars] (vars are not inherited by an environment, so both are written; a test reads both through
// wrangler's own reader). The production Worker is the top level deployed by ONE step of the production workflow,
// `wrangler deploy --env="" --var OPS_ENVIRONMENT:production` (a --var wins over [vars]; a test pins the step):
// so nothing local can ever say "production", and a production deploy without that flag says "local", which its
// database (marked production) contradicts: unhealthy at the gate, and no scheduled job runs. Not a secret.
//
// THE DATABASE'S WORD is the one row of ops.environment (migration 0026), written only by the owner role: by the
// first workflow that migrates the database (ops/tools/environment.ts migrate: staging or production), by the
// local migrate command for a database on this computer (tools/db-migrate.ts: local, never anything else), and
// after that only by the owner's own command (npm --prefix ops run environment:set). No row: "unmarked".
//
// WHAT EACH PLACE DOES (the budget is one statement per scheduled firing and one per health check; no RPC pays
// anything: test/rpc-round-trips.test.ts pins those counts):
//
//   a scheduled job  runs only when the Worker says X and the database says X. Anything else (a mismatch, an
//                    unmarked database, a Worker with no word, a database it cannot read) does nothing at all (no
//                    nightly copy, no commission run, no keep-awake read) and logs ONE line. Unmarked is refused
//                    too: a workflow always marks the database before it deploys, so a deployed Worker over an
//                    unmarked database is a database nobody pointed it at on purpose; the guard's own read has
//                    already reached the database, so it still is not idle.
//   /health          unhealthy (503, db "wrong_environment", in words) when the database says one thing and the
//                    Worker another (or the Worker says nothing). Healthy over an unmarked database, as before (a
//                    workflow marks before it deploys, so its gate never sees one; a local `wrangler dev` over a
//                    fresh database is one); the body then has no `environment`. When both agree, the body says
//                    `environment` so the workflows' sign-in check can see it without touching the database.
//   the page         a Worker whose word is "staging" or "local" marks the app page it serves (<html
//                    data-ops-env="staging" | "local">), and the page's own CSS (src/Index.html, under html.ops-app)
//                    shows a thin line: "Staging: nothing here is kept", or "Local copy: not the live app" (a local copy may
//                    hold a real import for a rehearsal, so it never says "invented"). Production and Apps Script
//                    never get the attribute. No RPC answer changes.
//   locally          (wrangler dev; the Worker says "local") over a database migrated by the local command (marked
//                    local) or by a test (unmarked): healthy; the page shows the local line; a scheduled job runs
//                    only when the database is marked local (wrangler dev fires none by itself). Sign-in never
//                    reads the marker anywhere.
import type { Db } from "./db/client";

export const ENVIRONMENTS = ["staging", "production", "local"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];
/** What the database says: an environment, or no row yet. */
export type DbMark = Environment | "unmarked";

/** The Worker's variable (wrangler.toml [vars] and [env.staging.vars]). */
export const ENVIRONMENT_VAR = "OPS_ENVIRONMENT";
/** The one statement the guard and the health check send. */
export const READ_MARK_SQL = "select environment from ops.environment";

export const isEnvironment = (v: unknown): v is Environment => v === "staging" || v === "production" || v === "local";

/** The Worker's own word, or null when it has none (a unit test; a Worker deployed without wrangler.toml's vars). */
export function workerEnvironment(env: Readonly<Record<string, unknown>>): Environment | null {
  const v = env[ENVIRONMENT_VAR];
  return isEnvironment(v) ? v : null;
}

/** SQLSTATEs meaning "there is no such table (or schema) yet": a database the migrations have not reached. */
const NOT_THERE = new Set(["42P01", "3F000"]);

/** What the database says. Throws when it cannot be read for any other reason. */
export async function readMark(db: Db): Promise<DbMark> {
  let rows: Array<{ environment: unknown }>;
  try {
    rows = await db.query<{ environment: unknown }>(READ_MARK_SQL);
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (typeof code === "string" && NOT_THERE.has(code)) return "unmarked";
    throw err;
  }
  if (rows.length === 0) return "unmarked";
  const e = rows[0]?.environment;
  if (!isEnvironment(e)) throw new Error("ops.environment holds a value that is not staging, production or local");
  return e;
}

const said = (w: Environment | null): string => (w === null ? "does not say which environment it is (no OPS_ENVIRONMENT)" : `is ${w}`);

/** Why /health is not healthy, in words; null when it is. An unmarked database is healthy (see the top). */
export function healthProblem(worker: Environment | null, db: DbMark): string | null {
  if (db === "unmarked" || worker === db) return null;
  return `the Worker ${said(worker)} but its database says it is ${db}: the Worker's database link points at the wrong database`;
}

/** Why a scheduled job must not run, in words; null only when the Worker and the database say the same. */
export function scheduledProblem(worker: Environment | null, db: DbMark): string | null {
  if (worker !== null && worker === db) return null;
  if (db === "unmarked") return `the Worker ${said(worker)} and its database does not say which environment it is (no row in ops.environment)`;
  return healthProblem(worker, db) ?? `the Worker ${said(worker)} but its database says it is ${db}`;
}

export const SKIPPED_EVENT = "scheduled.skipped_wrong_environment";

/**
 * Before a scheduled job does anything: one connection, one statement, closed. True only when the two agree.
 * Otherwise ONE log line, and false. Never throws (an unreadable database is "do nothing", logged).
 */
export async function scheduledMayRun(
  openDb: () => Promise<Db & { close(): Promise<void> }>,
  env: Readonly<Record<string, unknown>>,
  cron: string | undefined,
  log: (entry: object) => void,
): Promise<boolean> {
  const worker = workerEnvironment(env);
  let mark: DbMark;
  let conn: (Db & { close(): Promise<void> }) | undefined;
  try {
    conn = await openDb();
    mark = await readMark(conn);
  } catch (err) {
    try {
      log({ event: SKIPPED_EVENT, cron: cron ?? null, reason: "the database could not be asked which environment it is", errorClass: err instanceof Error ? err.name : typeof err });
    } catch {
      // a failing logger must not make the job run
    }
    return false;
  } finally {
    await conn?.close().catch(() => undefined);
  }
  const problem = scheduledProblem(worker, mark);
  if (problem === null) return true;
  try {
    log({ event: SKIPPED_EVENT, cron: cron ?? null, reason: `${problem}: nothing was done (no nightly copy, no commission run, no keep-awake read)` });
  } catch {
    // as above
  }
  return false;
}

// ---- the page ------------------------------------------------------------------------------------------------

/** The attribute a Worker that is not production puts on the page's <html>; the page's CSS draws the line from it. */
export const pageAttribute = (e: Environment): string | null => (e === "production" ? null : `data-ops-env="${e}"`);

/**
 * The app page as a staging or local Worker sends it: the same bytes with ` data-ops-env="staging"` (or "local")
 * added to the first <html ...> tag. Anything else (production, no word, not a 200 HTML page, a HEAD) is returned
 * as it is.
 */
export async function markPage(res: Response, env: Readonly<Record<string, unknown>>, method: string): Promise<Response> {
  const worker = workerEnvironment(env);
  const attribute = worker === null ? null : pageAttribute(worker);
  if (attribute === null || method !== "GET" || res.status !== 200) return res;
  if (!(res.headers.get("content-type") ?? "").toLowerCase().includes("text/html")) return res;
  const text = await res.text();
  const marked = text.replace(/<html\b([^>]*)>/i, (_m, attrs: string) => `<html${attrs} ${attribute}>`);
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(marked, { status: res.status, statusText: res.statusText, headers });
}
