// The production deploy (card K2), checked from its files without running anything, as staging-config does for
// staging: .github/workflows/ops-production-deploy.yml parsed as YAML, ops/wrangler.toml through wrangler's OWN
// reader, and the tested tool ops/tools/production.ts with fakes for the environment, wrangler and the network.
// What is pinned: main only (trigger, job condition, preflight); no seed, no seed secret, no sign-in; secret
// names disjoint from staging's; the placeholder Hyperdrive id refused; the pause variables; one run at a time,
// never cancelled; the order; the Worker's own word "production" set by the one deploy, and nowhere else.
import { readFileSync } from "node:fs";
import { unstable_readConfig } from "wrangler";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { checkSecrets, hyperdriveIds, hyperdriveProblem, main, PLACEHOLDER_HYPERDRIVE_ID, preflight, PRODUCTION_SETTINGS, publicTimings } from "../tools/production";
import { healthGate, type Runner } from "../tools/staging";
import { SCHEDULE } from "../src/schedule";

const OPS = new URL("../", import.meta.url);
const PROD_PATH = new URL("../../.github/workflows/ops-production-deploy.yml", import.meta.url);
const STAGING_PATH = new URL("../../.github/workflows/ops-staging-deploy.yml", import.meta.url);
const STAGING_HYPERDRIVE_ID = "9060c89d95c34fbd99782321b434107c";
const REAL_ID = "0123456789abcdef0123456789abcdef";
/** The production Hyperdrive config, "operations-production" (the owner, Dec 10): committed at the top level of ops/wrangler.toml. */
const PRODUCTION_HYPERDRIVE_ID = "05e5d9ec5a614a7194b5d7fd1ccb4793";

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  "working-directory"?: string;
}
interface Job {
  if?: string;
  environment?: string | { name: string };
  services?: Record<string, { image: string }>;
  env?: Record<string, string>;
  steps: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: unknown;
  concurrency: { group: string; "cancel-in-progress": boolean };
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}
const text = (u: URL): string => readFileSync(u, "utf8");
const prod = (): Workflow => parse(text(PROD_PATH)) as Workflow;
const staging = (): Workflow => parse(text(STAGING_PATH)) as Workflow;
const job = (w: Workflow, name: string): Job => w.jobs[name] as Job;
const steps = (): Step[] => job(prod(), "production").steps;
const at = (prefix: string): number => {
  const i = steps().findIndex((s) => (s.name ?? "").toLowerCase().startsWith(prefix));
  if (i < 0) throw new Error(`no step "${prefix}"`);
  return i;
};
const step = (prefix: string): Step => steps()[at(prefix)] as Step;
const secretNames = (w: Workflow): Set<string> => new Set([...JSON.stringify(w).matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1] as string));
const varNames = (w: Workflow): Set<string> => new Set([...JSON.stringify(w).matchAll(/vars\.([A-Z0-9_]+)/g)].map((m) => m[1] as string));

describe("the production workflow: when it runs", () => {
  it("on a push to main (the paths that change the Worker) and by hand; never a pull request", () => {
    const w = prod();
    expect(Object.keys(w.on).sort()).toEqual(["push", "workflow_dispatch"]);
    expect(w.on["push"]).toEqual({ branches: ["main"], paths: ["ops/**", "src/*.html", ".github/workflows/ops-production-deploy.yml"] });
    expect(text(PROD_PATH)).not.toMatch(/pull_request/);
  });

  it("refuses any other branch: the job runs only for refs/heads/main (a run by hand from another branch does nothing), and the preflight refuses too", () => {
    expect(job(prod(), "production").if).toBe("${{ github.ref == 'refs/heads/main' && vars.OPS_PROD_DEPLOY != 'off' }}");
    const r = preflight({ GITHUB_REF: "refs/heads/claude/branch-divergence-merge-analysis-p4lsfm", ...goodEnv() }, tomlWith(REAL_ID));
    expect(r.ok).toBe(false);
    expect(r.lines.join("\n")).toContain("production is deployed from main only");
  });

  it("in the GitHub environment `production` (the owner's own approval can be required there), with read-only rights", () => {
    expect(job(prod(), "production").environment).toBe("production");
    expect(prod().permissions).toEqual({ contents: "read" });
  });

  it("one run at a time, never cancelled half way (a migration or a deploy is never cut in two)", () => {
    expect(prod().concurrency).toEqual({ group: "ops-production-deploy", "cancel-in-progress": false });
    expect(prod().concurrency.group).not.toBe(staging().concurrency.group);
  });
});

