// The workflow's sign-in check (card P2-10b; tools/staging.ts signin), against the real Worker (worker.fetch, the
// pattern of test/worker.test.ts) over a database the staging seed loaded. The right pepper signs in and out; a
// wrong one fails with the words that say so, after ONE attempt; the app's lockout is met only after five such
// runs; the token is never printed; and main() signs in only to the staging Worker's address, only when the seed
// ran or found its own load.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import worker from "../src/index";
import { fictionalPeople } from "../src/staging/fictional-store";
import { FICTIONAL, seedStaging } from "../src/staging/seed";
import { fictionalAdminName, main, PEPPER_MISMATCH, signInCheck, type RpcAnswer, type SignInDeps } from "../tools/staging";
import { createTestDb, type TestDb } from "./helpers/db";
import { bootFixture, type BootedFixture } from "./helpers/fixture";

const PEPPER = "signin-test-pepper-0123456789";
const WRONG = "a-different-pepper-0123456789";
const PIN = "740193";
const ADDRESS = "https://storeops-ops-staging.someone.workers.dev";

let boot: BootedFixture;
let db: TestDb;
const root = mkdtempSync(join(tmpdir(), "p210b-signin-"));

beforeAll(async () => {
  boot = bootFixture();
  db = await createTestDb();
  const r = await seedStaging({
    env: { OPS_SEED_TARGET: "staging", OPS_STAGING_SEED: FICTIONAL, OPS_DB_OWNER_URL: db.ownerUrl, OPS_STAGING_PIN_PEPPER: PEPPER, OPS_STAGING_SEED_PIN: PIN },
    print: () => undefined,
    boot: () => boot,
  });
  if (r.code !== 0) throw new Error("the seed did not load");
}, 180_000);
afterAll(async () => {
  await db?.drop();
  rmSync(root, { recursive: true, force: true });
});

async function sql(text: string, params: unknown[] = []): Promise<Record<string, any>[]> {
  const c = new pg.Client({ connectionString: db.ownerUrl });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as Record<string, any>[];
  } finally {
    await c.end();
  }
}
const adminId = (): string => (fictionalPeople().find((p) => p.role === "admin") as { id: string }).id;
const sessions = async (): Promise<number> => (await sql("select count(*)::int as n from ops.sessions where staff_id = $1", [adminId()]))[0]?.["n"];
const failures = async (): Promise<number> => (await sql("select count(*)::int as n from ops.login_failures"))[0]?.["n"];

/** POSTs through the real Worker with the given pepper; records every call and every token the Worker handed out. */
function local(pepper: string | undefined): { post: SignInDeps["post"]; calls: string[]; tokens: string[] } {
  const calls: string[] = [];
  const tokens: string[] = [];
  const env: Record<string, unknown> = { OPS_DB_APP_URL: db.appUrl, ...(pepper === undefined ? {} : { PIN_PEPPER: pepper }) };
  const post: SignInDeps["post"] = async (url, body) => {
    calls.push(new URL(url).pathname);
    const res = await worker.fetch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body }), env);
    const text = await res.text();
    const token = (JSON.parse(text) as { result?: { token?: unknown } }).result?.token;
    if (typeof token === "string") tokens.push(token);
    return { status: res.status, text: async () => text } satisfies RpcAnswer;
  };
  return { post, calls, tokens };
}

const check = (pepper: string | undefined, pin = PIN) => {
  const l = local(pepper);
  return signInCheck({ address: ADDRESS, name: fictionalAdminName(), pin, post: l.post }).then((o) => ({ ...o, ...l, text: o.lines.join("\n") }));
};

