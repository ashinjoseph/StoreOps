// The Worker's entry. One fetch handler, four destinations:
//
//   GET|HEAD /?v=recon, /?v=sales   the two public pages (public/pages.ts): no session, the payload
//                                   built in one read-only transaction and inlined (ADR-0003)
//   /health                         the service and two database queries: is the link signed in as the app's
//                                   own role (db/role-check.ts; card P2-10)? does the database say the same
//                                   environment as the Worker (environment.ts; card K2)? 503 with the reason if not
//   /rpc/*                          the RPC router (contract, handlers, a real database connection)
//   /mcp                            the door for AI assistants (mcp/server.ts; ADR-0025): off unless the
//                                   setting assistants_enabled is true; a key, not a session
//   /files/receipt-original[/<id>]  receipt originals (receipts/routes.ts; ADR-0026): PUT adds one, GET
//                                   sends one back; the page's session as a bearer header, never a URL
//   /files/receipt-original/by-ticket/<ticket>
//                                   an assistant's original (receipts/routes.ts; card P5-12b): PUT only,
//                                   the one-time ticket is the only credential
//   /files/export/<books|pay|sales> a download (exports/route.ts; card S2, ADR-0043): POST only, a single-use
//                                   ticket from rpcStartExport and the page's session in the form body
//   everything else                 the static assets: the built page and its script (so / with any
//                                   other v, or none, is the app page, as before)
//
// Every answer leaves with the same security headers, whoever produced it.
// The page is never framed (the old app had to allow framing because Apps
// Script wraps it in an iframe; this one does not). There is deliberately no
// script-src policy for the app page yet: it is one large inline script. The
// public pages carry their own policy (one script, by hash; see secure()).
import { WHATSAPP_WEBHOOK_PATH, handleWhatsAppWebhook } from "./webhooks/whatsapp";
import rpcContractJson from "../contracts/rpc.json";
import rpcOpsJson from "../contracts/rpc-ops.json";
import { runWeeklyCommissions } from "./cron";
import { runNightlyFiring } from "./backup/nightly";
import { backupStorage, isBackupBucket } from "./backup/storage";
import { wipeOld as wipeOldDeliveries } from "./deliveries/deliveries";
import { connect, type Db } from "./db/client";
import { withTransaction } from "./db/tx";
import { sleep as tillSleep } from "./rpc/handlers/till-link";
import { connectionString, DbNotConfiguredError } from "./db/connection";
import { keepDatabaseAwake } from "./db/keep-awake";
import { EXPORT_PREFIX, handleExport } from "./exports/route";
import { checkRole } from "./db/role-check";
import { healthProblem, markPage, readMark, scheduledMayRun, workerEnvironment, type Environment } from "./environment";
import { handleMcp } from "./mcp/server";
import { handlePublic, publicView } from "./public/pages";
import { handleTicketUpload, handleUpload, handleView, UPLOAD_PATH, VIEW_CSP, VIEW_PREFIX, type ReceiptRouteDeps } from "./receipts/routes";
import { bucketStorage, isBucket } from "./receipts/storage";
import { TICKET_PREFIX } from "./receipts/tickets";
import { jobAt } from "./schedule";
import { notFound } from "./router";
import { mergeOpsContract, parseRpcContract, type RpcContract } from "./rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "./rpc/registry";
import { createRpcRouter } from "./rpc/router";

export interface Env {
  /** Static assets (wrangler [assets]). Absent in unit tests or when misconfigured. */
  ASSETS?: { fetch(request: Request): Promise<Response> };
  /** Cloudflare Hyperdrive: the database connection in a deployed Worker. */
  HYPERDRIVE?: { connectionString: string };
  /** A direct connection string (local development, tests). */
  OPS_DB_APP_URL?: string;
  PIN_PEPPER?: string;
  /** Which environment this Worker is: "production" or "staging" (wrangler.toml [vars]; environment.ts; card K2). */
  OPS_ENVIRONMENT?: string;
  /** Cloudflare R2: the bucket receipt originals are kept in (wrangler.toml [[r2_buckets]]). */
  RECEIPTS?: unknown;
  /** Cloudflare R2: the bucket the nightly copy is written to (wrangler.toml [[r2_buckets]]; card P4-06a). */
  BACKUPS?: unknown;
  [binding: string]: unknown;
}

