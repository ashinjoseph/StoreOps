// Sign-in that cannot be guessed open or used to lock staff out (card R1; docs/adr/0034-sign-in-limits-and-known-devices.md).
//
// Everything here goes through the REAL router (the merged contract, the real handlers, a real database) with a
// clock the test moves and the address set as Cloudflare sets it (the CF-Connecting-IP header). The people,
// PINs, addresses (RFC 5737 / RFC 3849 documentation ranges) and the pepper are invented.
//
// Order: the three limits at their edges and their hour running out; known phones (a stranger cannot lock them
// out; their own bucket); "Let them sign in" and who may press it; the device token's whole life; attempts at
// the same instant; one answer for unknown, switched-off, no-PIN and wrong-PIN (bytes and timing); the audit
// rows; a 5,000-character name; no address in clear; the page inside Apps Script.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as pinModule from "../src/auth/pin";
import { hashPin } from "../src/auth/pin";
import { addressUnit, ADDRESS_MAX_REFUSALS, ALL_MAX_REFUSALS, AUDIT_PER_ADDRESS, DEVICE_MAX_REFUSALS, DEVICE_TOKENS_PER_PERSON, MAX_NAME_CHARS, WINDOW_MS } from "../src/auth/limits";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

const PEPPER = "r1-test-pepper-not-a-secret";
const ENV = { PIN_PEPPER: PEPPER };
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date("2026-06-10T18:00:00Z");
const at = (minutes: number): Date => new Date(NOW.getTime() + minutes * MIN);

// Documentation addresses only.
const STRANGER = "203.0.113.77";
const STORE_WIFI = "198.51.100.20";
const OTHER = "192.0.2.9";
const V6 = "2001:db8:1:2:3:4:5:6";

type Seed = [id: string, name: string, role: string, active: boolean, pin: string | null];
const STAFF: Seed[] = [
  ["S_001", "Ada Quill", "admin", true, "1111"],
  ["S_002", "Bram Hale", "manager", true, "2222"],
  ["S_003", "Cleo Marsh", "employee", true, "3333"],
  ["S_004", "Dara Vance", "employee", true, null], // no PIN yet
  ["S_005", "Eli Stone", "employee", true, "5555"],
  ["S_006", "Fay Ruiz", "payroll_admin", true, "6666"],
  ["S_007", "Gus Lowe", "employee", false, "7777"], // has left
  ["S_008", "Hana Moss", "manager", true, "8888"],
];
const hashes = new Map<string, string>();

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  owner = await connect(testDb.ownerUrl);
  // Full-strength hashes (100,000 iterations, as hashPin makes them), so the timing test compares like with like.
  for (const s of STAFF) if (s[4]) hashes.set(s[0], await hashPin(s[4], PEPPER));
  for (const s of STAFF) {
    await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized, pin_hash) values ($1, $2, $3, $4, 'cstore', $5)", [s[0], s[1], s[3], s[2], hashes.get(s[0]) ?? null]);
  }
}, 60_000);
afterAll(async () => {
  await db?.close();
  await owner?.close();
  await testDb?.drop();
});
beforeEach(async () => {
  for (const t of ["sessions", "login_failures", "signin_refusals", "device_tokens", "signin_passes", "audit_log", "config"]) await owner.query(`delete from ops.${t}`);
  for (const s of STAFF) await owner.query("update ops.staff set active = $2, role = $3, pin_hash = $4 where staff_id = $1", [s[0], s[3], s[2], hashes.get(s[0]) ?? null]);
  // Card R5: the default name lock is now a day (signin-lockout-day.test.ts). These card R1 tests are about the hour,
  // so they set it as the real Sheet stores it, 60.
  await owner.query("insert into ops.config (key, value) values ('login_lockout_mins', '60')");
});

// ── Calling through the real router ─────────────────────────

const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const router = (now: Date) => createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, now: () => now, log: () => undefined });

interface Answer { status: number; text: string; ok: boolean; result?: any; error?: { message: string } }
async function call(name: string, args: unknown[], now: Date, address: string | null = null): Promise<Answer> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (address !== null) headers["cf-connecting-ip"] = address;
  const res = await router(now)(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers, body: JSON.stringify({ args }) }));
  const text = await res.text();
  return { status: res.status, text, ...(JSON.parse(text) as { ok: boolean; result?: any; error?: { message: string } }) };
}

interface Attempt {
  /** undefined: the page inside Apps Script (two arguments). null: the Operations page with no token yet. */
  device?: string | null;
  address?: string | null;
  now?: Date;
}
/** One sign-in attempt as a page would make it. */
function signIn(name: string, pin: string, a: Attempt = {}): Promise<Answer> {
  const args: unknown[] = a.device === undefined ? [name, pin] : [name, pin, { deviceToken: a.device }];
  return call("rpcLogin", args, a.now ?? NOW, a.address ?? null);
}
const errorOf = async (p: Promise<Answer>): Promise<string> => {
  const r = await p;
  return r.result?.success === true ? "signed in" : (r.result?.error ?? r.error?.message);
};
/** A phone that has signed in before: the device token the page keeps. */
async function knownPhone(name: string, pin: string, now = NOW): Promise<string> {
  const r = await signIn(name, pin, { device: null, now });
  expect(r.result.success).toBe(true);
  expect(r.result.deviceToken).toMatch(/^[0-9a-f]{64}$/);
  return r.result.deviceToken as string;
}
const tokenOf = async (staffId: string, now = NOW) => (await createSession(db, staffId, Config.fromRows([]), now)).token;

