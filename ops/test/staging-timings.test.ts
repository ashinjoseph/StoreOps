// The workflow's timings line (card R8; tools/staging.ts `timings`): after the health and sign-in checks, ONE line
// says what a sign-in and two reads cost from the runner, with the Worker's own Server-Timing figures beside them,
// so every deploy records what a call costs. It never fails a run (a slow call is printed, not gated), and it never
// prints a token, a PIN or a person's name.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPin } from "../src/auth/pin";
import { connect, type Db } from "../src/db/client";
import worker from "../src/index";
import { fictionalAdminName, main, parseServerTiming, timingsLine, type RpcAnswer } from "../tools/staging";
import { createTestDb, type TestDb } from "./helpers/db";

const ADDRESS = "https://storeops-ops-staging.someone.workers.dev";
const PIN = "740193";
const TOKEN = "0123456789abcdef0123456789abcdef";
const NAME = "Fictional Person";

/** A stopwatch that moves 100 ms on every reading, so each call "takes" 100 ms. */
const stopwatch = () => {
  let t = 0;
  return () => (t += 50);
};

type Posted = { url: string; body: string };
function scripted(header: string | null, opts: { login?: unknown; fail?: string; placement?: string | null } = {}) {
  const posted: Posted[] = [];
  const post = async (url: string, body: string): Promise<RpcAnswer> => {
    posted.push({ url, body });
    const name = new URL(url).pathname.replace("/rpc/", "");
    if (opts.fail === name) throw new Error("no answer");
    const result = name === "rpcLogin" ? (opts.login ?? { success: true, token: TOKEN, name: NAME }) : { fine: true };
    return { status: 200, text: async () => JSON.stringify({ ok: true, result }), header: (n) => (n.toLowerCase() === "server-timing" ? header : n.toLowerCase() === "cf-placement" ? (opts.placement ?? null) : null) };
  };
  return { post, posted };
}
const HEADER = 'total;dur=41.3, conn;dur=3.2, db;dur=22.8, q;desc="4"';

describe("the timings line", () => {
  it("one line: the sign-in and two reads, each with the runner's stopwatch and the Worker's figures", async () => {
    const s = scripted(HEADER);
    const o = await timingsLine({ address: ADDRESS, name: NAME, pin: PIN, post: s.post, clock: stopwatch() });
    expect(o.ok).toBe(true);
    expect(o.lines).toHaveLength(1);
    expect(o.lines[0]).toBe(
      "timings (the runner's stopwatch, then the Worker's own figures): " +
        "sign-in 50 ms (Worker 41 ms: connect 3, database 23 in 4 queries); " +
        "My Shift read 50 ms (Worker 41 ms: connect 3, database 23 in 4 queries); " +
        "staff list read 50 ms (Worker 41 ms: connect 3, database 23 in 4 queries); " +
        "where the Worker ran: not stated (no cf-placement header: no placement, where the call arrived)",
    );
    // sign-in, the two reads, and a sign-out so no session is left behind
    expect(s.posted.map((p) => new URL(p.url).pathname)).toEqual(["/rpc/rpcLogin", "/rpc/rpcGetMyShiftState", "/rpc/rpcGetStaffDirectory", "/rpc/rpcLogout"]);
  });

  it("says where Cloudflare ran the Worker, from its cf-placement header, and prints nothing else a header could hold", async () => {
    const line = async (placement: string | null): Promise<string> => {
      const s = scripted(HEADER, { placement });
      return (await timingsLine({ address: ADDRESS, name: NAME, pin: PIN, post: s.post, clock: stopwatch() })).lines[0] as string;
    };
    expect(await line("remote-SEA")).toMatch(/; where the Worker ran: remote-SEA \(moved by placement\)$/);
    expect(await line("local-EWR")).toMatch(/; where the Worker ran: local-EWR \(NOT moved: the nearest location to the caller\)$/);
    expect(await line(null)).toMatch(/; where the Worker ran: not stated \(no cf-placement header: no placement, where the call arrived\)$/);
    // Only the documented shape is printed: anything else a header might carry is not copied into a log.
    for (const odd of ["remote-SEA; token=abc", "<b>x</b>", "x".repeat(200), ""]) {
      const text = await line(odd);
      expect(text).toMatch(/; where the Worker ran: not stated \(a cf-placement header in a shape not known here\)$/);
      if (odd !== "") expect(text).not.toContain(odd);
    }
  });

  it("never prints the token, the PIN or the name", async () => {
    const s = scripted(HEADER);
    const o = await timingsLine({ address: ADDRESS, name: NAME, pin: PIN, post: s.post, clock: stopwatch() });
    const text = o.lines.join("\n");
    for (const secret of [TOKEN, PIN, NAME, "Fictional"]) expect(text).not.toContain(secret);
    // the token is sent to the reads (in the body), which is the only place it goes
    expect(s.posted[1]!.body).toContain(TOKEN);
  });

  it("a slow call is printed, never a failure", async () => {
    let t = 0;
    const slow = () => (t += 60_000);
    const o = await timingsLine({ address: ADDRESS, name: NAME, pin: PIN, post: scripted(HEADER).post, clock: slow });
    expect(o.ok).toBe(true);
    expect(o.lines[0]).toContain("sign-in 60000 ms");
    expect(o.lines.join("\n")).not.toContain("::error::");
  });

  it("a missing or odd Server-Timing header is said in words, not guessed", async () => {
    for (const header of [null, "", "total;dur=5", "total;dur=NaN, conn;dur=1, db;dur=1, q;desc=\"x\""]) {
      const o = await timingsLine({ address: ADDRESS, name: NAME, pin: PIN, post: scripted(header).post, clock: stopwatch() });
      expect(o.ok).toBe(true);
      expect(o.lines[0]).toContain("no Server-Timing");
    }
    expect(parseServerTiming(HEADER)).toEqual({ total: 41.3, conn: 3.2, db: 22.8, q: 4 });
  });

  it("a read that gets no answer says so and the line still comes out; a refused sign-in gives a plain notice, not an error", async () => {
    const o = await timingsLine({ address: ADDRESS, name: NAME, pin: PIN, post: scripted(HEADER, { fail: "rpcGetMyShiftState" }).post, clock: stopwatch() });
    expect(o.ok).toBe(true);
    expect(o.lines[0]).toContain("My Shift read no answer");
    const refused = await timingsLine({ address: ADDRESS, name: NAME, pin: PIN, post: scripted(HEADER, { login: { success: false, error: "Invalid name or code" } }).post, clock: stopwatch() });
    expect(refused.ok).toBe(true);
    expect(refused.lines).toEqual(["timings: not measured (the sign-in did not give a session; the sign-in check says why)"]);
  });
});

