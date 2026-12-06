// Every answer says what it cost (card R8): the Server-Timing header. Numbers only, in one fixed shape, on every
// answer of /rpc (a success, a refusal, a fault, a call that never reached the database), and a plain `total` on the
// answers the Worker makes itself (/health, a public page, the app page). Through the real Worker entry, the real
// router and a real database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPin } from "../src/auth/pin";
import { connect, type Db } from "../src/db/client";
import worker from "../src/index";
import { createTestDb, type TestDb } from "./helpers/db";

const PEPPER = "r8-timing-pepper-not-a-secret";
// total, conn, db in milliseconds with one decimal, then the number of statements.
const RPC_SHAPE = /^total;dur=\d+\.\d, conn;dur=\d+\.\d, db;dur=\d+\.\d, q;desc="\d+"$/;
const TOTAL_SHAPE = /^total;dur=\d+\.\d$/;

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
const env = () => ({ OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: PEPPER, ASSETS: { fetch: async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }) } });

beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  await db.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S2', 'Ben Sample', true, 'employee', 'cstore,vape')");
  await setPin(db, "S2", "1357", PEPPER);
});
afterAll(async () => {
  await db?.close();
  await testDb?.drop();
});

const rpc = (name: string, args: unknown[], init: RequestInit = {}) =>
  worker.fetch(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }), ...init }), env());

describe("Server-Timing on /rpc", () => {
  it("a sign-in and a read made with its session: the full shape, and the count of statements is the real one", async () => {
    const login = await rpc("rpcLogin", ["Ben Sample", "1357"]);
    expect(login.headers.get("server-timing")).toMatch(RPC_SHAPE);
    const token = ((await login.json()) as { result: { token: string } }).result.token;
    const read = await rpc("rpcGetStaffDirectory", [token]);
    expect(read.status).toBe(200);
    const header = read.headers.get("server-timing") as string;
    expect(header).toMatch(RPC_SHAPE);
    // the session statement, begin, the handler's one read, commit: the same count the round-trip test pins
    expect(header).toMatch(/q;desc="4"$/);
  });

  it("a refusal, a missing call, a wrong method, a bad body and a call the contract has no handler for all carry it", async () => {
    const answers = [
      await rpc("rpcGetStaffDirectory", ["not-a-token"]), // NOT_LOGGED_IN, 200
      await rpc("rpcNoSuchThing", []), // 404
      await worker.fetch(new Request("https://ops.test/rpc/rpcGetMe", { method: "GET" }), env()), // 405
      await worker.fetch(new Request("https://ops.test/rpc/rpcGetMe", { method: "POST", body: "{not json" }), env()), // 400
    ];
    expect(answers.map((a) => a.status)).toEqual([200, 404, 405, 400]);
    for (const a of answers) expect(a.headers.get("server-timing"), String(a.status)).toMatch(RPC_SHAPE);
  });

  it("a fault (no database configured) carries it too, and the header holds numbers and the four metric names only", async () => {
    const res = await worker.fetch(new Request("https://ops.test/rpc/rpcGetActiveStaffForLogin", { method: "POST", body: JSON.stringify({ args: [] }) }), { PIN_PEPPER: PEPPER });
    expect(res.status).toBe(500);
    const header = res.headers.get("server-timing") as string;
    expect(header).toMatch(RPC_SHAPE);
    // Nothing but the metric names and numbers: no call name, no id, no token, no argument.
    expect(header.replace(/[\d.]+/g, "N")).toBe('total;dur=N, conn;dur=N, db;dur=N, q;desc="N"');
  });

  it("never says which call it was, whatever the call and its arguments were", async () => {
    const res = await rpc("rpcLogin", ["Ben Sample", "1357-secret-ish-argument"]);
    const header = res.headers.get("server-timing") as string;
    expect(header).not.toMatch(/rpc|Ben|1357|Login|secret/i);
  });
});

describe("Server-Timing on what the Worker answers itself", () => {
  it("/health and the app page each carry a plain total (the no-login pages keep the header set their own test pins)", async () => {
    const health = await worker.fetch(new Request("https://ops.test/health"), env());
    expect(health.headers.get("server-timing")).toMatch(TOTAL_SHAPE);
    const page = await worker.fetch(new Request("https://ops.test/"), env());
    expect(page.headers.get("server-timing")).toMatch(TOTAL_SHAPE);
  });

  it("the doors that give one fixed answer to every refusal (/files, /mcp) do not carry it: their tests compare headers byte for byte", async () => {
    for (const path of ["/files/receipt-original/by-ticket/nope", "/files/receipt-original", "/mcp"]) {
      const res = await worker.fetch(new Request(`https://ops.test${path}`, { method: "POST", body: "x" }), env());
      expect(res.headers.has("server-timing"), path).toBe(false);
    }
  });
});