const count = async (sql: string, params: unknown[] = []) => (await owner.one<{ n: number }>(sql, params)).n;
const refusals = (bucket: string) => count("select count(*)::int as n from ops.signin_refusals where bucket = $1", [bucket]);
const nameFailures = (key: string) => count("select count(*)::int as n from ops.login_failures where name_key = $1", [key]);
const devicesOf = (staffId: string) => count("select count(*)::int as n from ops.device_tokens where staff_id = $1", [staffId]);
const audits = () => owner.query<{ actor_id: string | null; action: string; target_type: string | null; target_id: string | null; details: string | null }>(
  "select actor_id, action, target_type, target_id, details from ops.audit_log order by seq",
);

const REFUSED = "Invalid name or code";
const REFUSED_BYTES = '{"ok":true,"result":{"success":false,"error":"Invalid name or code"}}';
// Card R5: an hour or more left is said in whole hours, rounded up ("about 1 hour").
const NAME_LOCKED = (n: number) =>
  `Too many wrong tries for this name. Try again in ${n < 60 ? `${n} minute${n === 1 ? "" : "s"}` : `about ${Math.ceil(n / 60)} hour${Math.ceil(n / 60) === 1 ? "" : "s"}`}, or ask a manager to let you sign in.`;
const ADDRESS_LOCKED = (n: number) => `Too many wrong tries from this network. Try again in ${n} minute${n === 1 ? "" : "s"}, or ask a manager to let you sign in.`;
const ALL_PAUSED = (n: number) =>
  `Sign-in on new phones is paused for ${n} minute${n === 1 ? "" : "s"}: there have been too many wrong tries. A phone that has signed in here before still works, or ask a manager to let you sign in.`;
const PHONE_WAITS = (n: number) => `Too many wrong tries on this phone. Try again in ${n} minute${n === 1 ? "" : "s"}, or ask a manager to let you sign in.`;

/** Put `n` refusals in a bucket's current window directly (the owner role), as `n` real ones would leave it. */
async function preload(bucket: "all" | "address", n: number, windowStart: Date, address?: string): Promise<void> {
  // The key is computed by the app itself: one real refusal first, then copies of its row.
  await signIn(`Preload ${bucket} 0`, "0000", { now: windowStart, ...(address ? { address } : {}) });
  const row = await owner.one<{ bucket_key: Uint8Array }>("select bucket_key from ops.signin_refusals where bucket = $1 limit 1", [bucket]);
  for (let i = 1; i < n; i++) {
    await owner.query("insert into ops.signin_refusals (bucket, bucket_key, window_start, refused_at) values ($1, $2, $3, $3)", [bucket, row.bucket_key, windowStart]);
  }
  await owner.query("delete from ops.login_failures");
  expect(await refusals(bucket)).toBe(n);
}

// ── 1. The name: 5 refusals an hour, as before ─────────────

describe("the name limit (5 within an hour of the first refusal), from a phone that is not known", () => {
  it("4 refusals: the right PIN still signs in; 5: the 6th attempt is refused with the new words, even with the right PIN; then the hour runs out", async () => {
    for (let i = 0; i < 4; i++) expect(await errorOf(signIn("Cleo Marsh", "0000", { now: at(i), address: STRANGER }))).toBe(REFUSED);
    expect(await nameFailures("cleo marsh")).toBe(4);
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(4), address: STORE_WIFI }))).toBe("signed in"); // after 4: open, and the count is cleared
    expect(await nameFailures("cleo marsh")).toBe(0);
    for (let i = 0; i < 5; i++) expect(await errorOf(signIn("Cleo Marsh", "0000", { now: at(10 + i), address: STRANGER }))).toBe(REFUSED);
    // The 6th: locked. First refusal at minute 10, so at minute 20 there are 50 minutes left.
    const locked = await signIn("Cleo Marsh", "3333", { now: at(20), address: STORE_WIFI });
    expect(locked.text).toBe(JSON.stringify({ ok: true, result: { success: false, error: NAME_LOCKED(50) } }));
    expect(await nameFailures("cleo marsh")).toBe(5); // a stopped attempt is not counted again
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(69.5) }))).toBe(NAME_LOCKED(1));
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(70) }))).toBe("signed in");
  });

  it("a different person is not touched by a name's lock; an unknown name locks like a real one (so the lock tells nothing)", async () => {
    for (let i = 0; i < 5; i++) await signIn("Nobody Atall", "1234", { now: at(i) });
    for (let i = 0; i < 5; i++) await signIn("Cleo Marsh", "1234", { now: at(i) });
    expect(await errorOf(signIn("nobody atall", "1234", { now: at(6) }))).toBe(NAME_LOCKED(54));
    expect(await errorOf(signIn("Cleo Marsh", "1234", { now: at(6) }))).toBe(NAME_LOCKED(54));
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(6) }))).toBe("signed in");
  });
});

// ── 2. The address: 20 an hour ─────────────────────────────

