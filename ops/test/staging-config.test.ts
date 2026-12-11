// The hosted staging deploy (card P2-10), checked from its two files without running anything:
//   ops/wrangler.toml                         read through wrangler's OWN config reader, so the environment
//                                             inheritance tested is wrangler's, not a guess about it
//   .github/workflows/ops-staging-deploy.yml  parsed as YAML (the `yaml` package), never grepped for structure
// What is pinned: staging is a separate Worker with every binding the code needs and its own buckets; the
// top level (production) still cannot deploy by accident; the workflow runs only on a push to the working
// branch, with read-only permissions, one at a time, in the order preflight, checks, buckets, migrations,
// deploy, health, then (card P2-10b) the seed and the sign-in check; and no step prints a secret, puts one on a
// command line, or turns on tracing. The seed's two new secrets reach those two steps only.
import { readdirSync, readFileSync } from "node:fs";
import { unstable_readConfig } from "wrangler";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { SCHEDULE } from "../src/schedule";

const OPS = new URL("../", import.meta.url);
const WORKFLOW_PATH = new URL("../../.github/workflows/ops-staging-deploy.yml", import.meta.url);
const WORKING_BRANCH = "claude/branch-divergence-merge-analysis-p4lsfm";
const STAGING_HYPERDRIVE_ID = "9060c89d95c34fbd99782321b434107c";
/** The production Hyperdrive config, "operations-production", committed by the owner's word on Dec 10 (card K2, step 1). */
const PRODUCTION_HYPERDRIVE_ID = "05e5d9ec5a614a7194b5d7fd1ccb4793";
const SECRET_NAMES = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "OPS_DB_OWNER_URL", "OPS_STAGING_PIN_PEPPER", "OPS_STAGING_SEED_PIN"] as const;

type Config = ReturnType<typeof unstable_readConfig>;
const read = (env?: string): Config => unstable_readConfig({ config: new URL("wrangler.toml", OPS).pathname, ...(env ? { env } : {}) });

/** The binding names a config gives the Worker (the kinds this app uses: assets, Hyperdrive, R2). */
function bindingNames(c: Config): string[] {
  return [c.assets?.binding, ...c.hyperdrive.map((h) => h.binding), ...c.r2_buckets.map((b) => b.binding)].filter((n): n is string => typeof n === "string").sort();
}

/**
 * The bindings the Worker's code expects: the members of `interface Env` in src/index.ts whose type is not a
 * plain string (strings are variables and secrets, set elsewhere). Read from the source so a new binding added
 * to Env and forgotten in the staging environment fails here.
 */
function envBindingsInCode(): string[] {
  const src = readFileSync(new URL("src/index.ts", OPS), "utf8");
  const body = /export interface Env \{([\s\S]*?)\n\}/.exec(src)?.[1];
  if (body === undefined) throw new Error("interface Env not found in src/index.ts");
  const names: string[] = [];
  for (const m of body.matchAll(/^\s*([A-Z][A-Z0-9_]*)\?:\s*([^;]+);/gm)) {
    if ((m[2] as string).trim() !== "string") names.push(m[1] as string);
  }
  return names.sort();
}