describe("the pause variables", () => {
  for (const [label, w, variable, main] of [
    ["production", prod, "OPS_PROD_DEPLOY", "production"],
    ["staging", staging, "OPS_STAGING_DEPLOY", "staging"],
  ] as const) {
    it(`${label}: off pauses it without editing a file, in one green line in the summary; the work job needs it not off`, () => {
      const wf = w();
      expect(Object.keys(wf.jobs).sort()).toEqual(["paused", main].sort());
      expect(job(wf, "paused").if).toBe(`\${{ vars.${variable} == 'off' }}`);
      expect(job(wf, main).if).toContain(`vars.${variable} != 'off'`);
      const p = job(wf, "paused").steps;
      expect(p).toHaveLength(1);
      expect(p[0]?.run?.trim()).toMatch(new RegExp(`^echo ".* deploys are paused: the repository variable ${variable} is off\\. Nothing was checked, migrated or deployed\\." \\| tee -a "\\$GITHUB_STEP_SUMMARY"$`));
      expect(JSON.stringify(job(wf, "paused"))).not.toMatch(/secrets\.|checkout|continue-on-error|exit 1/);
    });
  }
});

describe("the production workflow: what it does, in order", () => {
  it("preflight, install, typecheck, tests (Postgres 17), the Worker's secrets, the environment check, migrate, deploy, health gate, timings", () => {
    const order = ["preflight (main", "install", "typecheck", "test", "preflight, the worker's secrets", "environment check", "migrate", "deploy", "health gate", "timings"].map(at);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(steps()).toHaveLength(12);
    expect(steps()[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(steps()[1]?.uses).toMatch(/^actions\/setup-node@/);
    expect(at("preflight (main")).toBe(2);
    expect(Object.values(job(prod(), "production").services ?? {}).map((s) => s.image)).toEqual(["postgres:17-alpine"]);
  });

  it("each deciding step is the tested tool, not inline logic", () => {
    expect(step("preflight (main").run).toBe("node --experimental-strip-types ops/tools/production.ts preflight");
    expect(step("preflight, the worker's secrets").run).toBe("node --experimental-strip-types ops/tools/production.ts secrets");
    expect(step("environment check").run).toBe("node --import ./ops/tools/ts-resolve.mjs --experimental-strip-types ops/tools/environment.ts check production");
    expect(step("migrate").run).toBe("node --import ./ops/tools/ts-resolve.mjs --experimental-strip-types ops/tools/environment.ts migrate production");
    expect(step("health gate").run).toBe("node --experimental-strip-types ops/tools/production.ts health");
    expect(step("timings").run).toBe("node --experimental-strip-types ops/tools/production.ts timings");
  });

  it("the one deploy: the top level (--env=\"\"), with the Worker's word set to production; the only place anything says production", () => {
    const runs = steps().flatMap((s) => (s.run ? [s.run] : []));
    expect(runs.filter((r) => /wrangler\s+deploy/.test(r))).toEqual(['npx wrangler deploy --env="" --var OPS_ENVIRONMENT:production']);
    expect(step("deploy")["working-directory"]).toBe("ops");
    for (const r of runs) expect(r).not.toMatch(/wrangler\s+(secret\s+(put|delete|bulk)|versions|rollback|delete|hyperdrive)|--dry-run|--env staging/);
    // Staging never says production; wrangler.toml never does.
    expect(text(STAGING_PATH)).not.toMatch(/OPS_ENVIRONMENT:production|OPS_PROD_/);
    expect(text(new URL("wrangler.toml", OPS))).not.toMatch(/OPS_ENVIRONMENT = "production"/);
  });

  it("never the fictional store: no seed step, no seed or pepper secret, no sign-in, no seed tool, no staging tool command", () => {
    const all = text(PROD_PATH);
    for (const word of ["seed-staging", "OPS_SEED_TARGET", "OPS_STAGING_SEED", "OPS_STAGING_PIN_PEPPER", "SEED_PIN", "staging.ts", "signin", "rpcLogin"]) expect(all, word).not.toContain(word);
    expect(steps().some((s) => /seed|sign-in/i.test(s.name ?? ""))).toBe(false);
  });

  it("its secrets and variables are its own: every name starts OPS_PROD_, and none is one of staging's", () => {
    const p = secretNames(prod());
    const s = secretNames(staging());
    expect([...p].sort()).toEqual(["OPS_PROD_CLOUDFLARE_ACCOUNT_ID", "OPS_PROD_CLOUDFLARE_API_TOKEN", "OPS_PROD_DB_CA_CERT", "OPS_PROD_DB_OWNER_URL"]);
    for (const n of p) expect(s.has(n), n).toBe(false);
    for (const n of varNames(prod())) expect(n).toMatch(/^OPS_PROD_/);
    expect([...varNames(prod())].sort()).toEqual(["OPS_PROD_DB_CA_CERT", "OPS_PROD_DEPLOY"]);
    // The preflight names exactly these settings.
    expect(PRODUCTION_SETTINGS.map(([n]) => n).sort()).toEqual([...p].sort());
  });

  it("a secret reaches a step only through that step's env; none on a command line; no tracing; nothing uploaded", () => {
    const w = prod();
    expect(JSON.stringify(w.env ?? {})).not.toMatch(/secrets\./);
    for (const j of Object.values(w.jobs)) expect(JSON.stringify(j.env ?? {})).not.toMatch(/secrets\./);
    for (const s of steps()) {
      expect(s.run ?? "", s.name).not.toMatch(/secrets\.|vars\.|OPS_PROD_|CLOUDFLARE_API_TOKEN|set\s+-[a-z]*x|xtrace/);
      expect(s.uses ?? "").not.toMatch(/upload-artifact|cache@/);
    }
    for (const stage of ["install", "typecheck", "test"]) expect(JSON.stringify(step(stage).env ?? {})).not.toMatch(/secrets\.|vars\./);
    expect(Object.keys(step("deploy").env ?? {}).sort()).toEqual(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "WRANGLER_OUTPUT_FILE_PATH"]);
    expect(Object.keys(step("migrate").env ?? {}).sort()).toEqual(["OPS_DB_CA_CERT", "OPS_DB_OWNER_URL"]);
    expect(step("migrate").env?.["OPS_DB_OWNER_URL"]).toBe("${{ secrets.OPS_PROD_DB_OWNER_URL }}");
  });
});

// ---- the preflight and the Hyperdrive id ---------------------------------------------------------------------

const goodEnv = (): Record<string, string> => ({
  OPS_PROD_CLOUDFLARE_API_TOKEN: "tok-MARKER-aaaaaaaaaaaaaaaaaaaa",
  OPS_PROD_CLOUDFLARE_ACCOUNT_ID: "acct-MARKER-bbbbbbbbbb",
  OPS_PROD_DB_OWNER_URL: "postgresql://ops_owner.abcdefghijklmnopqrst:pw-MARKER-ccc@aws-0-us-west-2.pooler.example.test:5432/postgres",
  OPS_PROD_DB_CA_CERT: "-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----\n",
});
const tomlWith = (id: string): string => {
  const toml = text(new URL("wrangler.toml", OPS));
  const out = toml.replace(`id = "${PRODUCTION_HYPERDRIVE_ID}"`, `id = "${id}"`);
  if (id !== PRODUCTION_HYPERDRIVE_ID && out === toml) throw new Error("the committed production Hyperdrive id is not in ops/wrangler.toml");
  return out;
};
const MAIN = { GITHUB_REF: "refs/heads/main" };

describe("the preflight", () => {
  it("reads the two Hyperdrive ids as wrangler itself does", () => {
    const toml = text(new URL("wrangler.toml", OPS));
    const top = unstable_readConfig({ config: new URL("wrangler.toml", OPS).pathname });
    const stg = unstable_readConfig({ config: new URL("wrangler.toml", OPS).pathname, env: "staging" });
    expect(hyperdriveIds(toml)).toEqual({ top: top.hyperdrive[0]?.id, staging: stg.hyperdrive[0]?.id });
    expect(hyperdriveIds(toml)).toEqual({ top: PRODUCTION_HYPERDRIVE_ID, staging: STAGING_HYPERDRIVE_ID });
  });

  it("refuses while the production Hyperdrive id is the placeholder, in words, and refuses the staging id and a malformed one", () => {
    const placeholder = preflight({ ...MAIN, ...goodEnv() }, tomlWith(PLACEHOLDER_HYPERDRIVE_ID));
    expect(placeholder.ok).toBe(false);
    // The file as committed (Dec 10): the production config's own id, which the preflight accepts.
    expect(hyperdriveProblem(text(new URL("wrangler.toml", OPS)))).toBeNull();
    expect(PRODUCTION_HYPERDRIVE_ID).not.toBe(STAGING_HYPERDRIVE_ID);
    expect(placeholder.lines.join("\n")).toContain(`the production Hyperdrive id in ops/wrangler.toml is still the placeholder ${PLACEHOLDER_HYPERDRIVE_ID}`);
    expect(hyperdriveProblem(tomlWith(STAGING_HYPERDRIVE_ID))).toContain("is the staging one");
    expect(hyperdriveProblem(tomlWith("not-an-id"))).toContain("is not a Hyperdrive id");
    expect(hyperdriveProblem(tomlWith(REAL_ID))).toBeNull();
    expect(preflight({ ...MAIN, ...goodEnv() }, tomlWith(REAL_ID)).ok).toBe(true);
  });

  it("names each missing setting in a sentence and says where it is set; never a value", () => {
    const r = preflight({ ...MAIN }, tomlWith(REAL_ID));
    expect(r.ok).toBe(false);
    const errs = r.lines.filter((l) => l.startsWith("::error::"));
    expect(errs).toHaveLength(4);
    for (const [name] of PRODUCTION_SETTINGS) expect(errs.some((e) => e.includes(`${name} is missing or empty. Add it in GitHub: the repository's Settings, Environments, production`)), name).toBe(true);
    const bad = preflight({ ...MAIN, ...goodEnv(), OPS_PROD_DB_OWNER_URL: goodEnv()["OPS_PROD_DB_OWNER_URL"]!.replace("ops_owner.", "postgres.") }, tomlWith(REAL_ID));
    expect(bad.ok).toBe(false);
    expect(bad.lines.join("\n")).toContain("OPS_PROD_DB_OWNER_URL still signs in as postgres");
    for (const v of Object.values(goodEnv())) for (const l of [...r.lines, ...bad.lines]) expect(l).not.toContain(v.trim());
  });
});

describe("the Worker's secrets, by name", () => {
  const run = (status: number, output: string): Runner => (args) => {
    expect(args).toEqual(["secret", "list", "--env=", "--format", "json"]);
    return { status, output };
  };
  it("PIN_PEPPER listed: passes; missing: refused in words; no Worker yet: refused; a token that may not list: said plainly, not pretended", () => {
    expect(checkSecrets(run(0, '[\n  {"name": "PIN_PEPPER", "type": "secret_text"}\n]'), {}).ok).toBe(true);
    const missing = checkSecrets(run(0, '[{"name": "TILL_API_KEY", "type": "secret_text"}]'), {});
    expect(missing.ok).toBe(false);
    expect(missing.lines[0]).toContain("has no secret PIN_PEPPER");
    const none = checkSecrets(run(1, 'X [ERROR] Worker "storeops-ops" not found. code: 10007'), {});
    expect(none.ok).toBe(false);
    expect(none.lines[0]).toContain("does not exist yet");
    const auth = checkSecrets(run(1, "Authentication error [code: 10000]"), {});
    expect(auth.ok).toBe(true);
    expect(auth.lines[0]).toMatch(/^::warning::Not checked: .*PIN_PEPPER .* was NOT checked/);
  });
});

describe("the health gate and the timings line", () => {
  const answer = (status: number, body: unknown) => async () => ({ status, text: async () => JSON.stringify(body) });
  it("production: healthy AND environment production; a database that says staging is refused at once, in words", async () => {
    const ok = await healthGate({ address: "https://storeops-ops.x.workers.dev", fetch: answer(200, { ok: true, db: "ok", environment: "production" }), sleep: async () => undefined, expect: "production", who: "production" });
    expect(ok.ok).toBe(true);
    let calls = 0;
    const wrong = await healthGate({
      address: "https://storeops-ops.x.workers.dev",
      fetch: async () => (calls++, { status: 503, text: async () => JSON.stringify({ ok: false, db: "wrong_environment", reason: "the Worker is production but its database says it is staging: …" }) }),
      sleep: async () => undefined,
      expect: "production",
      who: "production",
    });
    expect(wrong.ok).toBe(false);
    expect(calls).toBe(1);
    expect(wrong.lines[0]).toContain("The production Worker refuses to call itself healthy: the Worker is production but its database says it is staging");
    const silent = await healthGate({ address: "https://storeops-ops.x.workers.dev", fetch: answer(200, { ok: true, db: "ok" }), sleep: async () => undefined, expect: "production", who: "production" });
    expect(silent.ok).toBe(false);
    expect(silent.lines[0]).toContain("does not say which environment it is, not production");
  });

  it("the timings line needs no sign-in, never fails, and holds numbers only", async () => {
    let t = 0;
    const r = await publicTimings({ address: "https://storeops-ops.x.workers.dev", get: async () => ({ status: 200, header: (n) => (n === "server-timing" ? "total;dur=12.3" : n === "cf-placement" ? "remote-SEA" : null) }), clock: () => (t += 10) });
    expect(r.ok).toBe(true);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toContain("/health 1: 10 ms (Worker 12 ms)");
    expect(r.lines[0]).toContain("remote-SEA");
    const out: string[] = [];
    expect(await main(["timings"], { env: {}, print: (l) => out.push(l) })).toBe(0);
  });
});

// ---- wrangler.toml: the Worker's own word, read through wrangler ----------------------------------------------

describe("wrangler.toml: OPS_ENVIRONMENT", () => {
  it("the top level (wrangler dev, and the production Worker before its --var) says local; staging says staging (vars are not inherited)", () => {
    const cfg = (env?: string) => unstable_readConfig({ config: new URL("wrangler.toml", OPS).pathname, ...(env ? { env } : {}) });
    expect(cfg().vars).toEqual({ OPS_ENVIRONMENT: "local" });
    expect(cfg("staging").vars).toEqual({ OPS_ENVIRONMENT: "staging" });
  });
});

// ---- wrangler.toml: the production Worker's schedule (card K3) ------------------------------------------------

describe("wrangler.toml: the production Worker's cron triggers", () => {
  it("ONE expression (the account's Free plan allows 5 cron triggers in all, and staging holds one): the four UTC hours, every day, the code's", () => {
    const top = unstable_readConfig({ config: new URL("wrangler.toml", OPS).pathname });
    expect(top.triggers.crons).toEqual([SCHEDULE]);
    expect(SCHEDULE).toBe("0 7,8,13,14 * * *");
  });
});