describe("the address limit (20 refusals within an hour from one address, across all names)", () => {
  it("19 refusals: the right PIN signs in from it; the 20th is still a guess; the 21st is refused in words, for anyone; another address is free; the hour runs out", async () => {
    // Different names each time, so no name locks first.
    for (let i = 0; i < 19; i++) expect(await errorOf(signIn(`Guess ${i}`, "0000", { now: at(i), address: STRANGER }))).toBe(REFUSED);
    expect(await refusals("address")).toBe(19);
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(19), address: STRANGER }))).toBe("signed in");
    expect(await errorOf(signIn("Guess 19", "0000", { now: at(20), address: STRANGER }))).toBe(REFUSED); // the 20th refusal
    expect(await refusals("address")).toBe(20);
    const stopped = await signIn("Eli Stone", "5555", { now: at(21), address: STRANGER }); // the 21st attempt
    expect(stopped.text).toBe(JSON.stringify({ ok: true, result: { success: false, error: ADDRESS_LOCKED(39) } }));
    expect(await errorOf(signIn("Guess 20", "0000", { now: at(22), address: STRANGER }))).toBe(ADDRESS_LOCKED(38));
    expect(await refusals("address")).toBe(20); // stopped attempts are not counted
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(22), address: OTHER }))).toBe("signed in");
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(59.9), address: STRANGER }))).toBe(ADDRESS_LOCKED(1));
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(60), address: STRANGER }))).toBe("signed in"); // a new window
    expect(await errorOf(signIn("Guess 21", "0000", { now: at(61), address: STRANGER }))).toBe(REFUSED);
  });

  it("an IPv6 address counts as its /64: stepping through one line's addresses does not help", async () => {
    expect(addressUnit(V6)).toBe("2001:db8:1:2::/64");
    expect(addressUnit("2001:0db8:0001:0002:ffff::1")).toBe("2001:db8:1:2::/64");
    expect(addressUnit("[2001:db8:1:2::9]")).toBe("2001:db8:1:2::/64");
    expect(addressUnit("2001:db8:1:3::9")).toBe("2001:db8:1:3::/64");
    expect(addressUnit(STRANGER)).toBe(STRANGER);
    expect(addressUnit("")).toBeNull();
    expect(addressUnit(null)).toBeNull();
    for (let i = 0; i < ADDRESS_MAX_REFUSALS; i++) await signIn(`V6 guess ${i}`, "0000", { now: at(i), address: `2001:db8:1:2::${(i + 1).toString(16)}` });
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(30), address: "2001:db8:1:2:aaaa::1" }))).toBe(ADDRESS_LOCKED(30));
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(30), address: "2001:db8:1:3::1" }))).toBe("signed in");
  });

  it("with no address (a local run, a test) the address limit is skipped: 25 refusals, none stopped by it", async () => {
    const said: string[] = [];
    for (let i = 0; i < 25; i++) said.push(await errorOf(signIn(`Local ${i}`, "0000", { now: at(i) })));
    expect(said).toEqual(Array(25).fill(REFUSED));
    expect(await refusals("address")).toBe(0);
    expect(await refusals("all")).toBe(25);
  });
});

// ── 3. Overall: 200 an hour ────────────────────────────────

describe("the overall limit (200 refusals within an hour, across everything)", () => {
  it("199: a new phone still signs in; the 200th refusal is still a guess; then every new phone is refused in words while a known phone carries on; the hour runs out", async () => {
    const cleosPhone = await knownPhone("Cleo Marsh", "3333", at(-5));
    await preload("all", 198, at(0));
    expect(await errorOf(signIn("Guess 198", "0000", { now: at(5), address: OTHER }))).toBe(REFUSED); // the 199th refusal
    expect(await refusals("all")).toBe(199);
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(6), address: STORE_WIFI }))).toBe("signed in"); // 199 < 200
    expect(await errorOf(signIn("Guess 199", "0000", { now: at(7), address: V6 }))).toBe(REFUSED); // the 200th
    expect(await refusals("all")).toBe(200);
    const paused = await signIn("Eli Stone", "5555", { now: at(10), address: STORE_WIFI, device: null }); // the 201st attempt
    expect(paused.text).toBe(JSON.stringify({ ok: true, result: { success: false, error: ALL_PAUSED(50) } }));
    expect(await errorOf(signIn("Guess 200", "0000", { now: at(10) }))).toBe(ALL_PAUSED(50));
    expect(await refusals("all")).toBe(200);
    // Cleo's phone has signed in before: it is not stopped.
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(11), address: STORE_WIFI, device: cleosPhone }))).toBe("signed in");
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(59), address: STORE_WIFI }))).toBe(ALL_PAUSED(1));
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(60), address: STORE_WIFI }))).toBe("signed in");
  });

  it("the overall bucket is filled by real refusals too: the rows the preload copies are the rows refusals write", async () => {
    await signIn("Real one", "0000", { now: at(0), address: STRANGER });
    await signIn("Real two", "0000", { now: at(1), address: OTHER });
    const rows = await owner.query<{ window_start: Date; refused_at: Date; k: number }>("select window_start, refused_at, octet_length(bucket_key) as k from ops.signin_refusals where bucket = 'all' order by refusal_id");
    expect(rows.map((r) => [r.window_start.toISOString(), r.refused_at.toISOString(), r.k])).toEqual([
      [at(0).toISOString(), at(0).toISOString(), 0],
      [at(0).toISOString(), at(1).toISOString(), 0],
    ]);
  });

  it("a refusal a moment before its window's start (two Workers' clocks) is counted, never an error", async () => {
    await signIn("Clock one", "0000", { now: at(1), address: STRANGER });
    const r = await signIn("Clock two", "0000", { now: new Date(at(1).getTime() - 2000), address: STRANGER });
    expect(r.text).toBe(REFUSED_BYTES);
    expect([await refusals("all"), await refusals("address")]).toEqual([2, 2]);
  });

  it("the numbers are the card's", () => {
    expect([ADDRESS_MAX_REFUSALS, ALL_MAX_REFUSALS, DEVICE_MAX_REFUSALS, AUDIT_PER_ADDRESS, DEVICE_TOKENS_PER_PERSON, MAX_NAME_CHARS, WINDOW_MS]).toEqual([20, 200, 10, 30, 5, 100, 60 * MIN]);
  });
});