describe("wrangler.toml: the staging environment", () => {
  const top = read();
  const staging = read("staging");

  it("is its own Worker, storeops-ops-staging", () => {
    expect(staging.name).toBe("storeops-ops-staging");
    expect(top.name).toBe("storeops-ops");
  });

  it("has every binding the Worker's Env needs (bindings are not inherited by an environment)", () => {
    const needed = envBindingsInCode();
    expect(needed).toEqual(["ASSETS", "BACKUPS", "HYPERDRIVE", "RECEIPTS"]);
    expect(bindingNames(staging)).toEqual(needed);
    expect(bindingNames(top)).toEqual(needed);
  });

  it("is bound to the staging Hyperdrive config and to its OWN two buckets, never the locked production ones", () => {
    expect(staging.hyperdrive).toEqual([{ binding: "HYPERDRIVE", id: STAGING_HYPERDRIVE_ID }]);
    const buckets = Object.fromEntries(staging.r2_buckets.map((b) => [b.binding, b.bucket_name]));
    expect(buckets).toEqual({ RECEIPTS: "storeops-receipts-staging", BACKUPS: "storeops-backups-staging" });
    for (const b of staging.r2_buckets) expect(top.r2_buckets.map((t) => t.bucket_name)).not.toContain(b.bucket_name);
  });

  it("serves the same page and code: same main, build, assets, compatibility date and flags as the top level", () => {
    expect(staging.main).toBe(top.main);
    expect(staging.build).toEqual(top.build);
    expect(staging.assets).toEqual(top.assets);
    expect(staging.assets?.run_worker_first).toBe(true);
    expect(staging.compatibility_date).toBe(top.compatibility_date);
    expect(staging.compatibility_flags).toEqual(top.compatibility_flags);
  });

  // Card K3: the Workers Free plan allows 5 cron triggers per ACCOUNT, so each Worker has ONE expression, and the
  // handler tells the nightly copy, the Monday run and the keep-awake apart by the Toronto clock (src/schedule.ts).
  it("fires ONE cron expression, the same as the top level's and the code's: the four UTC hours, every day", () => {
    expect(top.triggers.crons).toEqual([SCHEDULE]);
    expect(staging.triggers.crons).toEqual([SCHEDULE]);
    expect(SCHEDULE).toBe("0 7,8,13,14 * * *");
  });

  // Card R8 placed the Worker next to the database (Oregon), not next to the person (Toronto). On Dec 11 the owner's
  // browser recorded calls held 12 to 81 seconds before the placed Worker in Seattle ran them (its own Server-Timing:
  // about 100 ms of work; its Date header: 12 to 81 s late), several released together. The hand-off from the
  // Toronto edge to the placed Worker is the one step between Cloudflare receiving a call and the Worker running it,
  // so the placement is off in both environments: the Worker runs where the call arrives. A test reads both through
  // wrangler's own reader and the file itself, so the hint cannot come back by accident.
  it("runs where the call arrives: placement switched off by name in the top level (production) and staging", () => {
    // A placement left out keeps what the Worker already had: the first deploy without the lines still answered
    // remote-SEA (Dec 11). So both say mode = "off", and nothing else about placement.
    expect(top.placement).toEqual({ mode: "off" });
    expect(staging.placement).toEqual({ mode: "off" });
    const toml = readFileSync(new URL("wrangler.toml", OPS), "utf8");
    expect(toml).not.toMatch(/^\s*(region|host|hostname)\s*=/m);
    expect(toml).not.toMatch(/^\s*mode\s*=\s*"smart"/m);
    const guide = (f: string) => readFileSync(new URL(`../../docs/guides/${f}`, import.meta.url), "utf8");
    for (const f of ["hosted-setup-checklist.md", "hosted-deploy.md"]) {
      expect(guide(f), f).toContain('mode = "off"');
      expect(guide(f), f).not.toContain('region = "aws:us-west-2"');
    }
  });


  it("the placement change left the Hyperdrive ids as they were; the crons are the one expression of card K3", () => {
    expect(top.hyperdrive).toEqual([{ binding: "HYPERDRIVE", id: PRODUCTION_HYPERDRIVE_ID }]);
    expect(staging.hyperdrive).toEqual([{ binding: "HYPERDRIVE", id: STAGING_HYPERDRIVE_ID }]);
    const crons = ["0 7,8,13,14 * * *"];
    expect(top.triggers.crons).toEqual(crons);
    expect(staging.triggers.crons).toEqual(crons);
  });

  it("the top level (production) has its own Hyperdrive config, never staging's; each id is written once", () => {
    expect(top.hyperdrive).toEqual([{ binding: "HYPERDRIVE", id: PRODUCTION_HYPERDRIVE_ID }]);
    const toml = readFileSync(new URL("wrangler.toml", OPS), "utf8");
    // Each id appears once only: staging's in [env.staging], production's at the top level.
    expect(toml.split(STAGING_HYPERDRIVE_ID).length - 1).toBe(1);
    expect(toml.split(PRODUCTION_HYPERDRIVE_ID).length - 1).toBe(1);
    expect(PRODUCTION_HYPERDRIVE_ID).not.toBe(STAGING_HYPERDRIVE_ID);
    expect(toml).not.toContain("REPLACE_IN_P2-10\"");
  });
});