describe("the sign-in check against the real Worker", () => {
  it("the fictional admin is the fixture's own admin", () => {
    expect(fictionalAdminName()).toBe((fictionalPeople().find((p) => p.role === "admin") as { name: string }).name);
  });

  it("right pepper: passes, signs in once and out once, leaves no session, prints neither the token nor the PIN", async () => {
    const r = await check(PEPPER);
    expect(r.ok).toBe(true);
    expect(r.calls).toEqual(["/rpc/rpcLogin", "/rpc/rpcLogout"]);
    expect(r.tokens).toHaveLength(1);
    expect(r.text).toMatch(/signed in .* the two peppers are the same/);
    expect(r.text).toMatch(/signed out again/);
    expect(r.text).not.toContain(r.tokens[0] as string);
    expect(r.text).not.toContain(PIN);
    expect(r.text).not.toContain(PEPPER);
    expect(await sessions()).toBe(0);
  });

  it("wrong pepper: fails with the words, after ONE attempt and no sign-out", async () => {
    const r = await check(WRONG);
    expect(r.ok).toBe(false);
    expect(r.calls).toEqual(["/rpc/rpcLogin"]);
    expect(r.text).toContain(PEPPER_MISMATCH);
    expect(r.text).toContain("::error::");
    expect(r.text).not.toContain(PIN);
    expect(await failures()).toBe(1);
    // a right run afterwards clears the count (the app's own rule)
    expect((await check(PEPPER)).ok).toBe(true);
    expect(await failures()).toBe(0);
  });

  it("no PIN_PEPPER on the Worker: fails, saying the Worker most likely has none", async () => {
    const r = await check(undefined);
    expect(r.ok).toBe(false);
    expect(r.calls).toEqual(["/rpc/rpcLogin"]);
    expect(r.text).toMatch(/SERVER_ERROR.*no PIN_PEPPER/);
  });

  it("what a wrong pepper costs: one failure per run; the sixth run within the lockout (a day by default since card R5) finds the name locked, and says so", async () => {
    for (let run = 1; run <= 5; run++) {
      const r = await check(WRONG);
      expect(r.calls, `run ${run}`).toHaveLength(1);
      expect(r.text).toContain(PEPPER_MISMATCH);
      expect(await failures()).toBe(run);
    }
    const locked = await check(WRONG);
    expect(locked.ok).toBe(false);
    expect(locked.calls).toHaveLength(1);
    expect(locked.text).toMatch(/locked out by the app's own lockout/);
    expect(await failures()).toBe(5); // a locked attempt is not counted again
    // Even the right pepper is locked out until the day has passed (card R5: the default lockout is 1440 minutes); the day is made to pass here.
    expect((await check(PEPPER)).text).toMatch(/locked out/);
    await sql("update ops.login_failures set failed_at = failed_at - interval '1441 minutes'");
    expect((await check(PEPPER)).ok).toBe(true);
    expect(await failures()).toBe(0);
  });
});

describe("main signin: when, and where to", () => {
  const files = (seedResult: string | null, address: string | null) => {
    const dir = mkdtempSync(join(root, "run-"));
    const result = join(dir, "seed-result.txt");
    if (seedResult !== null) writeFileSync(result, `${seedResult}\n`);
    const output = join(dir, "wrangler-output.ndjson");
    writeFileSync(output, address === null ? "" : JSON.stringify({ type: "deploy", targets: [address, "schedule: 0 7 * * *"] }) + "\n");
    return { OPS_SEED_RESULT_PATH: result, WRANGLER_OUTPUT_FILE_PATH: output, OPS_STAGING_SEED_PIN: PIN };
  };
  // Card K2: the check first asks the deployed /health which environment its database says (here: staging).
  const healthSays = (environment: string | null) => async () => ({ status: 200, text: async () => JSON.stringify({ ok: true, service: "storeops-ops", db: "ok", ...(environment ? { environment } : {}) }) });
  const runMain = async (env: Record<string, string | undefined>, pepper: string | undefined = PEPPER, says: string | null = "staging") => {
    const l = local(pepper);
    const out: string[] = [];
    const urls: string[] = [];
    const code = await main(["signin"], {
      env,
      print: (line) => out.push(line),
      fetch: healthSays(says),
      post: async (url, body) => {
        urls.push(url);
        return l.post(url, body);
      },
    });
    return { code, out: out.join("\n"), urls, tokens: l.tokens };
  };

  it("card K2: the deployed /health says its database is production, or does not say: refused in words, nothing sent", async () => {
    for (const says of ["production", null]) {
      const r = await runMain(files("seeded", ADDRESS), PEPPER, says);
      expect(r.code, String(says)).toBe(1);
      expect(r.urls).toEqual([]);
      expect(r.out).toMatch(/^::error::The sign-in check did not sign in: the staging Worker's/);
      expect(r.out).toContain("OPS_DB_OWNER_URL");
    }
  });

  it("the seed was not asked for: skipped, nothing sent", async () => {
    const r = await runMain(files("not-asked", ADDRESS));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/skipped/);
    expect(r.urls).toEqual([]);
  });

  for (const outcome of ["seeded", "already"]) {
    it(`the seed said ${outcome}: signs in at the address the deploy printed, and out again`, async () => {
      const r = await runMain(files(outcome, ADDRESS));
      expect(r.code).toBe(0);
      expect(r.urls).toEqual([`${ADDRESS}/rpc/rpcLogin`, `${ADDRESS}/rpc/rpcLogout`]);
      for (const t of r.tokens) expect(r.out).not.toContain(t);
    });
  }

  it("wrong pepper through main: exit 1 with the words, one request", async () => {
    const r = await runMain(files("seeded", ADDRESS), WRONG);
    expect(r.code).toBe(1);
    expect(r.out).toContain(PEPPER_MISMATCH);
    expect(r.urls).toHaveLength(1);
    await sql("delete from ops.login_failures");
  });

  it("no seed result, or no PIN: fails in words, nothing sent", async () => {
    const none = await runMain(files(null, ADDRESS));
    expect(none.code).toBe(1);
    expect(none.out).toMatch(/no result from the seed step/);
    const noPin = await runMain({ ...files("seeded", ADDRESS), OPS_STAGING_SEED_PIN: "" });
    expect(noPin.code).toBe(1);
    expect(noPin.out).toMatch(/OPS_STAGING_SEED_PIN is missing/);
    expect([...none.urls, ...noPin.urls]).toEqual([]);
  });

  it("only the staging Worker's own address, as this run's deploy printed it: anything else is refused before a request", async () => {
    for (const address of [null, "https://storeops-ops.someone.workers.dev", "https://example.com", "https://storeops-ops-staging.someone.workers.dev.evil.test", "https://shop.example.com"]) {
      const r = await runMain(files("seeded", address));
      expect(r.code, String(address)).toBe(1);
      expect(r.out).toMatch(/signs in only to the staging Worker's own address/);
      expect(r.urls).toEqual([]);
    }
  });
});