// ── 4. Known phones ────────────────────────────────────────

describe("a person's own phone cannot be locked out by a stranger", () => {
  it("a stranger locks Cleo's name; her known phone still signs in, and the name, address and overall counts are not touched by it", async () => {
    const phone = await knownPhone("Cleo Marsh", "3333", at(-60));
    for (let i = 0; i < 5; i++) await signIn("Cleo Marsh", "0000", { now: at(i), address: STRANGER });
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(6), address: STRANGER }))).toBe(NAME_LOCKED(54));
    const before = { name: await nameFailures("cleo marsh"), address: await refusals("address"), all: await refusals("all") };
    const r = await signIn("Cleo Marsh", "3333", { now: at(7), address: STORE_WIFI, device: phone });
    expect(r.result.success).toBe(true);
    expect(r.result.deviceToken).toBe(phone); // the same token: the phone keeps it
    // A right PIN from a known phone clears the name's count (as any right PIN does) and nothing else.
    expect(await nameFailures("cleo marsh")).toBe(0);
    expect({ address: await refusals("address"), all: await refusals("all") }).toEqual({ address: before.address, all: before.all });
  });

  it("the same, with the address and overall limits full: the known phone signs in", async () => {
    const phone = await knownPhone("Cleo Marsh", "3333", at(-60));
    await preload("address", 20, at(0), STORE_WIFI);
    for (let i = await refusals("all"); i < 200; i++) await owner.query("insert into ops.signin_refusals (bucket, bucket_key, window_start, refused_at) values ('all', '', $1, $1)", [at(0)]);
    for (let i = 0; i < 5; i++) await owner.query("insert into ops.login_failures (name_key, failed_at) values ('cleo marsh', $1)", [at(i)]);
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(10), address: STORE_WIFI }))).toBe(ALL_PAUSED(50));
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(10), address: STORE_WIFI, device: phone }))).toBe("signed in");
  });

  it("a wrong PIN from a known phone counts for that phone only: 10 an hour, then that phone waits; the right PIN clears only that phone's count", async () => {
    const phone = await knownPhone("Cleo Marsh", "3333", at(-60));
    const other = await knownPhone("Cleo Marsh", "3333", at(-59));
    for (let i = 0; i < 9; i++) expect(await errorOf(signIn("Cleo Marsh", "0000", { now: at(i), device: phone }))).toBe(REFUSED);
    expect(await nameFailures("cleo marsh")).toBe(0);
    expect(await refusals("all")).toBe(0);
    expect(await refusals("device")).toBe(9);
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(9), device: phone }))).toBe("signed in"); // after 9: open; clears this phone
    expect(await refusals("device")).toBe(0);
    for (let i = 0; i < DEVICE_MAX_REFUSALS; i++) await signIn("Cleo Marsh", "0000", { now: at(10 + i), device: phone });
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(20), device: phone }))).toBe(PHONE_WAITS(50));
    // Her other phone is not held back by this one's count, and a wrong PIN there counts there.
    await signIn("Cleo Marsh", "0000", { now: at(21), device: other });
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(22), device: other }))).toBe("signed in");
    expect(await refusals("device")).toBe(DEVICE_MAX_REFUSALS); // only the first phone's count is left
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(70), device: phone }))).toBe("signed in");
  });
});

// ── 5. Let them sign in ────────────────────────────────────

