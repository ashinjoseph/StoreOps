/// <reference types="node" />
/**
 * The staging workflow's own steps (card P2-10; .github/workflows/ops-staging-deploy.yml), here so they have
 * tests (ops/test/staging-tool.test.ts) instead of being shell inside YAML.
 *
 *   node --experimental-strip-types ops/tools/staging.ts preflight   every secret present; the migration secret shaped right
 *   node --experimental-strip-types ops/tools/staging.ts buckets     the two staging buckets exist (made if missing)
 *   node --experimental-strip-types ops/tools/staging.ts health      the deployed /health answers 200 and healthy
 *   node --experimental-strip-types ops/tools/staging.ts signin      the fictional admin signs in, once, with the seed PIN
 *                                                                     (card P2-10b; only when the seed ran or found its own load)
 *   node --experimental-strip-types ops/tools/staging.ts timings     one line: what a sign-in and two reads cost, as the runner
 *                                                                     sees them and as the Worker says (card R8; never fails a run)
 *
 * Exit code: 0 passed, 1 failed (the reason printed in words), 2 usage.
 *
 * NEVER prints a secret's value. Secrets arrive in the environment (the workflow's `env:`), are passed on to
 * wrangler the same way, never as an argument; what is printed is names, verdicts and wrangler's own words
 * with the account id and token blanked out. Lines starting "::error::" and "::notice::" are GitHub's
 * annotations: they show on the run's summary page.
 *
 * Imports nothing outside Node, so preflight runs before `npm ci`.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

export const GUIDE = "docs/guides/hosted-deploy.md";
const STEP_HYPERDRIVE = `${GUIDE}, "Step 1"`;
const STEP_SECRETS = `${GUIDE}, "Step 2"`;
const STEP_TOKEN = `${GUIDE}, "Step 5"`;
const STEP_FIRST_RUN = `${GUIDE}, "Step 3"`;
const STEP_PEPPER = `${GUIDE}, "Step 4"`;
const FICTIONAL_SECTION = `${GUIDE}, "Try it with the fictional store"`;

export const STAGING_BUCKETS = ["storeops-receipts-staging", "storeops-backups-staging"] as const;

export interface Outcome {
  ok: boolean;
  lines: string[];
}

type Env = Readonly<Record<string, string | undefined>>;

const present = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== "";
const error = (text: string): string => `::error::${text}`;
const notice = (text: string): string => `::notice::${text}`;

// ---- preflight ------------------------------------------------------------------------------------------

const NEEDED: ReadonlyArray<readonly [string, string, string]> = [
  ["CLOUDFLARE_API_TOKEN", "the GitHub secret", STEP_TOKEN],
  ["CLOUDFLARE_ACCOUNT_ID", "the GitHub secret", STEP_TOKEN],
  ["OPS_DB_OWNER_URL", "the GitHub secret", STEP_SECRETS],
  ["OPS_DB_CA_CERT", "the GitHub variable (or secret)", STEP_SECRETS],
];

const UNCHECKED_SSLMODES = new Set(["disable", "allow", "prefer", "no-verify"]);
const PEM_CERT = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/;

/**
 * Which mistake the user part of the migration secret is, in words. It says the KIND of mistake only: the user
 * itself is never shown (a mangled string can carry part of the password there).
 */
function wrongUser(user: string): string {
  const must = "the migrations must sign in as ops_owner (on the Session pooler, written ops_owner.<project ref>), never as postgres or the app";
  const u = user.trim().toLowerCase();
  if (u === "") return `OPS_DB_OWNER_URL has no user in it: it should start postgresql://ops_owner.<project ref>:<ops_owner's password>@ ; ${must}`;
  if (u === "postgres" || u.startsWith("postgres.")) {
    return `OPS_DB_OWNER_URL still signs in as postgres: change "postgres" at the start of the user to "ops_owner" (keep the dot and the project reference after it) and put ops_owner's password, not the project's; ${must}`;
  }
  if (u === "ops_app" || u.startsWith("ops_app.")) return `OPS_DB_OWNER_URL signs in as ops_app, the app's own role: ${must}`;
  if (u === "ops_read" || u.startsWith("ops_read.")) return `OPS_DB_OWNER_URL signs in as ops_read, the read-only role: ${must}`;
  if (u.replace(/[^a-z]/g, "").includes("opsowner")) {
    return `OPS_DB_OWNER_URL's user is close to ops_owner but not exactly it: it must be ops_owner.<project ref>, all lower case, with an underscore, one dot before the project reference, and no spaces or brackets; ${must}`;
  }
  return `OPS_DB_OWNER_URL signs in as another user: ${must}`;
}

