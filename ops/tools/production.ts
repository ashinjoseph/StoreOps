/// <reference types="node" />
/**
 * The production workflow's own steps (card K2; .github/workflows/ops-production-deploy.yml), here so they have
 * tests (ops/test/production-config.test.ts) instead of being shell inside YAML. The staging tool's tested parts
 * (the deployed address, the health gate, the placement words) are reused, never copied.
 *
 *   node --experimental-strip-types ops/tools/production.ts preflight   main only; every OPS_PROD_ setting present;
 *                                                                        the Hyperdrive id in wrangler.toml is real
 *   node --experimental-strip-types ops/tools/production.ts secrets     the Worker storeops-ops has PIN_PEPPER (names
 *                                                                        only, through `wrangler secret list`)
 *   node --experimental-strip-types ops/tools/production.ts health      the deployed /health answers 200, healthy,
 *                                                                        environment production
 *   node --experimental-strip-types ops/tools/production.ts timings     one line: three /health calls, no sign-in;
 *                                                                        never fails a run
 *
 * There is no seed, no seed PIN and no sign-in here, ever. NEVER prints a secret's value (names, verdicts, and
 * wrangler's own words with the token and account blanked out). Imports nothing outside Node and the staging tool,
 * so the preflight runs before `npm ci`.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deployedAddress, healthGate, ownerUrlProblem, placementText, type HealthDeps, type Outcome, type Runner } from "./staging.ts";

export const GUIDE = "docs/guides/hosted-deploy.md";
const PROD = `${GUIDE}, "Production"`;
const STEP = (n: number): string => `${PROD}, step ${n}`;

/** The one branch production is deployed from. */
export const PRODUCTION_BRANCH = "refs/heads/main";
/** The placeholder the top level of wrangler.toml carries until the owner commits the production Hyperdrive id. */
export const PLACEHOLDER_HYPERDRIVE_ID = "REPLACE_IN_P2-10";
export const PRODUCTION_WORKER = "storeops-ops";
export const PRODUCTION_HOST = /^storeops-ops\.[a-z0-9-]+\.workers\.dev$/;

/** Every setting this workflow reads, as GitHub names it, what it is, and where the owner sets it. */
export const PRODUCTION_SETTINGS: ReadonlyArray<readonly [name: string, kind: string, step: number]> = [
  ["OPS_PROD_CLOUDFLARE_API_TOKEN", "secret", 4],
  ["OPS_PROD_CLOUDFLARE_ACCOUNT_ID", "secret", 4],
  ["OPS_PROD_DB_OWNER_URL", "secret", 4],
  ["OPS_PROD_DB_CA_CERT", "variable (or secret)", 4],
];

type Env = Readonly<Record<string, string | undefined>>;
const present = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== "";
const error = (t: string): string => `::error::${t}`;
const warning = (t: string): string => `::warning::${t}`;
const PEM_CERT = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/;

// ---- the Hyperdrive id ---------------------------------------------------------------------------------------

/**
 * The ids of the [[hyperdrive]] blocks of wrangler.toml: the top level's (production) and the staging one.
 * Read from the text (the preflight runs before wrangler is installed); a test checks it against wrangler's own
 * reader. A [[hyperdrive]] block's id is the first `id = "..."` after its header.
 */
