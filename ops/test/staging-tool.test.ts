// tools/staging.ts: the logic of the staging workflow's own steps (card P2-10), run here with fakes for the
// environment, wrangler and the network. The workflow itself cannot run from a developer's machine, so
// everything it decides is decided here: what preflight refuses and in which words, how the two staging
// buckets are made idempotent, where the deployed address comes from, and what the health gate accepts.
// No message may contain a secret's value: every test feeds marker values and looks for them in the output.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  deployedAddress,
  ensureBuckets,
  GUIDE,
  healthGate,
  main,
  preflight,
  STAGING_BUCKETS,
  type Runner,
} from "../tools/staging";

const TOKEN = "tok-MARKER-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ACCOUNT = "acct-MARKER-bbbbbbbbbbbbbbbb";
const PASSWORD = "pw-MARKER-ccccccccccc";
const REF = "abcdefghijklmnopqrst";
const OWNER_URL = `postgresql://ops_owner.${REF}:${PASSWORD}@aws-0-ca-central-1.pooler.example.test:5432/postgres`;
const CA = "-----BEGIN CERTIFICATE-----\nMIIBfakefakefake\n-----END CERTIFICATE-----\n";

const good = (): Record<string, string | undefined> => ({
  CLOUDFLARE_API_TOKEN: TOKEN,
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  OPS_DB_OWNER_URL: OWNER_URL,
  OPS_DB_CA_CERT: CA,
});

const SECRETS = [TOKEN, ACCOUNT, PASSWORD, OWNER_URL, `ops_owner.${REF}`, REF];
const noSecretIn = (text: string): void => {
  for (const s of SECRETS) expect(text).not.toContain(s);
};