/** What is wrong with the migration secret, in words that never quote it; null when nothing is. */
export function ownerUrlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return "OPS_DB_OWNER_URL is not a postgres:// connection string";
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return "OPS_DB_OWNER_URL is not a postgres:// connection string";
  const user = decodeURIComponent(url.username);
  // On Supabase's pooler the user is written ops_owner.<project ref>; directly, plain ops_owner.
  if (user !== "ops_owner" && !user.startsWith("ops_owner.")) return wrongUser(user);
  if (url.password === "") return "OPS_DB_OWNER_URL has no password in it: put ops_owner's password where the string says [YOUR-PASSWORD]";
  // The password's shape only (it is never shown): the mistakes a pasted template invites.
  let password = url.password;
  try {
    password = decodeURIComponent(url.password);
  } catch {
    /* a stray % in it: judged as typed */
  }
  if (/^\[?YOUR-PASSWORD\]?$/i.test(password)) return "OPS_DB_OWNER_URL still says [YOUR-PASSWORD]: put ops_owner's password there, without the square brackets";
  if (password.startsWith("[") && password.endsWith("]")) {
    return "OPS_DB_OWNER_URL has square brackets around the password: Supabase's [YOUR-PASSWORD] is replaced whole, brackets included, by ops_owner's password";
  }
  if (/\s/.test(password)) return "OPS_DB_OWNER_URL has a space or a line break in the password: paste the password with nothing before or after it";
  if (/^db\..+\.supabase\.co$/i.test(url.hostname)) {
    return "OPS_DB_OWNER_URL is the database's direct address, which GitHub's runners cannot reach (it has no IPv4): use the Session pooler string instead";
  }
  const mode = url.searchParams.get("sslmode");
  if (mode !== null && UNCHECKED_SSLMODES.has(mode.toLowerCase())) {
    return "OPS_DB_OWNER_URL asks for an sslmode that would not check the database's certificate: remove the ?sslmode=... part";
  }
  return null;
}

export function preflight(env: Env): Outcome {
  const lines: string[] = [];
  let ok = true;
  for (const [name, kind, where] of NEEDED) {
    if (!present(env[name])) {
      ok = false;
      lines.push(error(`${kind} ${name} is missing or empty. Add it in GitHub: the repository's Settings, Secrets and variables, Actions (${where}).`));
    }
  }
  const owner = env["OPS_DB_OWNER_URL"];
  if (present(owner)) {
    const problem = ownerUrlProblem(owner);
    if (problem !== null) {
      ok = false;
      lines.push(error(`${problem} (${STEP_SECRETS}).`));
    }
  }
  const ca = env["OPS_DB_CA_CERT"];
  if (present(ca) && !PEM_CERT.test(ca)) {
    ok = false;
    lines.push(error(`OPS_DB_CA_CERT is not a certificate in PEM text: paste the whole contents of the file downloaded from Supabase, from -----BEGIN CERTIFICATE----- to -----END CERTIFICATE----- (${STEP_SECRETS}).`));
  }
  // What no step here can check: the Hyperdrive config's own settings. The health gate catches the user; the
  // caching it cannot see, so it is said on every run.
  lines.push(
    notice(
      `Not checked by this run: the Hyperdrive config must sign in as ops_app and must have query caching turned OFF (cached reads are not refreshed by writes: sessions, permissions and money would be read stale). Set both in the Cloudflare dashboard (${STEP_HYPERDRIVE}).`,
    ),
  );
  if (ok) lines.push("preflight: every secret is present (values not shown)");
  return { ok, lines };
}