export { connectionString, DbNotConfiguredError };

/** How many times the contract was parsed and a router built (for tests: both stay put after the first call). */
export const buildCounts = { contract: 0, router: 0 };

type RpcHandle = (request: Request) => Promise<Response>;

let contract: RpcContract | undefined;
const routers = new WeakMap<object, RpcHandle>();

/** Built once per isolate: a Worker's env object is the same for every request it serves. */
function rpcRouter(env: Env): RpcHandle {
  let router = routers.get(env);
  if (router === undefined) {
    if (contract === undefined) {
      contract = parseRpcContract(mergeOpsContract(rpcContractJson, rpcOpsJson));
      buildCounts.contract++;
    }
    router = createRpcRouter({
      contract,
      handlers,
      resolveSession,
      errorPrefixed: ERROR_PREFIXED,
      env,
      openDb: async () => connect(connectionString(env)),
    });
    routers.set(env, router);
    buildCounts.router++;
  }
  return router;
}

const HEALTH_TIMEOUT_MS = 2000;

type DbState = { ok: true; environment: Environment | null } | "down" | { reason: string; kind: "wrong_role" | "wrong_environment" };

/**
 * ok when the role check (db/role-check.ts: one statement) answers within the timeout and the database link
 * signs in as the app's own role, and the database's environment (environment.ts: one more statement, on the same
 * connection; card K2) does not contradict the Worker's; the reason, in words, when either is wrong; "down" when
 * the database cannot be reached or does not answer in time. Never throws; says nothing about why the database is
 * down, and the reason never says where the database is or who signed in.
 */
async function databaseState(env: Env): Promise<DbState> {
  let conn: Awaited<ReturnType<typeof connect>> | undefined;
  const attempt = (async (): Promise<DbState> => {
    conn = await connect(connectionString(env));
    const problem = await checkRole(conn);
    if (problem !== null) return { reason: problem, kind: "wrong_role" };
    const mark = await readMark(conn);
    const wrong = healthProblem(workerEnvironment(env), mark);
    if (wrong !== null) return { reason: wrong, kind: "wrong_environment" };
    return { ok: true, environment: mark === "unmarked" ? null : mark };
  })();
  // A connection that finishes opening after the timeout must still be closed.
  const settled = attempt.finally(() => conn?.close().catch(() => undefined));
  settled.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), HEALTH_TIMEOUT_MS);
  });
  try {
    return await Promise.race([settled, timeout]);
  } catch {
    return "down";
  } finally {
    clearTimeout(timer);
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function health(env: Env): Promise<Response> {
  const state = await databaseState(env);
  if (state === "down") return json({ ok: false, service: "storeops-ops", db: "down" }, 503);
  if ("ok" in state) {
    // `environment` only when the database is marked (and so agrees): an unmarked database answers exactly as before.
    const body = state.environment === null ? { ok: true, service: "storeops-ops", db: "ok" } : { ok: true, service: "storeops-ops", db: "ok", environment: state.environment };
    return json(body, 200);
  }
  return json({ ok: false, service: "storeops-ops", db: state.kind, reason: state.reason }, 503);
}

const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["x-content-type-options", "nosniff"],
  ["referrer-policy", "no-referrer"],
  ["x-frame-options", "DENY"],
  ["content-security-policy", "frame-ancestors 'none'"],
];

/**
 * A copy of `res` with the security headers set (a response from another handler may have immutable headers).
 * `policy.csp` replaces the default content-security-policy for this one response (the public pages:
 * their one inline script, by hash); it is never taken from the response itself.
 */