describe("preflight", () => {
  it("everything present and well formed: passes, and still says the Hyperdrive caching must be off (it cannot be checked from here)", () => {
    const r = preflight(good());
    expect(r.ok).toBe(true);
    const text = r.lines.join("\n");
    expect(text).toMatch(/caching/i);
    expect(text).toMatch(/ops_app/);
    noSecretIn(text);
  });

  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "OPS_DB_OWNER_URL", "OPS_DB_CA_CERT"]) {
    for (const empty of [undefined, "", "   "]) {
      it(`${name} ${empty === undefined ? "missing" : "empty"}: stops, naming it and the guide`, () => {
        const env = { ...good(), [name]: empty };
        const r = preflight(env);
        expect(r.ok).toBe(false);
        const errors = r.lines.filter((l) => l.startsWith("::error"));
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.join("\n")).toContain(name);
        expect(errors.join("\n")).toContain(GUIDE);
        noSecretIn(r.lines.join("\n"));
      });
    }
  }

  it("every missing secret is named at once, not one per run", () => {
    const r = preflight({});
    const text = r.lines.filter((l) => l.startsWith("::error")).join("\n");
    for (const n of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "OPS_DB_OWNER_URL", "OPS_DB_CA_CERT"]) expect(text).toContain(n);
  });

  it("the migration secret must sign in as ops_owner (ops_owner.<project ref> on the pooler), never as postgres or the app", () => {
    for (const user of [`postgres.${REF}`, "postgres", `ops_app.${REF}`, "ops_read"]) {
      const r = preflight({ ...good(), OPS_DB_OWNER_URL: OWNER_URL.replace(`ops_owner.${REF}`, user) });
      expect(r.ok, user).toBe(false);
      const text = r.lines.join("\n");
      expect(text).toMatch(/must sign in as ops_owner/);
      noSecretIn(text);
    }
    expect(preflight({ ...good(), OPS_DB_OWNER_URL: OWNER_URL.replace(`ops_owner.${REF}`, "ops_owner") }).ok).toBe(true);
    // What kind of mistake it is, in words, without ever showing the user or any other part of the string.
    const hint = (user: string): string => preflight({ ...good(), OPS_DB_OWNER_URL: OWNER_URL.replace(`ops_owner.${REF}`, user) }).lines.join("\n");
    expect(hint(`postgres.${REF}`)).toMatch(/still signs in as postgres: change "postgres" at the start of the user to "ops_owner"/);
    expect(hint(`ops_app.${REF}`)).toMatch(/signs in as ops_app, the app's own role/);
    expect(hint("ops_read")).toMatch(/signs in as ops_read, the read-only role/);
    for (const near of [`Ops_Owner.${REF}`, `ops-owner.${REF}`, `opsowner.${REF}`, `ops_owner_${REF}`, `%20ops_owner.${REF}`, `[ops_owner].${REF}`, `${REF}.ops_owner`]) {
      expect(hint(near), near).toMatch(/is close to ops_owner but not exactly it/);
    }
    expect(hint("someone")).toMatch(/signs in as another user/);
    // The password's SHAPE, never the password: brackets left from the template, spaces, an unfilled placeholder.
    const withPassword = (pw: string): string => preflight({ ...good(), OPS_DB_OWNER_URL: OWNER_URL.replace(`:${PASSWORD}@`, `:${pw}@`) }).lines.join("\n");
    expect(withPassword(`[${PASSWORD}]`)).toMatch(/square brackets around the password/);
    expect(withPassword(`%5B${PASSWORD}%5D`)).toMatch(/square brackets around the password/);
    expect(withPassword("[YOUR-PASSWORD]")).toMatch(/still says \[YOUR-PASSWORD\]/);
    expect(withPassword(`${PASSWORD}%20`)).toMatch(/a space or a line break in the password/);
    expect(withPassword(`%20${PASSWORD}`)).toMatch(/a space or a line break in the password/);
    for (const pw of [`[${PASSWORD}]`, `${PASSWORD}%20`]) expect(withPassword(pw)).not.toContain(PASSWORD);
    expect(preflight({ ...good(), OPS_DB_OWNER_URL: `  ${OWNER_URL}\n` }).ok).toBe(true);
    expect(preflight({ ...good(), OPS_DB_OWNER_URL: OWNER_URL.replace(`ops_owner.${REF}:${PASSWORD}@`, "") }).lines.join("\n")).toMatch(/has no user in it/);
    for (const user of [`postgres.${REF}`, `Ops_Owner.${REF}`, "someone", `${REF}.ops_owner`]) {
      const text = hint(user);
      for (const secret of [PASSWORD, REF, user]) expect(text, user).not.toContain(secret);
    }
  });

  it("not a connection string, or no password, or the IPv6-only direct address: refused in words", () => {
    const cases: Array<[string, RegExp]> = [
      ["not a url at all " + PASSWORD, /not a postgres/],
      [`https://ops_owner.${REF}:${PASSWORD}@host.example.test/postgres`, /not a postgres/],
      [`postgresql://ops_owner.${REF}@aws-0-ca-central-1.pooler.example.test:5432/postgres`, /no password/],
      [`postgresql://ops_owner:${PASSWORD}@db.${REF}.supabase.co:5432/postgres`, /direct address.*Session pooler/s],
    ];
    for (const [url, words] of cases) {
      const r = preflight({ ...good(), OPS_DB_OWNER_URL: url });
      expect(r.ok, url).toBe(false);
      expect(r.lines.join("\n")).toMatch(words);
      noSecretIn(r.lines.join("\n"));
    }
  });

  it("a connection string that would switch certificate checking off is refused", () => {
    for (const mode of ["disable", "allow", "prefer", "no-verify"]) {
      const r = preflight({ ...good(), OPS_DB_OWNER_URL: `${OWNER_URL}?sslmode=${mode}` });
      expect(r.ok, mode).toBe(false);
      expect(r.lines.join("\n")).toMatch(/certificate/);
    }
  });

  it("the CA certificate must be PEM text (the downloaded file's contents), not a path or a fingerprint", () => {
    for (const ca of ["/home/someone/prod-ca-2021.crt", "AB:CD:EF", "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----"]) {
      const r = preflight({ ...good(), OPS_DB_CA_CERT: ca });
      expect(r.ok, ca).toBe(false);
      expect(r.lines.join("\n")).toMatch(/OPS_DB_CA_CERT.*PEM|PEM.*OPS_DB_CA_CERT/s);
    }
  });
});