// ---- the workflow --------------------------------------------------------------------------------------

interface Step {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  "working-directory"?: string;
  shell?: string;
}
interface Job {
  "runs-on": string;
  permissions?: unknown;
  env?: Record<string, string>;
  services?: Record<string, { image: string }>;
  steps: Step[];
}
interface Workflow {
  name: string;
  on: Record<string, unknown>;
  permissions: unknown;
  concurrency: { group: string; "cancel-in-progress": boolean };
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}

const workflowText = (): string => readFileSync(WORKFLOW_PATH, "utf8");
const workflow = (): Workflow => parse(workflowText()) as Workflow;
const allSteps = (w: Workflow): Step[] => Object.values(w.jobs).flatMap((j) => j.steps);
/** The work job's steps (card K2 added a second job, `paused`, of one step: test/production-config.test.ts pins it). */
const stagingSteps = (w: Workflow): Step[] => (w.jobs["staging"] as Job).steps;

/** The index of the first step whose name starts with `prefix` (each stage is named by the word the order uses). */
function stageIndex(steps: Step[], prefix: string): number {
  const i = steps.findIndex((s) => (s.name ?? "").toLowerCase().startsWith(prefix));
  if (i < 0) throw new Error(`no step named "${prefix}…"`);
  return i;
}

describe("the workflow: when it runs and with what rights", () => {
  it("parses, and runs on a push to the working branch only, for ops/** and the workflow file", () => {
    const w = workflow();
    expect(Object.keys(w.on)).toEqual(["push"]);
    expect(w.on["push"]).toEqual({ branches: [WORKING_BRANCH], paths: ["ops/**", "src/*.html", ".github/workflows/ops-staging-deploy.yml"] });
    // The pages the Worker serves are built from src/*.html: every file the build reads is under a watched path.
    const build = readFileSync(new URL("../tools/build-ui.mjs", import.meta.url), "utf8");
    const read = [...build.matchAll(/resolve\(HERE, "\.\.\/\.\.\/(src\/[^"]+)"\)/g)].map((m) => m[1] as string);
    expect(read.length).toBeGreaterThanOrEqual(3);
    for (const f of read) expect(f, f).toMatch(/^src\/[^/]+\.html$/);
  });

  it("has no pull_request trigger of any kind (a fork's code must never run with the secrets)", () => {
    const w = workflow();
    for (const key of Object.keys(w.on)) expect(key).not.toMatch(/pull_request/);
    expect(workflowText()).not.toMatch(/pull_request/);
  });

  it("can only read the repository: permissions contents: read, and no job widens it", () => {
    const w = workflow();
    expect(w.permissions).toEqual({ contents: "read" });
    for (const job of Object.values(w.jobs)) expect(job.permissions === undefined || JSON.stringify(job.permissions) === JSON.stringify({ contents: "read" })).toBe(true);
  });

  it("runs one at a time: a concurrency group that never cancels a run part-way through", () => {
    const w = workflow();
    expect(w.concurrency.group).toMatch(/ops-staging/);
    expect(w.concurrency["cancel-in-progress"]).toBe(false);
  });

  it("uses only actions/checkout and actions/setup-node (Node 22, npm ci from the lockfile), and the repo's own wrangler", () => {
    const w = workflow();
    const uses = allSteps(w).flatMap((s) => (s.uses ? [s.uses] : []));
    for (const u of uses) expect(u).toMatch(/^actions\/(checkout|setup-node)@/);
    const node = allSteps(w).find((s) => s.uses?.startsWith("actions/setup-node@"));
    expect(String(node?.with?.["node-version"])).toBe("22");
    const runs = allSteps(w).flatMap((s) => (s.run ? [s.run] : []));
    expect(runs.some((r) => /^npm ci\b/m.test(r))).toBe(true);
    expect(runs.join("\n")).not.toMatch(/npm (install|i) /);
    // wrangler is never installed or fetched separately: it is ops/node_modules' own, through npx in ops/.
    expect(runs.join("\n")).not.toMatch(/wrangler@/);
  });

  it("checks against a Postgres 17 service container, as ci.yml does", () => {
    const w = workflow();
    const images = Object.values(w.jobs).flatMap((j) => Object.values(j.services ?? {}).map((s) => s.image));
    expect(images).toContain("postgres:17-alpine");
  });
});

describe("the workflow: the order of its steps", () => {
  it("preflight, then checks, then the environment check (card K2), then buckets, then migrations, then deploy, then the health gate, then the seed, then the sign-in check", () => {
    const w = workflow();
    expect(Object.keys(w.jobs).sort()).toEqual(["paused", "staging"]);
    const steps = stagingSteps(w);
    const order = ["preflight", "typecheck", "test", "environment check", "buckets", "migrate", "deploy", "health", "seed", "sign-in check"].map((p) => stageIndex(steps, p));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Preflight is the first thing after the checkout and Node: before anything is installed.
    expect(stageIndex(steps, "preflight")).toBe(2);
    expect(steps[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(steps[1]?.uses).toMatch(/^actions\/setup-node@/);
  });

  it("the preflight, buckets and health steps are the tested tool (tools/staging.ts), not inline logic", () => {
    const steps = allSteps(workflow());
    for (const [stage, cmd] of [["preflight", "preflight"], ["buckets", "buckets"], ["health", "health"], ["sign-in check", "signin"]] as const) {
      const step = steps[stageIndex(steps, stage)] as Step;
      expect(step.run?.trim()).toBe(`node --experimental-strip-types ops/tools/staging.ts ${cmd}`);
    }
  });

  it("the migrations run as the owner, before the deploy, through the environment tool (card K2: it checks again, runs the existing runner, marks an unmarked database staging)", () => {
    const steps = allSteps(workflow());
    const step = steps[stageIndex(steps, "migrate")] as Step;
    expect(step.run?.trim()).toBe("node --import ./ops/tools/ts-resolve.mjs --experimental-strip-types ops/tools/environment.ts migrate staging");
    expect(Object.keys(step.env ?? {}).sort()).toEqual(["OPS_DB_CA_CERT", "OPS_DB_OWNER_URL"]);
    const check = steps[stageIndex(steps, "environment check")] as Step;
    expect(check.run?.trim()).toBe("node --import ./ops/tools/ts-resolve.mjs --experimental-strip-types ops/tools/environment.ts check staging");
    expect(check.env).toEqual(step.env);
  });

  it("every wrangler deploy names --env staging, and nothing else deploys or touches secrets", () => {
    const runs = allSteps(workflow()).flatMap((s) => (s.run ? [s.run] : []));
    const deploys = runs.filter((r) => /wrangler\s+deploy/.test(r));
    expect(deploys.length).toBe(1);
    for (const r of deploys) {
      for (const line of r.split("\n").filter((l) => /wrangler\s+deploy/.test(l))) expect(line).toMatch(/--env staging(\s|$)/);
      expect(r).not.toMatch(/--dry-run/);
    }
    for (const r of runs) expect(r).not.toMatch(/wrangler\s+(secret|versions|rollback|delete|hyperdrive)/);
  });
});

describe("the workflow: no secret is ever printed or put on a command line", () => {
  it("a secret reaches a step only through that step's env, never through the job or the whole workflow", () => {
    const w = workflow();
    expect(JSON.stringify(w.env ?? {})).not.toMatch(/secrets\./);
    for (const job of Object.values(w.jobs)) expect(JSON.stringify(job.env ?? {})).not.toMatch(/secrets\./);
    for (const s of allSteps(w)) {
      expect(s.run ?? "", s.name).not.toMatch(/secrets\.|vars\./);
      expect(JSON.stringify(s.with ?? {}), s.name).not.toMatch(/secrets\./);
    }
  });

  it("no run line names a secret's variable (so none can echo, print or pass one as an argument)", () => {
    for (const s of allSteps(workflow())) {
      for (const name of [...SECRET_NAMES, "OPS_DB_CA_CERT"]) expect(s.run ?? "", `${s.name}: ${name}`).not.toContain(name);
    }
  });

  it("no step turns on shell tracing, and nothing is uploaded", () => {
    const w = workflow();
    for (const s of allSteps(w)) {
      expect(s.run ?? "", s.name).not.toMatch(/set\s+-[a-wyz]*x|set\s+-o\s+xtrace|bash\s+-x|xtrace/);
      expect(s.shell ?? "", s.name).not.toMatch(/-x/);
      expect(s.uses ?? "").not.toMatch(/upload-artifact|cache@/);
    }
    expect(workflowText()).not.toMatch(/ACTIONS_STEP_DEBUG|ACTIONS_RUNNER_DEBUG/);
  });

  it("the deploy step has the Cloudflare token and account and nothing of the database", () => {
    const steps = allSteps(workflow());
    const deploy = steps[stageIndex(steps, "deploy")] as Step;
    expect(Object.keys(deploy.env ?? {}).sort()).toEqual(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "WRANGLER_OUTPUT_FILE_PATH"]);
  });

  it("the checks see no secret at all", () => {
    const steps = allSteps(workflow());
    for (const stage of ["typecheck", "test"]) {
      const s = steps[stageIndex(steps, stage)] as Step;
      expect(JSON.stringify(s.env ?? {})).not.toMatch(/secrets\.|vars\./);
    }
  });
});

// ---- card P2-10b: the fictional store, when asked for ----------------------------------------------------

describe("the workflow: the seed and the sign-in check (card P2-10b)", () => {
  const steps = (): Step[] => stagingSteps(workflow());
  const at = (prefix: string): Step => {
    const all = steps();
    return all[stageIndex(all, prefix)] as Step;
  };

  it("the seed and the sign-in check come right after the health gate, and the timings line (card R8) is the last step", () => {
    const all = steps();
    expect(all).toHaveLength(14);
    expect(all.slice(-4).map((s) => (s.name ?? "").split(" (")[0])).toEqual(["Health gate", "Seed", "Sign-in check", "Timings"]);
    expect(at("seed").name).toBe("Seed (the fictional store, when asked for)");
    expect(stageIndex(all, "sign-in check")).toBe(all.length - 2);
    expect(stageIndex(all, "timings")).toBe(all.length - 1);
    expect(stageIndex(all, "seed")).toBe(stageIndex(all, "health") + 1);
    expect(stageIndex(all, "seed")).toBeGreaterThan(stageIndex(all, "migrate"));
    expect(stageIndex(all, "seed")).toBeGreaterThan(stageIndex(all, "deploy"));
  });

  it("the seed step is the tested tool, run from the repository's root, and nothing else", () => {
    const s = at("seed");
    expect(s.run?.trim()).toBe("node --import ./ops/tools/ts-resolve.mjs --experimental-strip-types ops/tools/seed-staging.ts");
    expect(s["working-directory"]).toBeUndefined();
    expect(s.with).toBeUndefined();
    expect(s.uses).toBeUndefined();
  });

  it("the seed step's env: the switch from a repository VARIABLE (no fallback), the target fixed to staging, the owner's connection as the migrations have it, and the two new secrets", () => {
    expect(at("seed").env).toEqual({
      OPS_SEED_TARGET: "staging",
      OPS_STAGING_SEED: "${{ vars.OPS_STAGING_SEED }}",
      OPS_DB_OWNER_URL: "${{ secrets.OPS_DB_OWNER_URL }}",
      OPS_DB_CA_CERT: "${{ vars.OPS_DB_CA_CERT || secrets.OPS_DB_CA_CERT }}",
      OPS_STAGING_PIN_PEPPER: "${{ secrets.OPS_STAGING_PIN_PEPPER }}",
      OPS_STAGING_SEED_PIN: "${{ secrets.OPS_STAGING_SEED_PIN }}",
      OPS_SEED_RESULT_PATH: "${{ runner.temp }}/seed-result.txt",
    });
  });

  it("the sign-in check's env: the deploy's own record of the address, the seed's result and the PIN; no pepper, no database", () => {
    expect(at("sign-in check").env).toEqual({
      WRANGLER_OUTPUT_FILE_PATH: "${{ runner.temp }}/wrangler-output.ndjson",
      OPS_SEED_RESULT_PATH: "${{ runner.temp }}/seed-result.txt",
      OPS_STAGING_SEED_PIN: "${{ secrets.OPS_STAGING_SEED_PIN }}",
    });
  });

  it("the timings step is the tested tool with the sign-in check's env and nothing more: no pepper, no database", () => {
    const s = at("timings");
    expect(s.run?.trim()).toBe("node --experimental-strip-types ops/tools/staging.ts timings");
    expect(s.env).toEqual(at("sign-in check").env);
    // The tool itself always exits 0; the step is not told to hide a failure, so a broken step still shows.
    expect(JSON.stringify(s)).not.toContain("continue-on-error");
  });

  it("the new secrets and the switch reach only these steps; OPS_SEED_TARGET is set by the seed step alone", () => {
    const seedName = at("seed").name;
    const signInName = at("sign-in check").name;
    const timingsName = at("timings").name;
    for (const s of steps()) {
      const env = JSON.stringify(s.env ?? {});
      if (s.name !== seedName) {
        for (const word of ["OPS_STAGING_PIN_PEPPER", '"OPS_STAGING_SEED"', "vars.OPS_STAGING_SEED", "OPS_SEED_TARGET"]) expect(env, `${s.name}: ${word}`).not.toContain(word);
      }
      if (s.name !== seedName && s.name !== signInName && s.name !== timingsName) expect(env, s.name).not.toContain("OPS_STAGING_SEED_PIN");
    }
    const w = workflow();
    expect(JSON.stringify(w.env ?? {})).not.toMatch(/OPS_STAGING|OPS_SEED/);
    for (const job of Object.values(w.jobs)) expect(JSON.stringify(job.env ?? {})).not.toMatch(/OPS_STAGING|OPS_SEED/);
    // The steps before them keep exactly their own settings.
    expect(Object.keys(at("deploy").env ?? {}).sort()).toEqual(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "WRANGLER_OUTPUT_FILE_PATH"]);
    expect(Object.keys(at("health").env ?? {})).toEqual(["WRANGLER_OUTPUT_FILE_PATH"]);
    expect(Object.keys(at("preflight").env ?? {}).sort()).toEqual(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "OPS_DB_CA_CERT", "OPS_DB_OWNER_URL"]);
    expect(Object.keys(at("buckets").env ?? {}).sort()).toEqual(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]);
  });

  it("the seed can be run by nothing else: no other workflow names it or its settings, and no npm script a person would run by habit does", () => {
    const dir = new URL("../../.github/workflows/", import.meta.url);
    for (const f of readdirSync(dir)) {
      if (f === "ops-staging-deploy.yml") continue;
      const text = readFileSync(new URL(f, dir), "utf8");
      for (const word of ["seed-staging", "OPS_SEED_TARGET", "OPS_STAGING_SEED", "OPS_STAGING_PIN_PEPPER", "staging.ts signin"]) expect(text, `${f}: ${word}`).not.toContain(word);
    }
    expect(steps().filter((s) => (s.run ?? "").includes("seed-staging")).map((s) => s.name)).toEqual([at("seed").name]);
    expect(steps().filter((s) => s.env !== undefined && "OPS_SEED_TARGET" in s.env).map((s) => s.name)).toEqual([at("seed").name]);
    for (const pkg of ["../package.json", "../../package.json"]) {
      const scripts = (JSON.parse(readFileSync(new URL(pkg, import.meta.url), "utf8")) as { scripts?: Record<string, string> }).scripts ?? {};
      for (const [name, cmd] of Object.entries(scripts)) expect(cmd, `${pkg} ${name}`).not.toMatch(/seed-staging|OPS_SEED_TARGET|staging\.ts signin/);
    }
  });
});