// ---- buckets --------------------------------------------------------------------------------------------

/** Runs `npx wrangler <args>` in ops/ with the secrets in its environment; the output is stdout and stderr together. */
export type Runner = (args: string[]) => { status: number; output: string };

/** Blank out the values of the secrets this step holds, should wrangler ever print one. */
function blank(text: string, env: Env): string {
  let out = text;
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
    const v = env[name];
    if (present(v) && v.trim().length >= 4) out = out.split(v.trim()).join("***");
  }
  return out;
}

export function ensureBuckets(run: Runner, env: Env): Outcome {
  const lines: string[] = [];
  for (const bucket of STAGING_BUCKETS) {
    const { status, output } = run(["r2", "bucket", "create", bucket]);
    if (status === 0) {
      lines.push(`bucket ${bucket}: created`);
      continue;
    }
    if (/\b10004\b|already exists/i.test(output)) {
      lines.push(`bucket ${bucket}: already there`);
      continue;
    }
    if (/\b10000\b|Authentication error|\b403\b|not authori[sz]ed|Unauthori[sz]ed|permission/i.test(output)) {
      lines.push(
        error(
          `Cloudflare refused to make the bucket ${bucket}: the token CLOUDFLARE_API_TOKEN may not manage R2 buckets. Give it the permission "Workers R2 Storage: Edit" (the "Edit Cloudflare Workers" template has it) (${STEP_TOKEN}).`,
        ),
      );
      return { ok: false, lines };
    }
    lines.push(error(`Making the bucket ${bucket} failed. Wrangler said:`));
    lines.push(blank(output.trim(), env));
    return { ok: false, lines };
  }
  return { ok: true, lines };
}

// ---- the deployed address and the health gate -----------------------------------------------------------

/** The Worker's address from wrangler's output file (WRANGLER_OUTPUT_FILE_PATH): the last deploy record's https target. */
export function deployedAddress(outputFileText: string): string | null {
  let address: string | null = null;
  for (const line of outputFileText.split("\n")) {
    if (line.trim() === "") continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const e = entry as { type?: unknown; targets?: unknown };
    if (e.type !== "deploy" || !Array.isArray(e.targets)) continue;
    const https = e.targets.find((t): t is string => typeof t === "string" && /^https:\/\/[^\s/]+$/.test(t));
    address = https ?? null;
  }
  return address;
}

export interface HealthAnswer {
  status: number;
  text(): Promise<string>;
}

export interface HealthDeps {
  address: string;
  fetch: (url: string) => Promise<HealthAnswer>;
  sleep: (ms: number) => Promise<void>;
  attempts?: number;
  delayMs?: number;
  /** Card K2: the environment the database must say (the body's `environment`). Omitted: not asked. */
  expect?: "staging" | "production";
  /** The word for the Worker in the messages (default "staging"). */
  who?: string;
  /** The GitHub secret the migrations used, named in a message. */
  ownerSecret?: string;
}