describe("the two staging buckets", () => {
  const fake = (answers: Record<string, { status: number; output: string }>): { run: Runner; calls: string[][] } => {
    const calls: string[][] = [];
    const run: Runner = (args) => {
      calls.push(args);
      const name = args[args.length - 1] as string;
      return answers[name] ?? { status: 0, output: `Creating bucket '${name}'...\nCreated bucket '${name}' with default storage class of Standard.` };
    };
    return { run, calls };
  };

  it("are exactly the staging names (never the locked production bucket), created with the repo's wrangler, one call each", () => {
    expect([...STAGING_BUCKETS]).toEqual(["storeops-receipts-staging", "storeops-backups-staging"]);
    const { run, calls } = fake({});
    const r = ensureBuckets(run, good());
    expect(r.ok).toBe(true);
    expect(calls).toEqual(STAGING_BUCKETS.map((b) => ["r2", "bucket", "create", b]));
    expect(r.lines.join("\n")).toMatch(/created/);
  });

  it("a bucket that already exists is fine (the step can run on every push)", () => {
    const exists = { status: 1, output: "✘ [ERROR] A request to the Cloudflare API failed.\n  The bucket you tried to create already exists, and you own it. [code: 10004]" };
    const r = ensureBuckets(fake({ "storeops-receipts-staging": exists, "storeops-backups-staging": exists }).run, good());
    expect(r.ok).toBe(true);
    expect(r.lines.join("\n")).toMatch(/already there/);
  });

  it("a token without R2 rights: fails, saying so in words and where the guide says what to add", () => {
    const denied = { status: 1, output: `✘ [ERROR] A request to the Cloudflare API (/accounts/${ACCOUNT}/r2/buckets) failed.\n  Authentication error [code: 10000]` };
    const r = ensureBuckets(fake({ "storeops-receipts-staging": denied }).run, good());
    expect(r.ok).toBe(false);
    const text = r.lines.join("\n");
    expect(text).toMatch(/token.*R2/);
    expect(text).toContain("Workers R2 Storage");
    expect(text).toContain(GUIDE);
    noSecretIn(text);
  });

  it("any other failure stops the run, with wrangler's words (the account id and token blanked out)", () => {
    const odd = { status: 1, output: `✘ [ERROR] something odd for ${ACCOUNT} with ${TOKEN}` };
    const r = ensureBuckets(fake({ "storeops-backups-staging": odd }).run, good());
    expect(r.ok).toBe(false);
    expect(r.lines.join("\n")).toMatch(/something odd/);
    noSecretIn(r.lines.join("\n"));
  });
});

describe("the deployed address", () => {
  it("is read from wrangler's own output file (the deploy record's targets), not from a hard-coded subdomain", () => {
    const text = [
      JSON.stringify({ type: "wrangler-session", version: 1 }),
      JSON.stringify({ type: "deploy", version: 1, worker_name: "storeops-ops-staging", targets: ["https://storeops-ops-staging.someone.workers.dev", "schedule: 0 13 * * MON"] }),
    ].join("\n");
    expect(deployedAddress(text)).toBe("https://storeops-ops-staging.someone.workers.dev");
  });

  it("none named (no workers.dev address, or no deploy record): null", () => {
    expect(deployedAddress(JSON.stringify({ type: "deploy", targets: ["schedule: 0 7 * * *"] }))).toBeNull();
    expect(deployedAddress("")).toBeNull();
    expect(deployedAddress("not json\n{")).toBeNull();
  });
});