function secure(res: Response, path: string, policy: { csp?: string } = {}): Response {
  const headers = new Headers(res.headers);
  for (const [name, value] of SECURITY_HEADERS) headers.set(name, value);
  if (policy.csp !== undefined) headers.set("content-security-policy", policy.csp);
  const isPage = path === "/" || path.endsWith(".html") || (headers.get("content-type") ?? "").toLowerCase().includes("text/html");
  // The app page itself (a static asset, which carries an ETag that changes with every deploy): "no-cache" means
  // the browser keeps a copy but asks before using it, so a repeat open is a 304 of a few hundred bytes instead of
  // 140 KB, and a new deploy can never be shown stale (card R8). Everything else that is a page, with no ETag of
  // its own to ask about (the public pages carry data, and take their own policy), stays "no-store".
  if (isPage) headers.set("cache-control", headers.has("etag") && policy.csp === undefined ? "no-cache" : "no-store");
  else if (path === "/transport.js" && !headers.has("cache-control")) headers.set("cache-control", "public, max-age=300");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function receiptDeps(env: Env): ReceiptRouteDeps {
  return {
    openDb: async () => connect(connectionString(env)),
    resolveSession,
    storage: isBucket(env.RECEIPTS) ? bucketStorage(env.RECEIPTS) : null,
    now: () => new Date(),
    log: (entry) => console.error(entry),
  };
}

async function route(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith("/rpc/")) return rpcRouter(env)(request);
  if (pathname === UPLOAD_PATH) return handleUpload(request, receiptDeps(env));
  if (pathname.startsWith(TICKET_PREFIX)) return handleTicketUpload(request, receiptDeps(env));
  if (pathname.startsWith(VIEW_PREFIX)) return handleView(request, receiptDeps(env));
  if (pathname.startsWith(EXPORT_PREFIX)) {
    return handleExport(request, { openDb: async () => connect(connectionString(env)), resolveSession, now: () => new Date(), log: (entry) => console.error(entry) });
  }
  if (pathname === "/mcp") {
    return handleMcp(request, {
      openDb: async () => connect(connectionString(env)),
      now: () => new Date(),
      log: (entry) => console.error(entry),
      storage: isBucket(env.RECEIPTS) ? bucketStorage(env.RECEIPTS) : null,
      till: { env: env as unknown as Readonly<Record<string, unknown>>, fetch: (input, init) => fetch(input, init), sleep: tillSleep },
    });
  }
  if (pathname === WHATSAPP_WEBHOOK_PATH) {
    return handleWhatsAppWebhook(request, { openDb: async () => connect(connectionString(env)), env: env as unknown as Readonly<Record<string, unknown>>, log: (entry) => console.error(entry) });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: { code: "method_not_allowed", message: "Only GET and HEAD." } }, 405);
  }
  if (pathname === "/health") return health(env);
  if (env.ASSETS === undefined) return notFound();
  // A staging Worker marks the app page so it shows "Staging: nothing here is kept" (environment.ts; card K2).
  return markPage(await env.ASSETS.fetch(request), env, request.method);
}

/**
 * Every answer says how long it took (card R8): `Server-Timing: total;dur=<ms>` here, and the /rpc router adds its
 * own, fuller one (total, conn, db, q) which this leaves alone. Numbers only: no path, no name, nothing of a person.
 */
function timed(res: Response, t0: number, path: string): Response {
  // Not on the doors that promise one fixed answer to every refusal (/files, /mcp: their tests compare the headers
  // byte for byte, and a duration is never the same twice).
  if (path.startsWith("/files/") || path === "/mcp") return res;
  if (!res.headers.has("server-timing")) res.headers.set("server-timing", `total;dur=${(Math.round((performance.now() - t0) * 10) / 10).toFixed(1)}`);
  return res;
}

/** The nightly wipe of delivery customers' details: its own connection and transaction, after the copy. */
export async function wipeDeliveryDetails(openDb: () => Promise<Db & { close(): Promise<void> }>, now: Date): Promise<number> {
  const conn = await openDb();
  try {
    return await withTransaction(conn, (tx) => wipeOldDeliveries(tx, now));
  } finally {
    await conn.close().catch(() => undefined);
  }
}