export async function healthGate(deps: HealthDeps): Promise<Outcome> {
  const attempts = deps.attempts ?? 12;
  const who = deps.who ?? "staging";
  const url = `${deps.address}/health`;
  const lines: string[] = [];
  let last = "no answer";
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await deps.fetch(url);
      let body: { ok?: unknown; db?: unknown; reason?: unknown; environment?: unknown } = {};
      try {
        body = JSON.parse(await res.text()) as typeof body;
      } catch {
        body = {};
      }
      if (res.status === 200 && body.ok === true && body.db === "ok") {
        // Card K2: when the gate is told which environment it deploys, the database must say so too (the migrate
        // step marked it): an answer without it is a Worker or a database that does not say who it is.
        if (deps.expect !== undefined && body.environment !== deps.expect) {
          const got = typeof body.environment === "string" ? `says ${body.environment}` : "does not say which environment it is";
          lines.push(error(`The ${who} Worker answered healthy but its database ${got}, not ${deps.expect}: the deploy is not trusted. Check that the Worker's Hyperdrive config points at the same database as ${deps.ownerSecret ?? "the migration secret"} (${GUIDE}).`));
          return { ok: false, lines };
        }
        lines.push(`health: ${url} answered 200 and healthy (attempt ${i})${deps.expect !== undefined ? `, environment ${deps.expect}` : ""}`);
        return { ok: true, lines };
      }
      if (body.db === "wrong_environment") {
        const reason = typeof body.reason === "string" ? body.reason : "the Worker and its database do not say the same environment";
        lines.push(error(`The ${who} Worker refuses to call itself healthy: ${reason}. Its Hyperdrive config must point at the ${who} database (${GUIDE}); its scheduled jobs do nothing until this is fixed.`));
        return { ok: false, lines };
      }
      if (body.db === "wrong_role") {
        const reason = typeof body.reason === "string" ? body.reason : "the database link does not sign in as the app's role";
        lines.push(error(`The ${who} Worker refuses to call itself healthy: ${reason}. Edit the Hyperdrive config so it signs in as ops_app with the app's password, then push again or re-run this workflow (${STEP_HYPERDRIVE}).`));
        return { ok: false, lines };
      }
      last = body.db === "down" ? "down" : `HTTP ${res.status}`;
    } catch (err) {
      last = err instanceof Error ? err.name : "no answer";
    }
    if (i < attempts) await deps.sleep(deps.delayMs ?? 5000);
  }
  if (last === "down") {
    lines.push(
      error(
        `The ${who} Worker answers but cannot reach the database (/health says db down after ${attempts} tries). Check the Hyperdrive config: the Session pooler host and port, user ops_app and its password (${STEP_HYPERDRIVE}); and that the Supabase project is not paused.`,
      ),
    );
  } else {
    lines.push(error(`The ${who} address did not answer /health with 200 after ${attempts} tries (last: ${last}). A new workers.dev address can take a minute: re-run the workflow; if it persists, see ${STEP_FIRST_RUN}.`));
  }
  return { ok: false, lines };
}

// ---- the sign-in check (card P2-10b) ----------------------------------------------------------------------

/**
 * The only way to learn that the pepper the seed hashed the PINs with (the GitHub secret OPS_STAGING_PIN_PEPPER)
 * is the Worker's PIN_PEPPER, which nothing can read back: sign in with it. ONE attempt per run, never a retry: a
 * refused attempt counts towards the app's own lockout (login_max_fails, 5, within login_lockout_mins of the first
 * refusal, per name: 1440, a day, in the staging seed since card R5), so a wrong pepper costs one failure per run
 * and a sixth run within that day finds the name locked; the lock ends 1440 minutes after the first refused
 * attempt. A success clears the count.
 */
export const PEPPER_MISMATCH = "the PIN was refused: OPS_STAGING_PIN_PEPPER in GitHub is not the same value as PIN_PEPPER on the Worker (or the Worker has none)";

/** The staging Worker's own workers.dev address, and nothing else, is ever signed in to. */
export const STAGING_HOST = /^storeops-ops-staging\.[a-z0-9-]+\.workers\.dev$/;

export interface RpcAnswer {
  status: number;
  text(): Promise<string>;
  /** A response header's value (card R8: Server-Timing), or null. Optional so that a stand-in without headers still fits. */
  header?(name: string): string | null;
}

export interface SignInDeps {
  address: string;
  name: string;
  pin: string;
  /** POST `body` (JSON) to `url`; one call is one request, never retried here. */
  post: (url: string, body: string) => Promise<RpcAnswer>;
}

interface RpcBody {
  ok?: unknown;
  result?: { success?: unknown; token?: unknown; error?: unknown } | null;
  error?: { message?: unknown };
}

async function readRpc(res: RpcAnswer): Promise<RpcBody> {
  try {
    return JSON.parse(await res.text()) as RpcBody;
  } catch {
    return {};
  }
}