describe("'Let them sign in': a new phone during an attack, once", () => {
  it("Cleo's new phone is refused during the lock; a manager presses the button; it gets in, once", async () => {
    for (let i = 0; i < 5; i++) await signIn("Cleo Marsh", "0000", { now: at(i), address: STRANGER });
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(6), address: STORE_WIFI, device: null }))).toBe(NAME_LOCKED(54));
    const bram = await tokenOf("S_002", at(6));
    const pressed = await call("rpcAllowSignIn", [bram, { staffId: "S_003" }], at(7));
    expect(pressed.result).toEqual({ staffId: "S_003", name: "Cleo Marsh", until: at(22).toISOString() });
    // The stranger types a wrong PIN first: the pass is used up by that attempt (and it is counted).
    expect(await errorOf(signIn("Cleo Marsh", "0000", { now: at(8), address: STRANGER }))).toBe(REFUSED);
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(8), address: STORE_WIFI, device: null }))).toBe(NAME_LOCKED(52));
    // Pressed again; this time Cleo is first.
    await call("rpcAllowSignIn", [bram, { staffId: "S_003" }], at(9));
    const inside = await signIn("Cleo Marsh", "3333", { now: at(10), address: STORE_WIFI, device: null });
    expect(inside.result.success).toBe(true);
    expect(inside.result.deviceToken).toMatch(/^[0-9a-f]{64}$/); // and now it is a known phone
    expect(await owner.one<{ n: number }>("select count(*)::int as n from ops.signin_passes")).toEqual({ n: 0 });
    const rows = await audits();
    expect(rows.filter((r) => r.action === "login.allow")).toEqual([
      { actor_id: "S_002", action: "login.allow", target_type: "staff", target_id: "S_003", details: "next sign-in within 15 minutes skips the limits, once" },
      { actor_id: "S_002", action: "login.allow", target_type: "staff", target_id: "S_003", details: "next sign-in within 15 minutes skips the limits, once" },
    ]);
    expect(rows.at(-1)).toEqual({ actor_id: "S_003", action: "login.success", target_type: "staff", target_id: "S_003", details: "session created (let in by a manager)" });
    expect(JSON.stringify(rows)).not.toContain("3333");
  });

  it("the pass also gets past a full address and a paused store, and lasts 15 minutes", async () => {
    await preload("all", 200, at(0));
    const ada = await tokenOf("S_001", at(1));
    await call("rpcAllowSignIn", [ada, { staffId: "S_005" }], at(1));
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(16), address: STORE_WIFI }))).toBe(ALL_PAUSED(44)); // 15 minutes are over
    await call("rpcAllowSignIn", [ada, { staffId: "S_005" }], at(20));
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(34), address: STORE_WIFI }))).toBe("signed in");
  });

  it("who may press it: an admin for anyone; a manager for an employee only; nobody else; never for a switched-off person", async () => {
    const press = async (who: string, target: string) => {
      const r = await call("rpcAllowSignIn", [await tokenOf(who), { staffId: target }], NOW);
      return r.ok ? "allowed" : (r.error?.message as string);
    };
    expect(await press("S_001", "S_008")).toBe("allowed"); // admin -> manager
    expect(await press("S_001", "S_001")).toBe("allowed"); // admin -> self
    expect(await press("S_001", "S_006")).toBe("allowed"); // admin -> payroll admin
    expect(await press("S_002", "S_003")).toBe("allowed"); // manager -> employee
    expect(await press("S_002", "S_001")).toBe("A manager can let an employee sign in only: ask an admin.");
    expect(await press("S_002", "S_008")).toBe("A manager can let an employee sign in only: ask an admin.");
    expect(await press("S_002", "S_002")).toBe("A manager can let an employee sign in only: ask an admin.");
    expect(await press("S_002", "S_006")).toBe("A manager can let an employee sign in only: ask an admin.");
    expect(await press("S_003", "S_005")).toBe("FORBIDDEN: requires admin or manager, got employee");
    expect(await press("S_006", "S_005")).toBe("FORBIDDEN: requires admin or manager, got payroll_admin");
    expect(await press("S_001", "S_007")).toBe("Gus Lowe is switched off: switch them on first.");
    expect(await press("S_001", "S_999")).toBe("Staff not found: S_999");
    expect((await call("rpcAllowSignIn", ["not-a-token", { staffId: "S_003" }], NOW)).error?.message).toBe("NOT_LOGGED_IN");
    // Only the allowed presses left a pass and an audit row.
    expect(await count("select count(*)::int as n from ops.signin_passes")).toBe(4);
    expect((await audits()).map((r) => `${r.actor_id}>${r.target_id}`)).toEqual(["S_001>S_008", "S_001>S_001", "S_001>S_006", "S_002>S_003"]);
  });
});

// ── 6. The device token's life ─────────────────────────────

