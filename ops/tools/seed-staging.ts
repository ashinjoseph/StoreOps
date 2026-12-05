/// <reference types="node" />
/**
 * Load the fictional store into the hosted STAGING database (card P2-10b). The logic, and what it refuses, is in
 * src/staging/seed.ts (tests: test/seed-staging.test.ts); this file only owns the process.
 *
 * Run by ONE step of .github/workflows/ops-staging-deploy.yml, "Seed (the fictional store, when asked for)",
 * from the repository's root:
 *
 *   node --import ./ops/tools/ts-resolve.mjs --experimental-strip-types ops/tools/seed-staging.ts
 *
 * Deliberately not an npm script, and called by no other workflow. It reads, from the environment only (never
 * from arguments, never printed): OPS_SEED_TARGET (must be "staging"), OPS_STAGING_SEED (the repository
 * variable: empty, nothing; "fictional", the load), OPS_DB_OWNER_URL and OPS_DB_CA_CERT, OPS_STAGING_PIN_PEPPER,
 * OPS_STAGING_SEED_PIN, and OPS_SEED_RESULT_PATH (a file on the runner where it writes seeded, already or
 * not-asked, for the sign-in check that follows; nothing is written there when it refuses).
 *
 * Exit code: 0 loaded, already the fictional load, or not asked for; 1 refused or failed (in words).
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { bootFixture } from "../src/staging/fictional-store.ts";
import { seedStaging, type SeedDeps } from "../src/staging/seed.ts";

export async function main(deps: SeedDeps): Promise<number> {
  const run = await seedStaging(deps);
  const resultPath = deps.env["OPS_SEED_RESULT_PATH"];
  if (run.outcome !== "refused" && typeof resultPath === "string" && resultPath !== "") writeFileSync(resultPath, `${run.outcome}\n`);
  const summary = deps.env["GITHUB_STEP_SUMMARY"];
  if (typeof summary === "string" && summary !== "") {
    const said = { seeded: "the fictional store was loaded", already: "already the fictional store: nothing was loaded", "not-asked": "not asked for", refused: "REFUSED (see the step's log)" }[run.outcome];
    appendFileSync(summary, `\nSeed: ${said}\n`);
  }
  return run.code;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main({ env: process.env, print: (l) => console.log(l), boot: bootFixture });
}