export async function signInCheck(deps: SignInDeps): Promise<Outcome> {
  const lines: string[] = [];
  let res: RpcAnswer;
  try {
    res = await deps.post(`${deps.address}/rpc/rpcLogin`, JSON.stringify({ args: [deps.name, deps.pin] }));
  } catch (err) {
    lines.push(error(`The sign-in check could not reach ${deps.address} (${err instanceof Error ? err.name : "no answer"}). It tries once only; re-run the workflow.`));
    return { ok: false, lines };
  }
  const body = await readRpc(res);
  const result = body.result;
  if (res.status === 200 && body.ok === true && result && result.success === true && typeof result.token === "string" && result.token !== "") {
    lines.push("sign-in check: the fictional admin signed in with OPS_STAGING_SEED_PIN: the two peppers are the same.");
    // Sign out again, so the check leaves no session behind. Never printed: the token.
    let out: RpcAnswer | null = null;
    try {
      out = await deps.post(`${deps.address}/rpc/rpcLogout`, JSON.stringify({ args: [result.token] }));
    } catch {
      out = null;
    }
    const outBody = out === null ? {} : await readRpc(out);
    if (out !== null && out.status === 200 && outBody.ok === true) lines.push("sign-in check: signed out again.");
    else lines.push("::warning::The sign-in check signed in but could not sign out: the session ends by itself after 24 hours (the setting session_hours).");
    return { ok: true, lines };
  }
  if (res.status === 200 && body.ok === true && result && result.success === false) {
    const said = typeof result.error === "string" ? result.error : "";
    // The Operations app's words since card R1 (auth/limits.ts MESSAGES); the old ones are still recognised.
    if (/^Too many (failed attempts|wrong tries)|^Sign-in on new phones is paused/.test(said)) {
      lines.push(
        error(
          `The fictional admin is locked out by the app's own lockout (5 refused sign-ins within login_lockout_mins of the first: a day, 1440 minutes, in the staging seed), so this run's PIN was not even checked. The earlier refusals mean OPS_STAGING_PIN_PEPPER in GitHub is not the same value as PIN_PEPPER on the Worker. Make the two the same (${FICTIONAL_SECTION}, item 1), then wait until the lockout ends (the app said: ${said}) or have an admin press Let them sign in on the Staff screen, then re-run.`,
        ),
      );
    } else if (said === "Account is inactive" || said.startsWith("This account is switched off")) {
      lines.push(error(`The fictional admin is switched off (inactive) in the staging app, so the sign-in check cannot tell whether the peppers match. Switch the person back on in Staff, or see ${FICTIONAL_SECTION}, item 7.`));
    } else {
      lines.push(
        error(
          `${PEPPER_MISMATCH}. Put the Worker's PIN_PEPPER value in the GitHub secret OPS_STAGING_PIN_PEPPER (${FICTIONAL_SECTION}, item 1); the PINs already stored were hashed with the GitHub value, so see item 7 to start again. Each refused run counts towards the app's lockout (5 within a day in the staging seed).`,
        ),
      );
    }
    return { ok: false, lines };
  }
  const message = typeof body.error?.message === "string" ? body.error.message : "";
  if (message === "SERVER_ERROR") {
    lines.push(
      error(
        `The sign-in answered SERVER_ERROR, so the PIN could not be checked. Most often the Worker has no PIN_PEPPER (${STEP_PEPPER}); otherwise the sign-in ran out of processing time on the free plan (${GUIDE}, "Limits of the free plans that this app may meet"). The Worker's log says which.`,
      ),
    );
    return { ok: false, lines };
  }
  lines.push(error(`The sign-in check got an answer it does not understand from ${deps.address}/rpc/rpcLogin (HTTP ${res.status}). It tries once only; re-run the workflow.`));
  return { ok: false, lines };
}

// ---- the timings line (card R8) ----------------------------------------------------------------------------