describe("the device token", () => {
  it("is issued only to the Operations page; the page inside Apps Script gets the old answer, and no token is kept for it", async () => {
    const old = await signIn("Eli Stone", "5555");
    expect(Object.keys(old.result).sort()).toEqual(["companiesAuthorized", "name", "role", "staffId", "success", "token"]);
    expect(await devicesOf("S_005")).toBe(0);
    const ops = await signIn("Eli Stone", "5555", { device: null });
    expect(Object.keys(ops.result).sort()).toEqual(["companiesAuthorized", "deviceToken", "name", "role", "staffId", "success", "token"]);
    expect(await devicesOf("S_005")).toBe(1);
    // Only its SHA-256 is stored.
    const stored = await owner.one<{ token_hash: Uint8Array; created_at: Date; last_used_at: Date }>("select token_hash, created_at, last_used_at from ops.device_tokens");
    expect(Buffer.from(stored.token_hash).toString("hex")).toBe(Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ops.result.deviceToken))).toString("hex"));
    expect(JSON.stringify(await owner.query("select * from ops.device_tokens"))).not.toContain(ops.result.deviceToken);
    expect(stored.created_at.toISOString()).toBe(NOW.toISOString());
  });

  it("at most 5 per person: a sixth new phone drops the least recently used", async () => {
    const tokens: string[] = [];
    for (let i = 0; i < 6; i++) tokens.push(await knownPhone("Eli Stone", "5555", at(i)));
    expect(new Set(tokens).size).toBe(6);
    expect(await devicesOf("S_005")).toBe(5);
    // The first is gone: it is a new phone again (a stranger's lock now stops it); the second still works.
    for (let i = 0; i < 5; i++) await signIn("Eli Stone", "0000", { now: at(10 + i), address: STRANGER });
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(20), device: tokens[0] }))).toBe(NAME_LOCKED(50));
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(20), device: tokens[1] }))).toBe("signed in");
  });

  it("is dropped when the PIN is set or reset", async () => {
    const phone = await knownPhone("Cleo Marsh", "3333");
    const ada = await tokenOf("S_001");
    expect((await call("rpcSetStaffPin", [ada, { staffId: "S_003", pin: "3434" }], at(1))).ok).toBe(true);
    expect(await devicesOf("S_003")).toBe(0);
    for (let i = 0; i < 5; i++) await signIn("Cleo Marsh", "0000", { now: at(2 + i), address: STRANGER });
    expect(await errorOf(signIn("Cleo Marsh", "3434", { now: at(8), device: phone }))).toBe(NAME_LOCKED(54));
  });

  it("is dropped when the person is switched off (and a pass with it)", async () => {
    await knownPhone("Cleo Marsh", "3333");
    const ada = await tokenOf("S_001");
    await call("rpcAllowSignIn", [ada, { staffId: "S_003" }], at(1));
    const r = await call("rpcUpdateStaff", [ada, { staffId: "S_003", name: "Cleo Marsh", role: "employee", companies: ["cstore"], hourlyRate: "", startDate: "", email: "", notes: "", active: false, reason: "has left" }], at(2));
    expect(r.ok).toBe(true);
    expect(await devicesOf("S_003")).toBe(0);
    expect(await count("select count(*)::int as n from ops.signin_passes")).toBe(0);
  });

  it("dies after 180 days unused; each use starts the 180 days again", async () => {
    const phone = await knownPhone("Cleo Marsh", "3333");
    const lock = async (from: Date) => {
      await owner.query("delete from ops.login_failures");
      for (let i = 0; i < 5; i++) await owner.query("insert into ops.login_failures (name_key, failed_at) values ('cleo marsh', $1)", [new Date(from.getTime() + i * MIN)]);
    };
    // Each time, a stranger has locked the name six minutes before, so only a known phone gets in.
    const t1 = new Date(NOW.getTime() + 179 * DAY); // 179 days unused
    await lock(new Date(t1.getTime() - 6 * MIN));
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: t1, device: phone }))).toBe("signed in");
    const t2 = new Date(t1.getTime() + 180 * DAY - MIN); // a minute short of 180 days since that use
    await lock(new Date(t2.getTime() - 6 * MIN));
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: t2, device: phone }))).toBe("signed in");
    const t3 = new Date(t2.getTime() + 180 * DAY + MIN); // past 180 days unused
    await lock(new Date(t3.getTime() - 6 * MIN));
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: t3, device: phone }))).toBe(NAME_LOCKED(54));
    expect(await devicesOf("S_003")).toBe(0); // removed by the sign-in itself
  });

  it("a token of person A offered for person B is worthless", async () => {
    const elisPhone = await knownPhone("Eli Stone", "5555");
    for (let i = 0; i < 5; i++) await signIn("Cleo Marsh", "0000", { now: at(i), address: STRANGER });
    expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(6), device: elisPhone }))).toBe(NAME_LOCKED(54));
    expect(await errorOf(signIn("Eli Stone", "5555", { now: at(6), device: elisPhone }))).toBe("signed in");
  });

  it("a made-up token is worthless and costs nothing extra: the same answer, the same rows and one PIN check, as no token", async () => {
    const spy = vi.spyOn(pinModule, "verifyPin");
    try {
      for (let i = 0; i < 5; i++) await signIn("Cleo Marsh", "0000", { now: at(i), address: STRANGER });
      const snapshot = async () => JSON.stringify(await owner.query("select bucket, window_start, refused_at from ops.signin_refusals order by refusal_id"));
      spy.mockClear();
      const none = await signIn("Eli Stone", "0000", { now: at(6), address: OTHER });
      expect(spy).toHaveBeenCalledTimes(1);
      const afterNone = await snapshot();
      await owner.query("delete from ops.signin_refusals where refused_at = $1", [at(6)]);
      await owner.query("delete from ops.login_failures where name_key = 'eli stone'");
      spy.mockClear();
      const madeUp = await signIn("Eli Stone", "0000", { now: at(6), address: OTHER, device: "f".repeat(64) });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(madeUp.text).toBe(none.text);
      expect(await snapshot()).toBe(afterNone);
      for (const junk of ["", "x", "F".repeat(64), "f".repeat(65), 12, { a: 1 }, null]) {
        expect(await errorOf(signIn("Cleo Marsh", "3333", { now: at(7), device: junk as never }))).toBe(NAME_LOCKED(53));
      }
    } finally {
      spy.mockRestore();
    }
  });
});

// ── 7. At the same instant ─────────────────────────────────