export function hyperdriveIds(toml: string): { top: string | null; staging: string | null } {
  const find = (header: RegExp): string | null => {
    const m = header.exec(toml);
    if (m === null) return null;
    const after = toml.slice(m.index + m[0].length);
    const id = /^\s*(?:binding\s*=\s*"[^"]*"\s*\n\s*)?id\s*=\s*"([^"]*)"/m.exec(after);
    return id?.[1] ?? null;
  };
  return { top: find(/^\[\[hyperdrive\]\]\s*$/m), staging: find(/^\[\[env\.staging\.hyperdrive\]\]\s*$/m) };
}

/** What is wrong with the production Hyperdrive id, in words; null when it may be deployed. */
export function hyperdriveProblem(toml: string): string | null {
  const { top, staging } = hyperdriveIds(toml);
  if (top === null) return `ops/wrangler.toml has no top-level [[hyperdrive]] id: the production Worker would have no database (${STEP(1)}).`;
  if (top === PLACEHOLDER_HYPERDRIVE_ID) {
    return `the production Hyperdrive id in ops/wrangler.toml is still the placeholder ${PLACEHOLDER_HYPERDRIVE_ID}: make the production Hyperdrive config, then commit its id there (${STEP(1)}). Nothing was deployed.`;
  }
  if (!/^[0-9a-f]{32}$/.test(top)) return `the production Hyperdrive id in ops/wrangler.toml is not a Hyperdrive id (32 hexadecimal characters): copy it again from the Cloudflare dashboard (${STEP(1)}).`;
  if (staging !== null && top === staging) {
    return `the production Hyperdrive id in ops/wrangler.toml is the staging one: production needs its own Hyperdrive config, signing in as ops_app to the production database (${STEP(1)}).`;
  }
  return null;
}

// ---- preflight --------------------------------------------------------------------------------------------------

export function preflight(env: Env, toml: string): Outcome {
  const lines: string[] = [];
  let ok = true;
  const ref = env["GITHUB_REF"];
  if (ref !== PRODUCTION_BRANCH) {
    lines.push(error(`production is deployed from main only; this run is for ${present(ref) ? ref : "no branch"}. Nothing was deployed.`));
    return { ok: false, lines };
  }
  for (const [name, kind, step] of PRODUCTION_SETTINGS) {
    if (!present(env[name])) {
      ok = false;
      lines.push(error(`the GitHub ${kind} ${name} is missing or empty. Add it in GitHub: the repository's Settings, Environments, production, ${kind.startsWith("variable") ? "Environment variables" : "Environment secrets"} (${STEP(step)}).`));
    }
  }
  const owner = env["OPS_PROD_DB_OWNER_URL"];
  if (present(owner)) {
    const p = ownerUrlProblem(owner);
    if (p !== null) {
      ok = false;
      lines.push(error(`${p.split("OPS_DB_OWNER_URL").join("OPS_PROD_DB_OWNER_URL")} (${STEP(4)}).`));
    }
  }
  const ca = env["OPS_PROD_DB_CA_CERT"];
  if (present(ca) && !PEM_CERT.test(ca)) {
    ok = false;
    lines.push(error(`OPS_PROD_DB_CA_CERT is not a certificate in PEM text: paste the whole file downloaded from Supabase (${STEP(4)}).`));
  }
  const hd = hyperdriveProblem(toml);
  if (hd !== null) {
    ok = false;
    lines.push(error(hd));
  }
  lines.push(
    `::notice::Not checked by this run: the production Hyperdrive config must sign in as ops_app and have query caching OFF (${STEP(1)}); the account must have room for one more schedule (the Free plan allows 5 for the whole account; ${STEP(3)}).`,
  );
  if (ok) lines.push("preflight: main, every production setting present (values not shown), the Hyperdrive id is real");
  return { ok, lines };
}

// ---- the Worker's secrets, by name -------------------------------------------------------------------------------

function blank(text: string, env: Env): string {
  let out = text;
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
    const v = env[name];
    if (present(v) && v.trim().length >= 4) out = out.split(v.trim()).join("***");
  }
  return out;
}

/**
 * The production Worker's secrets by NAME (`wrangler secret list --env="" --format json`: names and types, never
 * a value; the command run is `wrangler secret list --env= --format json`). PIN_PEPPER must be there: without it nobody can sign in. A Worker that does not exist yet has none, and
 * is refused in words. A token that may not list names is said plainly, and the step passes: it cannot know.
 */
export function checkSecrets(run: Runner, env: Env): Outcome {
  // "--env=" (empty, no quotes: no shell here) is the top level, which is production; the YAML's --env="" is the same.
  const { status, output } = run(["secret", "list", "--env=", "--format", "json"]);
  if (status === 0) {
    const start = output.indexOf("[");
    let names: string[] | null = null;
    try {
      const list = JSON.parse(output.slice(start)) as Array<{ name?: unknown }>;
      names = Array.isArray(list) ? list.map((s) => String(s.name)) : null;
    } catch {
      names = null;
    }
    if (names === null) return { ok: true, lines: [warning(`Not checked: wrangler's list of the Worker's secret names could not be read, so PIN_PEPPER on ${PRODUCTION_WORKER} was NOT checked (${STEP(2)}).`)] };
    if (!names.includes("PIN_PEPPER")) {
      return { ok: false, lines: [error(`the Worker ${PRODUCTION_WORKER} has no secret PIN_PEPPER: nobody could sign in. Add it in the Cloudflare dashboard (Workers & Pages, ${PRODUCTION_WORKER}, Settings, Variables and Secrets) before deploying (${STEP(2)}). Nothing was deployed.`)] };
    }
    return { ok: true, lines: [`secrets: ${PRODUCTION_WORKER} has PIN_PEPPER (names only; ${names.length} secret(s) in all)`] };
  }
  if (/\b10007\b|\b10090\b|not found/i.test(output)) {
    return { ok: false, lines: [error(`the Worker ${PRODUCTION_WORKER} does not exist yet, so it cannot have PIN_PEPPER: create it with its secret first (${STEP(2)}). Nothing was deployed.`)] };
  }
  if (/\b10000\b|Authentication error|\b403\b|not authori[sz]ed|Unauthori[sz]ed|permission/i.test(output)) {
    return { ok: true, lines: [warning(`Not checked: the token OPS_PROD_CLOUDFLARE_API_TOKEN may not list the Worker's secret names, so PIN_PEPPER on ${PRODUCTION_WORKER} was NOT checked. Check it by hand (${STEP(2)}).`)] };
  }
  return { ok: true, lines: [warning(`Not checked: listing the Worker's secret names failed, so PIN_PEPPER was NOT checked. Wrangler said: ${blank(output.trim(), env).slice(0, 300)}`)] };
}

// ---- timings, with no sign-in -------------------------------------------------------------------------------------

export interface PublicTimingsDeps {
  address: string;
  get: (url: string) => Promise<{ status: number; header(name: string): string | null } | null>;
  clock: () => number;
}

/** One line: three /health calls, the runner's stopwatch and the Worker's own total, and where it ran. Always ok. */
export async function publicTimings(deps: PublicTimingsDeps): Promise<Outcome> {
  const parts: string[] = [];
  let ranAt: string | null = null;
  for (let i = 1; i <= 3; i++) {
    const from = deps.clock();
    let res: Awaited<ReturnType<PublicTimingsDeps["get"]>> = null;
    try {
      res = await deps.get(`${deps.address}/health`);
    } catch {
      res = null;
    }
    const wall = deps.clock() - from;
    if (res === null) {
      parts.push(`/health ${i}: no answer`);
      continue;
    }
    const total = /^total;dur=(\d+(?:\.\d+)?)/.exec(res.header("server-timing") ?? "")?.[1];
    parts.push(`/health ${i}: ${Math.round(wall)} ms (Worker ${total === undefined ? "no Server-Timing" : `${Math.round(Number(total))} ms`})`);
    ranAt = res.header("cf-placement") ?? ranAt;
  }
  parts.push(placementText(ranAt));
  return { ok: true, lines: [`timings (no sign-in; the runner's stopwatch, then the Worker's own figure): ${parts.join("; ")}`] };
}

// ---- main ---------------------------------------------------------------------------------------------------------

export interface MainDeps {
  env: Env;
  print: (line: string) => void;
  toml?: string;
  run?: Runner;
  fetch?: HealthDeps["fetch"];
  sleep?: HealthDeps["sleep"];
  get?: PublicTimingsDeps["get"];
  clock?: () => number;
}

const OPS_DIR = fileURLToPath(new URL("../", import.meta.url));
const realRunner: Runner = (args) => {
  const r = spawnSync("npx", ["--no-install", "wrangler", ...args], { cwd: OPS_DIR, env: process.env, encoding: "utf8", shell: false });
  return { status: r.status ?? 1, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const realFetch: HealthDeps["fetch"] = async (url) => {
  const res = await fetch(url, { redirect: "manual", headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(10_000) });
  return { status: res.status, text: () => res.text() };
};
const realGet: PublicTimingsDeps["get"] = async (url) => {
  const res = await fetch(url, { redirect: "manual", headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(10_000) });
  await res.arrayBuffer();
  return { status: res.status, header: (n) => res.headers.get(n) };
};

function addressFrom(env: Env): string | null {
  const file = env["WRANGLER_OUTPUT_FILE_PATH"];
  let text = "";
  try {
    text = present(file) ? readFileSync(file, "utf8") : "";
  } catch {
    text = "";
  }
  const a = deployedAddress(text);
  return a !== null && PRODUCTION_HOST.test(new URL(a).hostname) ? a : null;
}

export async function main(argv: readonly string[], deps: MainDeps): Promise<number> {
  const report = (o: Outcome): number => {
    for (const l of o.lines) deps.print(l);
    return o.ok ? 0 : 1;
  };
  const cmd = argv[0];
  if (cmd === "preflight") return report(preflight(deps.env, deps.toml ?? readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8")));
  if (cmd === "secrets") return report(checkSecrets(deps.run ?? realRunner, deps.env));
  if (cmd === "health") {
    const address = addressFrom(deps.env);
    if (address === null) {
      deps.print(error(`Wrangler's output did not name the production Worker's own address (${PRODUCTION_WORKER}.<subdomain>.workers.dev) (${PROD}).`));
      return 1;
    }
    const outcome = await healthGate({ address, fetch: deps.fetch ?? realFetch, sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), expect: "production", who: "production", ownerSecret: "OPS_PROD_DB_OWNER_URL" });
    const summary = deps.env["GITHUB_STEP_SUMMARY"];
    if (present(summary)) appendFileSync(summary, `### Production\n\nAddress: ${address}\n\n/health: ${outcome.ok ? "200, healthy, environment production" : "NOT healthy (see the step's log)"}\n`);
    return report(outcome);
  }
  if (cmd === "timings") {
    const address = addressFrom(deps.env);
    if (address === null) {
      deps.print("timings: not measured (no production address from this run's deploy)");
      return 0;
    }
    return report(await publicTimings({ address, get: deps.get ?? realGet, clock: deps.clock ?? (() => performance.now()) }));
  }
  deps.print("usage: production.ts preflight | secrets | health | timings");
  return 2;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, print: (l) => console.log(l) });
}