/** What the Worker's Server-Timing header says, as numbers: null when it is missing or not in the shape the router sends. */
export function parseServerTiming(value: string | null | undefined): { total: number; conn: number; db: number; q: number } | null {
  if (typeof value !== "string") return null;
  const m = /^total;dur=(\d+(?:\.\d+)?), conn;dur=(\d+(?:\.\d+)?), db;dur=(\d+(?:\.\d+)?), q;desc="(\d+)"$/.exec(value.trim());
  if (m === null) return null;
  return { total: Number(m[1]), conn: Number(m[2]), db: Number(m[3]), q: Number(m[4]) };
}

const whole = (n: number): string => String(Math.round(n));

/** One call's cost: the runner's own stopwatch (the internet included) and what the Worker says it spent. */
function costText(label: string, wall: number | null, header: string | null | undefined): string {
  const t = parseServerTiming(header);
  const inside = t === null ? "no Server-Timing" : `Worker ${whole(t.total)} ms: connect ${whole(t.conn)}, database ${whole(t.db)} in ${t.q} ${t.q === 1 ? "query" : "queries"}`;
  return `${label} ${wall === null ? "no answer" : `${whole(wall)} ms`} (${inside})`;
}

/**
 * Where Cloudflare ran the Worker for a call, from the `cf-placement` header it adds when placement is on
 * (`remote-SEA`: moved to that location; `local-EWR`: not moved, the location nearest the caller). Only that
 * documented shape is printed; a header in any other shape is not copied into a log.
 */
export function placementText(value: string | null | undefined): string {
  if (value === null || value === undefined) return "where the Worker ran: not stated (no cf-placement header: no placement, where the call arrived)";
  const m = /^(remote|local)-[A-Z]{3}$/.exec(value.trim());
  if (m === null) return "where the Worker ran: not stated (a cf-placement header in a shape not known here)";
  return `where the Worker ran: ${value.trim()} (${m[1] === "remote" ? "moved by placement" : "NOT moved: the nearest location to the caller"})`;
}

export interface TimingsDeps extends SignInDeps {
  /** A stopwatch in milliseconds; the real one is performance.now. */
  clock: () => number;
}

/**
 * One line, for the workflow's log, of what a call costs from here: the sign-in and two reads made with its
 * session (the My Shift read, the heaviest of the phone's first calls, and a light one, the staff list), each with
 * the Worker's own Server-Timing figures. Numbers and the fixed names of the three calls only: never the token, the
 * PIN or a person's name. A slow call is printed, never a failure: this step cannot fail a run (it always passes,
 * and says so when the sign-in is refused: the sign-in check, which runs before it, is what fails on that).
 */
export async function timingsLine(deps: TimingsDeps): Promise<Outcome> {
  const send = async (name: string, args: unknown[]): Promise<{ wall: number | null; answer: RpcAnswer | null }> => {
    const from = deps.clock();
    try {
      const answer = await deps.post(`${deps.address}/rpc/${name}`, JSON.stringify({ args }));
      return { wall: deps.clock() - from, answer };
    } catch {
      return { wall: null, answer: null };
    }
  };
  const login = await send("rpcLogin", [deps.name, deps.pin]);
  const body = login.answer === null ? {} : await readRpc(login.answer);
  const token = body.result && body.result.success === true && typeof body.result.token === "string" ? body.result.token : "";
  if (token === "") {
    return { ok: true, lines: ["timings: not measured (the sign-in did not give a session; the sign-in check says why)"] };
  }
  const parts = [costText("sign-in", login.wall, login.answer?.header?.("server-timing"))];
  let ranAt: string | null | undefined = login.answer?.header?.("cf-placement");
  for (const [label, name] of [["My Shift read", "rpcGetMyShiftState"], ["staff list read", "rpcGetStaffDirectory"]] as const) {
    const r = await send(name, [token]);
    parts.push(costText(label, r.wall, r.answer?.header?.("server-timing")));
    ranAt = r.answer?.header?.("cf-placement") ?? ranAt;
  }
  parts.push(placementText(ranAt));
  await send("rpcLogout", [token]); // leave no session behind; its own cost is not part of the line
  return { ok: true, lines: [`timings (the runner's stopwatch, then the Worker's own figures): ${parts.join("; ")}`] };
}