describe("the health gate", () => {
  const ADDRESS = "https://storeops-ops-staging.someone.workers.dev";
  const answer = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
  const healthy = answer(200, { ok: true, service: "storeops-ops", db: "ok" });
  const run = async (answers: Array<{ status: number; text(): Promise<string> } | Error>, attempts = 4) => {
    const asked: string[] = [];
    let i = 0;
    const r = await healthGate({
      address: ADDRESS,
      attempts,
      sleep: async () => undefined,
      fetch: async (url) => {
        asked.push(url);
        const a = answers[Math.min(i++, answers.length - 1)] as { status: number; text(): Promise<string> } | Error;
        if (a instanceof Error) throw a;
        return a;
      },
    });
    return { ...r, asked };
  };

  it("200 and healthy: passes at once, having asked /health at the deployed address", async () => {
    const r = await run([healthy]);
    expect(r.ok).toBe(true);
    expect(r.asked).toEqual([`${ADDRESS}/health`]);
  });

  it("not up yet (a new address can take a moment), then healthy: passes after retries", async () => {
    const r = await run([new Error("getaddrinfo ENOTFOUND"), answer(404, {}), answer(503, { ok: false, service: "storeops-ops", db: "down" }), healthy]);
    expect(r.ok).toBe(true);
    expect(r.asked).toHaveLength(4);
  });

  it("never healthy: fails after the attempts, saying the database cannot be reached", async () => {
    const r = await run([answer(503, { ok: false, service: "storeops-ops", db: "down" })]);
    expect(r.ok).toBe(false);
    expect(r.asked).toHaveLength(4);
    expect(r.lines.join("\n")).toMatch(/cannot reach the database/);
  });

  it("the database link signs in as a superuser: fails at once with the app's own words and the step that fixes it", async () => {
    const reason = "the database link signs in as a superuser: it must be ops_app";
    const r = await run([answer(503, { ok: false, service: "storeops-ops", db: "wrong_role", reason }), healthy]);
    expect(r.ok).toBe(false);
    expect(r.asked).toHaveLength(1);
    const text = r.lines.join("\n");
    expect(text).toContain(reason);
    expect(text).toContain("Step 1");
  });

  it("200 that is not the app's healthy answer is not healthy", async () => {
    expect((await run([answer(200, { ok: false })], 2)).ok).toBe(false);
    expect((await run([{ status: 200, text: async () => "<html>" }], 2)).ok).toBe(false);
  });
});

describe("main: the three commands as the workflow runs them", () => {
  const dir = mkdtempSync(join(tmpdir(), "staging-tool-"));
  const summary = join(dir, "summary.md");
  const output = join(dir, "wrangler-output.ndjson");

  it("preflight exits 1 with nothing set, 0 with everything", async () => {
    const out: string[] = [];
    expect(await main(["preflight"], { env: {}, print: (l) => out.push(l) })).toBe(1);
    expect(await main(["preflight"], { env: good(), print: (l) => out.push(l) })).toBe(0);
    noSecretIn(out.join("\n"));
  });

  it("health reads the address from WRANGLER_OUTPUT_FILE_PATH and writes it to the job summary", async () => {
    writeFileSync(output, JSON.stringify({ type: "deploy", targets: ["https://storeops-ops-staging.someone.workers.dev"] }) + "\n");
    writeFileSync(summary, "");
    const out: string[] = [];
    const code = await main(["health"], {
      env: { WRANGLER_OUTPUT_FILE_PATH: output, GITHUB_STEP_SUMMARY: summary },
      print: (l) => out.push(l),
      // Card K2: the staging gate also asks that the database say staging (the migrate step marks it).
      fetch: async () => ({ status: 200, text: async () => JSON.stringify({ ok: true, service: "storeops-ops", db: "ok", environment: "staging" }) }),
      sleep: async () => undefined,
    });
    expect(code).toBe(0);
    expect(readFileSync(summary, "utf8")).toContain("https://storeops-ops-staging.someone.workers.dev");
  });

  it("health with no address in wrangler's output fails in words", async () => {
    writeFileSync(output, "");
    const out: string[] = [];
    expect(await main(["health"], { env: { WRANGLER_OUTPUT_FILE_PATH: output }, print: (l) => out.push(l), fetch: async () => Promise.reject(new Error("no")), sleep: async () => undefined })).toBe(1);
    expect(out.join("\n")).toMatch(/did not name an address/);
  });

  it("an unknown command is a usage error", async () => {
    expect(await main(["deploy-prod"], { env: {}, print: () => undefined })).toBe(2);
  });
});