describe("attempts at the same instant", () => {
  it("twelve wrong attempts at once, on twelve connections, from one address: counted exactly twelve in every bucket", async () => {
    const said = await Promise.all(Array.from({ length: 12 }, (_, i) => errorOf(signIn(`Burst ${i}`, "0000", { now: at(0), address: STRANGER }))));
    expect(said).toEqual(Array(12).fill(REFUSED));
    expect([await refusals("address"), await refusals("all"), await count("select count(*)::int as n from ops.login_failures")]).toEqual([12, 12, 12]);
  });

  it("twelve at once at the address edge (15 already): exactly 5 get a guess, 7 are stopped", async () => {
    for (let i = 0; i < 15; i++) await signIn(`Before ${i}`, "0000", { now: at(0), address: STRANGER });
    const said = await Promise.all(Array.from({ length: 12 }, (_, i) => errorOf(signIn(`Edge ${i}`, "0000", { now: at(1), address: STRANGER }))));
    expect(said.filter((s) => s === REFUSED).length).toBe(5);
    expect(said.filter((s) => s === ADDRESS_LOCKED(59)).length).toBe(7);
    expect(await refusals("address")).toBe(20);
  });

  it("twelve at once for one name: exactly 5 get a guess", async () => {
    const said = await Promise.all(Array.from({ length: 12 }, () => errorOf(signIn("Cleo Marsh", "0000", { now: at(0) }))));
    expect(said.filter((s) => s === REFUSED).length).toBe(5);
    expect(said.filter((s) => s === NAME_LOCKED(60)).length).toBe(7);
    expect(await nameFailures("cleo marsh")).toBe(5);
  });
});

// ── 8. One answer ──────────────────────────────────────────

describe("nothing tells a wrong name, a switched-off person, a person with no PIN and a wrong PIN apart", () => {
  const CASES: Array<[string, string, string]> = [
    ["unknown name", "Nobody Atall", "1234"],
    ["switched off, wrong PIN", "Gus Lowe", "1234"],
    ["no PIN", "Dara Vance", "1234"],
    ["wrong PIN", "Cleo Marsh", "1234"],
  ];

  it("the same bytes, and each counted once in the name, address and overall buckets", async () => {
    for (const [label, name, pin] of CASES) {
      await owner.query("delete from ops.login_failures");
      await owner.query("delete from ops.signin_refusals");
      const r = await signIn(name, pin, { address: STRANGER, device: null });
      expect(r.text, label).toBe(REFUSED_BYTES);
      expect(r.status).toBe(200);
      expect([await count("select count(*)::int as n from ops.login_failures"), await refusals("address"), await refusals("all")], label).toEqual([1, 1, 1]);
    }
  });

  it("the same lock after five (a switched-off name locks like any other)", async () => {
    for (const [label, name] of CASES) {
      for (let i = 0; i < 5; i++) await signIn(name, "1234", { now: at(i) });
      expect(await errorOf(signIn(name, "1234", { now: at(10) })), label).toBe(NAME_LOCKED(50));
    }
  });

  it("a switched-off person who types the RIGHT PIN is told so (they have proved who they are), and it is not counted", async () => {
    const r = await signIn("Gus Lowe", "7777", { address: STRANGER, device: null });
    expect(r.text).toBe(JSON.stringify({ ok: true, result: { success: false, error: "This account is switched off: ask a manager." } }));
    expect([await nameFailures("gus lowe"), await refusals("address"), await refusals("all")]).toEqual([0, 0, 0]);
    expect(await devicesOf("S_007")).toBe(0);
    expect(await count("select count(*)::int as n from ops.sessions")).toBe(0);
  });

  it("the same cost: one PIN check each, and their times fall in one band", async () => {
    await owner.query("insert into ops.config (key, value) values ('login_max_fails', '1000')");
    const spy = vi.spyOn(pinModule, "verifyPin");
    try {
      for (const [label, name, pin] of CASES) {
        spy.mockClear();
        await signIn(name, pin);
        expect(spy, label).toHaveBeenCalledTimes(1);
      }
    } finally {
      spy.mockRestore();
    }
    // Measured: twelve rounds, the four kinds interleaved, wall time through the router; the lower quartile of each.
    // The lower quartile, not the median: on a shared machine noise only ever ADDS time (a pause, a busy neighbour),
    // so the fast end of each kind's times is the honest one. With eight rounds and the median, CI once measured a
    // band of 1.52 against the limit of 1.5 (Dec 10) on code that measures 1.1 here; a kind that skipped its PIN
    // check would be about five times faster at either end, and the spy above fails first in any case.
    const times = new Map<string, number[]>(CASES.map(([l]) => [l, []]));
    for (let round = 0; round < 12; round++) {
      for (const [label, name, pin] of CASES) {
        const t0 = performance.now();
        await signIn(name, pin, { now: at(round) });
        times.get(label)!.push(performance.now() - t0);
      }
    }
    const lowerQuartile = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 4)] as number;
    const medians = CASES.map(([l]) => lowerQuartile(times.get(l)!));
    const band = Math.max(...medians) / Math.min(...medians);
    console.log(`R1 timing, lower quartile of 12 (ms): ${CASES.map(([l], i) => `${l} ${medians[i]!.toFixed(1)}`).join(", ")}; band ${band.toFixed(2)}`);
    expect(band).toBeLessThan(1.5);
  });
});