/** The fictional admin's name, from the fixture itself (scripts/docs/fixtures.js): the first person whose role is admin. */
export function fictionalAdminName(): string {
  const req = createRequire(import.meta.url);
  const { STAFF } = req("../../scripts/docs/fixtures.js") as { STAFF: Array<{ name: string; role: string }> };
  const admin = STAFF.find((s) => s.role === "admin");
  if (admin === undefined) throw new Error("the fixture has no admin");
  return admin.name;
}

/**
 * Card K2: does the deployed Worker's /health say its database is staging? Null when it does; else why not, in
 * words. One GET, no sign-in, nothing of the database touched by this tool. An unmarked database, a mismatch and no
 * answer are all "not staging": the sign-in check signs in only where the database says staging.
 */
export async function databaseIsNotStaging(address: string, get: HealthDeps["fetch"]): Promise<string | null> {
  try {
    const res = await get(`${address}/health`);
    const body = JSON.parse(await res.text()) as { environment?: unknown; db?: unknown };
    if (res.status === 200 && body.environment === "staging") return null;
    if (typeof body.environment === "string") return `the staging Worker's database says it is ${body.environment}`;
    if (body.db === "wrong_environment") return "the staging Worker's database says it is another environment (its /health says so)";
    return "the staging Worker's /health does not say its database is staging";
  } catch {
    return "the staging Worker's /health did not answer";
  }
}

// ---- main ---------------------------------------------------------------------------------------------------

export interface MainDeps {
  env: Env;
  print: (line: string) => void;
  run?: Runner;
  fetch?: HealthDeps["fetch"];
  sleep?: HealthDeps["sleep"];
  post?: SignInDeps["post"];
  clock?: () => number;
}

const OPS_DIR = fileURLToPath(new URL("../", import.meta.url));

