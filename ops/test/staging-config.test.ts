// The hosted staging deploy (card P2-10), checked from its two files without running anything:
//   ops/wrangler.toml                         read through wrangler's OWN config reader, so the environment
//                                             inheritance tested is wrangler's, not a guess about it
//   .github/workflows/ops-staging-deploy.yml  parsed as YAML (the `yaml` package), never grepped for structure
// What is pinned: staging is a separate Worker with every binding the code needs and its own buckets; the
// top level (production) still cannot deploy by accident; the workflow runs only on a push to the working
// branch, with read-only permissions, one at a time, in the order preflight, checks, buckets, migrations,
// deploy, health; and no step prints a secret, puts one on a command line, or turns on tracing.
import { readFileSync } from "node:fs";
import { unstable_readConfig } from "wrangler";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { BACKUP_SCHEDULES } from "../src/backup/nightly";
import { CRON_SCHEDULES } from "../src/cron";

const OPS = new URL("../", import.meta.url);
const WORKFLOW_PATH = new URL("../../.github/workflows/ops-staging-deploy.yml", import.meta.url);
const WORKING_BRANCH = "claude/branch-divergence-merge-analysis-p4lsfm";
const STAGING_HYPERDRIVE_ID = "9060c89d95c34fbd99782321b434107c";
const PLACEHOLDER = "REPLACE_IN_P2-10";
const SECRET_NAMES = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "OPS_DB_OWNER_URL"] as const;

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

  it("fires the same four crons as the top level, which are the commission run's two and the nightly copy's two", () => {
    expect(top.triggers.crons).toEqual([...CRON_SCHEDULES, ...BACKUP_SCHEDULES]);
    expect(staging.triggers.crons).toEqual(top.triggers.crons);
  });

  it("the top level (production) Hyperdrive id is still the placeholder, so a deploy without --env cannot reach a database", () => {
    expect(top.hyperdrive).toEqual([{ binding: "HYPERDRIVE", id: PLACEHOLDER }]);
    const toml = readFileSync(new URL("wrangler.toml", OPS), "utf8");
    // The real id appears once only: in the staging environment.
    expect(toml.split(STAGING_HYPERDRIVE_ID).length - 1).toBe(1);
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
  it("preflight, then checks, then buckets, then migrations, then deploy, then the health gate", () => {
    const w = workflow();
    const jobs = Object.values(w.jobs);
    expect(jobs).toHaveLength(1);
    const steps = (jobs[0] as Job).steps;
    const order = ["preflight", "typecheck", "test", "buckets", "migrate", "deploy", "health"].map((p) => stageIndex(steps, p));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Preflight is the first thing after the checkout and Node: before anything is installed.
    expect(stageIndex(steps, "preflight")).toBe(2);
    expect(steps[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(steps[1]?.uses).toMatch(/^actions\/setup-node@/);
  });

  it("the preflight, buckets and health steps are the tested tool (tools/staging.ts), not inline logic", () => {
    const steps = allSteps(workflow());
    for (const [stage, cmd] of [["preflight", "preflight"], ["buckets", "buckets"], ["health", "health"]] as const) {
      const step = steps[stageIndex(steps, stage)] as Step;
      expect(step.run?.trim()).toBe(`node --experimental-strip-types ops/tools/staging.ts ${cmd}`);
    }
  });

  it("the migrations run with the existing runner as the owner, before the deploy", () => {
    const steps = allSteps(workflow());
    const step = steps[stageIndex(steps, "migrate")] as Step;
    expect(step.run?.trim()).toBe("npm --prefix ops run db:migrate");
    expect(Object.keys(step.env ?? {}).sort()).toEqual(["OPS_DB_CA_CERT", "OPS_DB_OWNER_URL"]);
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