// ── 9. The audit log ───────────────────────────────────────

describe("the audit log never holds what was typed", () => {
  it("a refused attempt holds the person's id, or 'unknown name' and a short keyed hash that groups repeats", async () => {
    const typed = ["482913", "Secret Typed Words", "482913", "Cleo Marsh", "Gus Lowe"];
    for (const [i, name] of typed.entries()) await signIn(name, "0000", { now: at(i), address: STRANGER });
    const rows = await audits();
    expect(rows.map((r) => [r.target_id, r.details?.replace(/#[0-9a-f]{12}$/, "#h")])).toEqual([
      ["unknown name", "unknown_name #h"],
      ["unknown name", "unknown_name #h"],
      ["unknown name", "unknown_name #h"],
      ["S_003", "wrong_code"],
      ["S_007", "inactive, wrong_code"],
    ]);
    expect(rows[0]!.details).toBe(rows[2]!.details); // the same name, the same hash
    expect(rows[0]!.details).not.toBe(rows[1]!.details);
    const everything = JSON.stringify(await owner.query("select * from ops.audit_log")) + JSON.stringify(await owner.query("select * from ops.signin_refusals"));
    for (const t of ["482913", "Secret Typed", "secret typed"]) expect(everything).not.toContain(t);
    // Stopped attempts too.
    for (let i = 0; i < 5; i++) await signIn("Another Secret", "0000", { now: at(10 + i) });
    await signIn("Another Secret", "0000", { now: at(16) });
    const last = (await audits()).at(-1)!;
    expect(last.target_id).toBe("unknown name");
    expect(last.details).toMatch(/^rate_limited: name, 54min #[0-9a-f]{12}$/);
    expect(JSON.stringify(await audits()).toLowerCase()).not.toContain("another secret");
  });

  it("at most 30 refused attempts an hour from one address are written; then one row says the rest were not; another address and the next hour are written again", async () => {
    for (let i = 0; i < 40; i++) await signIn(`Flood ${i % 20}`, "0000", { now: at(i), address: STRANGER }); // the last 20 are stopped by the address limit: refused too
    let rows = await audits();
    expect(rows.length).toBe(AUDIT_PER_ADDRESS + 1);
    expect(rows.slice(0, 30).every((r) => r.action === "login.fail" && r.target_type === "staff")).toBe(true);
    expect(rows.slice(20, 30).every((r) => r.details?.startsWith("rate_limited: address"))).toBe(true);
    expect(rows[30]).toEqual({ actor_id: "SYSTEM", action: "login.fail", target_type: "address", target_id: null, details: "more refused attempts from this address were not recorded" });
    await signIn("Flood x", "0000", { now: at(41), address: OTHER });
    expect((await audits()).length).toBe(32);
    await signIn("Flood y", "0000", { now: at(60), address: STRANGER });
    rows = await audits();
    expect(rows.length).toBe(33);
    expect(rows.at(-1)!.target_id).toBe("unknown name");
  });
});

// ── 10. A very long name ───────────────────────────────────

describe("a name longer than 100 characters", () => {
  it("5,000 characters: refused with the usual answer before any database work or PIN check", async () => {
    const spy = vi.spyOn(pinModule, "verifyPin");
    try {
      const r = await signIn("A".repeat(5000), "1234", { address: STRANGER, device: null });
      expect(r.text).toBe(REFUSED_BYTES);
      expect(spy).not.toHaveBeenCalled();
      const r100 = await signIn("B".repeat(100), "1234", { address: STRANGER });
      expect(r100.text).toBe(REFUSED_BYTES);
      expect(spy).toHaveBeenCalledTimes(1); // exactly 100 is still checked (and counted)
    } finally {
      spy.mockRestore();
    }
    expect([await count("select count(*)::int as n from ops.audit_log"), await refusals("all"), await count("select count(*)::int as n from ops.login_failures")]).toEqual([1, 1, 1]);
  });
});

// ── 11. No address in clear ────────────────────────────────

describe("an address is never stored in clear", () => {
  it("after a run from four addresses, no table holds any of them, in any form", async () => {
    const phone = await knownPhone("Cleo Marsh", "3333");
    for (const address of [STRANGER, STORE_WIFI, OTHER, V6]) {
      for (let i = 0; i < 3; i++) await signIn(`Scan ${i}`, "0000", { now: at(i), address });
      await signIn("Cleo Marsh", "3333", { now: at(5), address, device: phone });
      await signIn("Cleo Marsh", "0000", { now: at(6), address, device: phone });
    }
    const tables = await owner.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'ops' and table_type = 'BASE TABLE'");
    let dump = "";
    for (const t of tables) dump += JSON.stringify(await owner.query(`select * from ops."${t.table_name}"`));
    // Also the bytea columns as hex and as text.
    dump += JSON.stringify(await owner.query("select encode(bucket_key, 'escape') as e, encode(bucket_key, 'hex') as h from ops.signin_refusals"));
    for (const needle of [STRANGER, STORE_WIFI, OTHER, V6, "203.0.113", "198.51.100", "2001:db8", Buffer.from(STRANGER).toString("hex")]) expect(dump).not.toContain(needle);
    expect(await refusals("address")).toBe(12);
  });
});