/** `npx wrangler …` from ops/ (the repo's own pinned wrangler), with this process's environment. */
const realRunner: Runner = (args) => {
  const r = spawnSync("npx", ["--no-install", "wrangler", ...args], { cwd: OPS_DIR, env: process.env, encoding: "utf8" });
  return { status: r.status ?? 1, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

const realPost: SignInDeps["post"] = async (url, body) => {
  const res = await fetch(url, { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(30_000) });
  return { status: res.status, text: () => res.text(), header: (name) => res.headers.get(name) };
};

const realFetch: HealthDeps["fetch"] = async (url) => {
  const res = await fetch(url, { redirect: "manual", headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(10_000) });
  return { status: res.status, text: () => res.text() };
};

export async function main(argv: readonly string[], deps: MainDeps): Promise<number> {
  const cmd = argv[0];
  const report = (o: Outcome): number => {
    for (const l of o.lines) deps.print(l);
    return o.ok ? 0 : 1;
  };
  if (cmd === "preflight") return report(preflight(deps.env));
  if (cmd === "buckets") return report(ensureBuckets(deps.run ?? realRunner, deps.env));
  if (cmd === "health") {
    const file = deps.env["WRANGLER_OUTPUT_FILE_PATH"];
    let text = "";
    try {
      text = present(file) ? readFileSync(file, "utf8") : "";
    } catch {
      text = "";
    }
    const address = deployedAddress(text);
    if (address === null) {
      deps.print(error(`Wrangler's output did not name an address for the staging Worker. The account may have no workers.dev subdomain yet, or workers.dev is switched off for the Worker (${STEP_FIRST_RUN}).`));
      return 1;
    }
    const outcome = await healthGate({ address, fetch: deps.fetch ?? realFetch, sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), expect: "staging", ownerSecret: "OPS_DB_OWNER_URL" });
    const summary = deps.env["GITHUB_STEP_SUMMARY"];
    if (present(summary)) {
      appendFileSync(summary, `### Staging\n\nAddress: ${address}\n\n/health: ${outcome.ok ? "200, healthy" : "NOT healthy (see the step's log)"}\n`);
    }
    return report(outcome);
  }
  if (cmd === "signin") {
    const resultPath = deps.env["OPS_SEED_RESULT_PATH"];
    let seeded = "";
    try {
      seeded = present(resultPath) ? readFileSync(resultPath, "utf8").trim() : "";
    } catch {
      seeded = "";
    }
    if (seeded === "not-asked") {
      deps.print("sign-in check: skipped (the fictional store was not asked for: OPS_STAGING_SEED is empty).");
      return 0;
    }
    if (seeded !== "seeded" && seeded !== "already") {
      deps.print(error("The sign-in check found no result from the seed step, so it does not know whether to sign in. Re-run the workflow."));
      return 1;
    }
    const pin = deps.env["OPS_STAGING_SEED_PIN"];
    if (!present(pin)) {
      deps.print(error(`the GitHub secret OPS_STAGING_SEED_PIN is missing or empty (${FICTIONAL_SECTION}, item 2).`));
      return 1;
    }
    const file = deps.env["WRANGLER_OUTPUT_FILE_PATH"];
    let text = "";
    try {
      text = present(file) ? readFileSync(file, "utf8") : "";
    } catch {
      text = "";
    }
    // Only ever the address this run's staging deploy printed, and only if it is the staging Worker's own.
    const address = deployedAddress(text);
    if (address === null || !STAGING_HOST.test(new URL(address).hostname)) {
      deps.print(error("The sign-in check signs in only to the staging Worker's own address (storeops-ops-staging.<subdomain>.workers.dev), as this run's deploy printed it, and found none."));
      return 1;
    }
    // Card K2: before anything is sent, the deployed Worker's /health must say its database is staging.
    const notStaging = await databaseIsNotStaging(address, deps.fetch ?? realFetch);
    if (notStaging !== null) {
      deps.print(error(`The sign-in check did not sign in: ${notStaging}. The GitHub secret OPS_DB_OWNER_URL and the staging Hyperdrive config must point at the staging database.`));
      return 1;
    }
    const outcome = await signInCheck({ address, name: fictionalAdminName(), pin, post: deps.post ?? realPost });
    const summary = deps.env["GITHUB_STEP_SUMMARY"];
    if (present(summary)) appendFileSync(summary, `\nSign-in check: ${outcome.ok ? "the fictional admin signed in (the peppers match)" : "FAILED (see the step's log)"}\n`);
    return report(outcome);
  }
  if (cmd === "timings") {
    // Same conditions as the sign-in check: the seed loaded (or found) the fictional store, and only the staging
    // Worker's own address is ever called. Always exits 0: a slow or missing figure is printed, never a failure.
    const resultPath = deps.env["OPS_SEED_RESULT_PATH"];
    let seeded = "";
    try {
      seeded = present(resultPath) ? readFileSync(resultPath, "utf8").trim() : "";
    } catch {
      seeded = "";
    }
    const pin = deps.env["OPS_STAGING_SEED_PIN"];
    const file = deps.env["WRANGLER_OUTPUT_FILE_PATH"];
    let text = "";
    try {
      text = present(file) ? readFileSync(file, "utf8") : "";
    } catch {
      text = "";
    }
    const address = deployedAddress(text);
    if ((seeded !== "seeded" && seeded !== "already") || !present(pin) || address === null || !STAGING_HOST.test(new URL(address).hostname)) {
      deps.print("timings: not measured (it needs the fictional store, its PIN and the staging address of this run)");
      return 0;
    }
    const notStaging = await databaseIsNotStaging(address, deps.fetch ?? realFetch);
    if (notStaging !== null) {
      deps.print(`timings: not measured (${notStaging})`);
      return 0;
    }
    return report(await timingsLine({ address, name: fictionalAdminName(), pin, post: deps.post ?? realPost, clock: deps.clock ?? (() => performance.now()) }));
  }
  deps.print("usage: staging.ts preflight | buckets | health | signin | timings");
  return 2;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, print: (l) => console.log(l) });
}