export default {
  async fetch(request: Request, env: Env, _ctx?: unknown): Promise<Response> {
    const t0 = performance.now();
    const path = new URL(request.url).pathname;
    if (publicView(request) !== null) {
      const { response, csp } = await handlePublic(request, env, {
        openDb: async () => connect(connectionString(env)),
        now: () => new Date(),
        log: (entry) => console.error(entry),
      });
      // (no Server-Timing here: the no-login pages' header set is pinned by test/public-pages.test.ts, card R8)
      return secure(response, path, { csp });
    }
    // An original is served with its own sandboxing policy (receipts/routes.ts), never the page's.
    return timed(secure(await route(request, env), path, path.startsWith(VIEW_PREFIX) ? { csp: VIEW_CSP } : {}), t0, path);
  },
  /**
   * The scheduled jobs (wrangler.toml [triggers]: ONE expression, the four UTC hours that can be 03:00 or 09:00 in
   * Toronto, every day; card K3, src/schedule.ts). Each job is independent of the other.
   *   FIRST, for every firing (card K2): the Worker's OPS_ENVIRONMENT against the database's ops.environment, one
   *     statement (environment.ts scheduledMayRun). Unless the two say the same, nothing below runs: one log line.
   *   THEN what the firing is, from its scheduled time alone on the Toronto clock (schedule.ts jobAt); the cron
   *     string is read once, for the guard's log line, and never decides anything (a test fails if it does):
   *   03:00 in Toronto: the nightly copy (src/backup/nightly.ts). A failed copy is audited and logged and is never
   *     thrown, so it cannot touch the Monday run.
   *   09:00 in Toronto on a Monday: the commission run (src/cron.ts), exactly as before. It throws when the run
   *     fails, so Cloudflare records the failure.
   *   Anything else: one trivial read (the keep-awake, card P2-10: every firing reaches the database, so a free
   *     hosted project is never idle long enough to be paused). It never throws.
   */
  async scheduled(controller: { scheduledTime: number; cron?: string }, env: Env, _ctx?: unknown): Promise<void> {
    if (!(await scheduledMayRun(async () => connect(connectionString(env)), env, controller.cron, (entry) => console.error(entry)))) return;
    const job = jobAt(new Date(controller.scheduledTime));
    if (job === "keep_awake") {
      await keepDatabaseAwake(async () => connect(connectionString(env)), (entry) => console.error(entry));
      return;
    }
    if (job === "nightly_copy") {
      // The scheduled time plus the time that has passed since (performance.now only moves forward), so the audit row can say how long the copy took.
      const t0 = performance.now();
      // runNightlyFiring: the copy (it checks the hour again: were it ever not 03:00, it would make the keep-awake read instead).
      await runNightlyFiring({
        openDb: async () => connect(connectionString(env)),
        storage: isBackupBucket(env.BACKUPS) ? backupStorage(env.BACKUPS) : null,
        now: () => new Date(controller.scheduledTime + (performance.now() - t0)),
        log: (entry) => console.error(entry),
        actorId: "SYSTEM",
      }).catch((err: unknown) => console.error({ event: "backup.cron.error", errorClass: err instanceof Error ? err.name : typeof err }));
      // Card P5-07: after the copy, blank the customer details of deliveries done more than 7 days ago (the owner, Dec 12).
      await wipeDeliveryDetails(async () => connect(connectionString(env)), new Date(controller.scheduledTime + (performance.now() - t0))).catch((err: unknown) =>
        console.error({ event: "delivery.wipe.error", errorClass: err instanceof Error ? err.name : typeof err }),
      );
      return;
    }
    await runWeeklyCommissions({
      openDb: async () => connect(connectionString(env)),
      now: () => new Date(controller.scheduledTime),
      env,
      fetch: (input, init) => fetch(input, init),
      log: (entry) => console.error(entry),
    });
  },
};
