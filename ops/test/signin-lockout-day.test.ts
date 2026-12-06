// Card R5 (ADR-0034, "Changed (Dec 6, the owner)"): the name lock lasts a day by default. Since card R1 a phone
// that has signed in before is never stopped by it, so it only holds back phones that are not known.
//
// Through the REAL router with a clock the test moves, against a real database. Invented people and PINs. The
// edges: one minute before the day is up, at it, one minute after; the words in hours from an hour left; a
// stored value still wins (60, as the real Sheet holds, and a longer one that the day's housekeeping must not
// cut short); the Staff screen's "locked out" follows the same default.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPin } from "../src/auth/pin";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
import { CONFIG_KEYS } from "../src/lib/config-keys";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

const PEPPER = "r5-test-pepper-not-a-secret";
const MIN = 60_000;
const NOW = new Date("2026-06-10T18:00:00Z");
const at = (minutes: number): Date => new Date(NOW.getTime() + minutes * MIN);
const STRANGER = "203.0.113.77"; // a documentation address

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  owner = await connect(testDb.ownerUrl);
  const staff: Array<[string, string, string, string]> = [
    ["S_001", "Ada Quill", "admin", "1111"],
    ["S_003", "Cleo Marsh", "employee", "3333"],
  ];
  for (const [id, name, role, pin] of staff) {
    await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized, pin_hash) values ($1, $2, true, $3, 'cstore', $4)", [id, name, role, await hashPin(pin, PEPPER)]);
  }
}, 60_000);
afterAll(async () => {
  await db?.close();
  await owner?.close();
  await testDb?.drop();
});
beforeEach(async () => {
  for (const t of ["sessions", "login_failures", "signin_refusals", "device_tokens", "signin_passes", "audit_log", "config"]) await owner.query(`delete from ops.${t}`);
});

const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
async function call(name: string, args: unknown[], now: Date, address: string | null = STRANGER): Promise<any> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: { PIN_PEPPER: PEPPER }, now: () => now, log: () => undefined });
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (address !== null) headers["cf-connecting-ip"] = address;
  return (await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers, body: JSON.stringify({ args }) }))).json();
}
/** A sign-in from a phone that has not signed in before (the Operations page, no device token). */
async function signIn(name: string, pin: string, minutes: number, device: string | null = null): Promise<string> {
  const r = await call("rpcLogin", [name, pin, { deviceToken: device }], at(minutes));
  return r.result?.success === true ? "signed in" : (r.result?.error ?? r.error?.message);
}
/** Five wrong PINs for Cleo's name at minute 0. */
async function lockCleo(): Promise<void> {
  for (let i = 0; i < 5; i++) expect(await signIn("Cleo Marsh", "0000", 0)).toBe("Invalid name or code");
}
const LOCKED = (left: string) => `Too many wrong tries for this name. Try again in ${left}, or ask a manager to let you sign in.`;

describe("the default name lock is a day (1440 minutes)", () => {
  it("the registry's default is 1440; login_max_fails stays 5", () => {
    expect(CONFIG_KEYS.login_lockout_mins.default).toBe("1440");
    expect(CONFIG_KEYS.login_max_fails.default).toBe("5");
  });

  it("five wrong PINs lock the name for a day, said in hours: about 24 hours, then about 1 hour, then minutes", async () => {
    await lockCleo();
    expect(await signIn("Cleo Marsh", "3333", 1)).toBe(LOCKED("about 24 hours")); // 1439 minutes left
    expect(await signIn("Cleo Marsh", "3333", 61)).toBe(LOCKED("about 23 hours")); // 1379 left
    expect(await signIn("Cleo Marsh", "3333", 1380)).toBe(LOCKED("about 1 hour")); // 60 left
    expect(await signIn("Cleo Marsh", "3333", 1381)).toBe(LOCKED("59 minutes"));
    expect(await signIn("Cleo Marsh", "3333", 1439)).toBe(LOCKED("1 minute")); // one minute before the day is up
    expect(await signIn("Cleo Marsh", "3333", 1440)).toBe("signed in"); // at it
  });

  it("one minute after the day: open, and the old failures are gone", async () => {
    await lockCleo();
    expect(await signIn("Cleo Marsh", "3333", 1441)).toBe("signed in");
    expect((await owner.one<{ n: number }>("select count(*)::int as n from ops.login_failures")).n).toBe(0);
  });

  it("the day's housekeeping (rows older than 24 hours) does not end it early: another name's attempt at minute 1439 leaves Cleo locked", async () => {
    await lockCleo();
    expect(await signIn("Nobody Atall", "0000", 1439)).toBe("Invalid name or code"); // runs the housekeeping
    expect((await owner.one<{ n: number }>("select count(*)::int as n from ops.login_failures where name_key = 'cleo marsh'")).n).toBe(5);
    expect(await signIn("Cleo Marsh", "3333", 1439)).toBe(LOCKED("1 minute"));
  });

  it("a phone that has signed in before is never stopped by it", async () => {
    const first = await call("rpcLogin", ["Cleo Marsh", "3333", { deviceToken: null }], at(-10));
    const phone = first.result.deviceToken as string;
    await lockCleo();
    expect(await signIn("Cleo Marsh", "3333", 5)).toBe(LOCKED("about 24 hours"));
    expect(await signIn("Cleo Marsh", "3333", 5, phone)).toBe("signed in");
  });

  it("a value stored in Settings still wins: 60 (the real Sheet's) ends at the hour", async () => {
    await owner.query("insert into ops.config (key, value) values ('login_lockout_mins', '60')");
    await lockCleo();
    expect(await signIn("Cleo Marsh", "3333", 1)).toBe(LOCKED("59 minutes"));
    expect(await signIn("Cleo Marsh", "3333", 59)).toBe(LOCKED("1 minute"));
    expect(await signIn("Cleo Marsh", "3333", 60)).toBe("signed in");
  });

  it("a stored value longer than a day really lasts that long: housekeeping keeps the name's rows for the whole lock", async () => {
    await owner.query("insert into ops.config (key, value) values ('login_lockout_mins', '2880')");
    await lockCleo();
    expect(await signIn("Cleo Marsh", "3333", 1441)).toBe(LOCKED("about 24 hours"));
    expect(await signIn("Cleo Marsh", "3333", 2879)).toBe(LOCKED("1 minute"));
    expect(await signIn("Cleo Marsh", "3333", 2880)).toBe("signed in");
  });

  it("the Staff screen says 'locked out' by the same default: during the day, not after", async () => {
    await lockCleo();
    const staffAt = async (minutes: number) => {
      const token = (await createSession(db, "S_001", Config.fromRows([]), at(minutes))).token;
      const r = await call("rpcGetStaffAdmin", [token], at(minutes), null);
      return r.result.staff.find((s: any) => s.staffId === "S_003").lockedOut;
    };
    expect(await staffAt(120)).toBe(true);
    expect(await staffAt(1439)).toBe(true);
    expect(await staffAt(1440)).toBe(false);
  });
});