describe("main: timings", () => {
  const root = mkdtempSync(join(tmpdir(), "r8-timings-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const files = (seed: string, address: string | null) => {
    const result = join(root, "seed-result");
    const output = join(root, "wrangler-output");
    writeFileSync(result, seed);
    writeFileSync(output, address === null ? "" : JSON.stringify({ type: "deploy", targets: [address] }) + "\n");
    return { OPS_SEED_RESULT_PATH: result, WRANGLER_OUTPUT_FILE_PATH: output, OPS_STAGING_SEED_PIN: PIN };
  };
  const run = async (env: Record<string, string | undefined>, header: string | null = HEADER) => {
    const out: string[] = [];
    const s = scripted(header);
    // Card K2: the deployed /health says its database is staging, or nothing is measured.
    const fetch = async () => ({ status: 200, text: async () => JSON.stringify({ ok: true, db: "ok", environment: "staging" }) });
    const code = await main(["timings"], { env, print: (l) => out.push(l), post: s.post, clock: stopwatch(), fetch });
    return { code, out: out.join("\n"), urls: s.posted.map((p) => p.url) };
  };

  it("the fictional store is there: calls the staging address of this run, prints one line, exits 0", async () => {
    const r = await run(files("seeded", ADDRESS));
    expect(r.code).toBe(0);
    expect(r.out.split("\n")).toHaveLength(1);
    expect(r.out).toMatch(/^timings \(/);
    expect(new Set(r.urls.map((u) => new URL(u).origin))).toEqual(new Set([ADDRESS]));
  });

  it("the seed was not asked for, no PIN, no address, or an address that is not the staging Worker's: nothing is sent, exit 0", async () => {
    for (const env of [files("not-asked", ADDRESS), { ...files("seeded", ADDRESS), OPS_STAGING_SEED_PIN: undefined }, files("seeded", null), files("seeded", "https://evil.example.com")]) {
      const r = await run(env);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/^timings: not measured/);
      expect(r.urls).toEqual([]);
    }
  });

  it("an unknown command is still a usage error, and the usage names timings", async () => {
    const out: string[] = [];
    expect(await main(["nope"], { env: {}, print: (l) => out.push(l) })).toBe(2);
    expect(out.join("")).toContain("timings");
  });
});

describe("the timings line against the real Worker", () => {
  let db: TestDb;
  let admin: Db & { close(): Promise<void> };
  const PEPPER = "r8-timings-pepper-not-a-secret";
  beforeAll(async () => {
    db = await createTestDb();
    admin = await connect(db.appUrl);
    await admin.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S1', $1, true, 'admin', 'cstore,vape')", [fictionalAdminName()]);
    await setPin(admin, "S1", PIN, PEPPER);
  });
  afterAll(async () => {
    await admin?.close();
    await db?.drop();
  });

  it("the Worker's own header is read: real numbers, the real count of statements, no session left", async () => {
    const env = { OPS_DB_APP_URL: db.appUrl, PIN_PEPPER: PEPPER };
    const post = async (url: string, body: string): Promise<RpcAnswer> => {
      const res = await worker.fetch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body }), env);
      const text = await res.text();
      return { status: res.status, text: async () => text, header: (n) => res.headers.get(n) };
    };
    const o = await timingsLine({ address: ADDRESS, name: fictionalAdminName(), pin: PIN, post, clock: () => performance.now() });
    expect(o.ok).toBe(true);
    expect(o.lines[0]).not.toContain("no Server-Timing");
    expect(o.lines[0]).not.toContain("no answer");
    expect(o.lines[0]).toMatch(/My Shift read \d+ ms \(Worker \d+ ms: connect \d+, database \d+ in \d+ queries\)/);
    const left = await admin.one<{ n: number }>("select count(*)::int as n from ops.sessions");
    expect(left.n).toBe(0);
  });
});
