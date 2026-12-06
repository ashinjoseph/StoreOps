// Port of Auth.login_ and Auth.logout_ (src/Auth.gs:44-140, 191-227), with the sign-in limits of card R1
// (docs/adr/0034-sign-in-limits-and-known-devices.md; the numbers and their reasons are in limits.ts).
//
// Same success answer to the page as the old app, plus `deviceToken` when the Operations page asked for one
// (it sends an options object as a third argument; the page inside Apps Script never does). The deliberate
// differences, each marked "DIFFERENCE" below:
//   1. failed attempts are rows in ops.login_failures, not script properties;
//   2. the PIN is checked with verifyPin against staff.pin_hash (no plain-text code);
//   3. a wrong name, a wrong PIN, a switched-off person and a person with no PIN get the same answer at the
//      same cost (one verifyPin each) and are counted the same way; a switched-off person who typed the RIGHT
//      PIN is told so (they have proved who they are) and is not counted;
//   4. (Postgres text cannot hold a NUL character) a NUL in a typed name is shown as U+FFFD in the failure key;
//      it still matches nobody;
//   5. three more limits (per address, overall, per known phone), a one-time pass a manager can give, and
//      new words for each limit;
//   6. the audit log never holds the typed name of a refused attempt: the matched person's id, or "unknown
//      name" and a short keyed hash of what was typed; at most AUDIT_PER_ADDRESS refused attempts an hour
//      from one address are written;
//   7. a name longer than MAX_NAME_CHARS is refused before any database work.
// Nothing here reads the clock or the environment: config, pepper, address and time come in.
import type { Db } from "../db/client";
import * as audit from "../lib/audit";
import type { Config } from "../lib/config";
import { issueDevice, knownDevice, touchDevice, wellFormed } from "./devices";
import {
  addRefusal,
  addressUnit,
  ADDRESS_MAX_REFUSALS,
  ALL_KEY,
  ALL_MAX_REFUSALS,
  AUDIT_PER_ADDRESS,
  blockedFor,
  bucketState,
  clearBucket,
  DEVICE_MAX_REFUSALS,
  hex,
  housekeeping,
  keyedHash,
  lockBucket,
  MAX_NAME_CHARS,
  MESSAGES,
  NAME_HASH_HEX,
  NAME_MAX_REFUSALS,
  NAME_WINDOW_MINUTES,
  type BucketState,
} from "./limits";
import { verifyPin } from "./pin";
import { companiesOf, createSession, hashToken } from "./sessions";
import type { Role } from "./types";

export interface LoginDeps {
  db: Db;
  config: Config;
  /** The Worker secret PIN_PEPPER. */
  pepper: string;
  now: Date;
  /** What Cloudflare says the client is (CF-Connecting-IP); null or absent when there is none (local, tests). */
  address?: string | null;
}

/** What only the Operations page sends (a third argument the page inside Apps Script never sends). */
export interface LoginOptions {
  /** True when the page asked to be given a device token on success. */
  wantsDevice: boolean;
  /** The device token this phone holds for the name chosen, if any (only a well-formed one is kept). */
  deviceToken: string | null;
}

export type LoginResult =
  | { success: false; error: string }
  | { success: true; token: string; staffId: string; name: string; role: Role; companiesAuthorized: string[]; deviceToken?: string };

/** The third argument as the Operations page sends it ({ deviceToken }), or null when it is not a plain object. */
export function loginOptions(raw: unknown): LoginOptions | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  return { wantsDevice: true, deviceToken: wellFormed((raw as Record<string, unknown>)["deviceToken"]) };
}

/**
 * A valid hash of a PIN nobody has, under a pepper nobody uses. Checked when the name is unknown or the person
 * has no PIN, so those paths cost one verifyPin (about the same time) like a wrong PIN does. Its result is never used.
 */
const DUMMY_HASH = "pbkdf2-sha256$100000$9duz7ygeHKdOoEz9UPgINg==$4OHBtHnJe/FzcDmidapyIlyjF3MjxHdXkbAyMerEd20=";

interface StaffRow {
  staff_id: string;
  name: string;
  active: boolean;
  role: string;
  companies_authorized: string | null;
  pin_hash: string | null;
}

const MIN_MS = 60 * 1000;

/** Staff.getByName_: the typed name (trimmed) against each name (trimmed), exact and case-sensitive; first match wins. */
async function findByName(db: Db, trimmedName: string): Promise<StaffRow | null> {
  const all = await db.query<StaffRow>(
    "select staff_id, name, active, role, companies_authorized, pin_hash from ops.staff where btrim(staff_id) <> '' order by staff_id",
  );
  return all.find((s) => s.name.toString().trim() === trimmedName) ?? null;
}

// ---- the name bucket: Auth.gs:192-227, over ops.login_failures ------------------------------------
// DIFFERENCE 1: one row per failure instead of {count, firstFailAt} in a script property. The old
// record is "count since firstFailAt"; here that is the number of rows for the key and the oldest
// row's time, which gives the same lockout, the same window (fixed from the first failure of the
// current run) and the same minutes arithmetic.

// The failure key is the typed name lower-cased and trimmed BY POSTGRES, with the same expression
// the table's CHECK uses. JavaScript's toLowerCase and Postgres's lower() disagree for some
// characters (and, under a C locale, for every accented one): a key lower-cased in JavaScript
// could be refused by the CHECK, and that name's failures would then never be counted.
const KEY_SQL = "lower(btrim($1))";

/**
 * One sign-in attempt at a time per name. Without this, attempts sent at the same moment each
 * read the failure count before any of them has added to it, and all get a guess: the limit
 * would be "max fails plus however many requests arrive together". The lock is held until the
 * call's transaction ends (the router wraps every call in one), so each attempt sees the ones
 * before it. The old app had this gap. Outside a transaction the lock is released at once
 * and protects nothing; that is safe, only weaker.
 *
 * The same holds for the other buckets. Lock order, the same in every attempt so that two can never
 * wait on each other: all, address, name, device. An attempt from a known phone takes name and device only.
 */
const lockName = (db: Db, typed: string) =>
  db.query(`select pg_advisory_xact_lock(hashtextextended('ops.login:' || ${KEY_SQL}, 0))`, [typed]);

async function failureState(db: Db, key: string): Promise<{ count: number; firstFailAt: Date | null }> {
  const row = await db.one<{ n: number; first: Date | null }>(
    `select count(*)::int as n, min(failed_at) as first from ops.login_failures where name_key = ${KEY_SQL}`,
    [key],
  );
  return { count: row.n, firstFailAt: row.first };
}

const clearFailures = (db: Db, key: string) => db.query(`delete from ops.login_failures where name_key = ${KEY_SQL}`, [key]);

/** The name bucket's limits: Settings' login_max_fails and login_lockout_mins, with the defaults of limits.ts. */
function nameLimits(config: Config): { maxFails: number; lockoutMs: number } {
  return { maxFails: config.number("login_max_fails", NAME_MAX_REFUSALS), lockoutMs: config.number("login_lockout_mins", NAME_WINDOW_MINUTES) * MIN_MS };
}

async function checkLockout(db: Db, config: Config, key: string, now: Date): Promise<{ lockedOut: false } | { lockedOut: true; minutesRemaining: number }> {
  const { count, firstFailAt } = await failureState(db, key);
  if (count === 0 || firstFailAt === null) return { lockedOut: false };
  const { maxFails, lockoutMs } = nameLimits(config);
  if (count < maxFails) return { lockedOut: false };
  const elapsed = now.getTime() - firstFailAt.getTime();
  if (elapsed >= lockoutMs) {
    await clearFailures(db, key);
    return { lockedOut: false };
  }
  return { lockedOut: true, minutesRemaining: Math.ceil((lockoutMs - elapsed) / MIN_MS) };
}

async function recordFailure(db: Db, config: Config, key: string, now: Date): Promise<void> {
  const { firstFailAt } = await failureState(db, key);
  const { lockoutMs } = nameLimits(config);
  if (firstFailAt !== null && now.getTime() - firstFailAt.getTime() > lockoutMs) {
    await clearFailures(db, key); // the old window is over: start counting again
  }
  await db.query(`insert into ops.login_failures (name_key, failed_at) values (${KEY_SQL}, $2)`, [key, now]);
}

// ---- passes: "Let them sign in" (staff-admin.ts allowSignIn) ---------------------------------------

/** Use up the person's pass, if any. True when it was still live. */
async function takePass(db: Db, staffId: string | null, now: Date): Promise<boolean> {
  if (staffId === null) return false;
  const rows = await db.query<{ expires_at: Date }>("delete from ops.signin_passes where staff_id = $1 returning expires_at", [staffId]);
  return rows.some((r) => r.expires_at.getTime() > now.getTime());
}

// ---- the audit row of a refusal ------------------------------------------------------------------

/**
 * DIFFERENCE 6. Write a refused attempt's audit row (targetId: the matched person's id or "unknown name"; never
 * what was typed), unless this address has had AUDIT_PER_ADDRESS written in this window: the next writes one row
 * saying so, and the rest of the window writes none. With no address (or from a known phone, at most
 * DEVICE_MAX_REFUSALS an hour) it is always written.
 */
async function auditRefusal(db: Db, targetId: string, details: string, now: Date, addressKey: Uint8Array | null): Promise<void> {
  if (addressKey !== null) {
    const state = await bucketState(db, "audited", addressKey, now);
    if (state.count > AUDIT_PER_ADDRESS) return;
    await addRefusal(db, "audited", addressKey, now, state);
    if (state.count === AUDIT_PER_ADDRESS) {
      await audit.write(db, { actorId: "SYSTEM", action: "login.fail", targetType: "address", targetId: null, details: "more refused attempts from this address were not recorded" }, { now });
      return;
    }
  }
  await audit.write(db, { actorId: "SYSTEM", action: "login.fail", targetType: "staff", targetId, details }, { now });
}

// ---- login ---------------------------------------------------------------------------------------

/** Auth.login_. The name and code are whatever the page sent; identity and role come only from the staff row. */
export async function login(deps: LoginDeps, name: string, code: string, options: LoginOptions | null = null): Promise<LoginResult> {
  const { db, config, pepper, now } = deps;
  const trimmedName = (name || "").toString().trim();
  if (!trimmedName) return { success: false, error: "Name is required" };
  // DIFFERENCE 7: nobody's name is this long; nothing is read, written or hashed for it.
  if (trimmedName.length > MAX_NAME_CHARS) return { success: false, error: MESSAGES.refused };
  // DIFFERENCE 4: what goes into SQL text. A NUL never matches a staff name (the lookup uses trimmedName).
  const typed = trimmedName.replaceAll("\u0000", "�");
  const key = typed; // lower-cased and trimmed in SQL (KEY_SQL), the same way the table's CHECK does

  const staff = await findByName(db, trimmedName);
  const staffId = staff ? staff.staff_id.trim() : null;
  const targetId = staffId ?? "unknown name";
  // DIFFERENCE 6: an unknown name is recorded as a short keyed hash, so repeats can be grouped and nothing typed is kept.
  const nameNote = staff ? "" : ` #${hex(await keyedHash(pepper, "name", typed.toLowerCase())).slice(0, NAME_HASH_HEX)}`;
  const device = await knownDevice(db, staff ? staff.staff_id : null, options?.deviceToken ?? null, now);
  const unit = addressUnit(deps.address);
  const addressKey = unit === null ? null : await keyedHash(pepper, "address", unit);
  const auditKey = device === null ? addressKey : null;

  // The locks (see lockName), then the day's tidying while the 'all' lock is held.
  if (device === null) {
    await lockBucket(db, "all", ALL_KEY);
    if (addressKey !== null) await lockBucket(db, "address", addressKey);
  }
  await lockName(db, typed);
  if (device !== null) await lockBucket(db, "device", device);
  if (device === null) await housekeeping(db, now, nameLimits(config).lockoutMs);

  const via = device !== null ? " (known phone)" : "";
  const blocked = async (bucket: string, minutesLeft: number, message: string): Promise<LoginResult> => {
    await auditRefusal(db, targetId, `rate_limited: ${bucket}, ${minutesLeft}min${via}${nameNote}`, now, auditKey);
    return { success: false, error: message };
  };

  // 1. The limits (DIFFERENCE 5), unless a manager's pass is used up by this attempt.
  const pass = await takePass(db, staff ? staff.staff_id : null, now);
  let allState: BucketState | null = null;
  let addressState: BucketState | null = null;
  let deviceState: BucketState | null = null;
  if (device !== null) {
    deviceState = await bucketState(db, "device", device, now);
    const wait = pass ? null : blockedFor(deviceState, DEVICE_MAX_REFUSALS, now);
    if (wait !== null) return blocked("phone", wait, MESSAGES.device(wait));
  } else {
    allState = await bucketState(db, "all", ALL_KEY, now);
    if (addressKey !== null) addressState = await bucketState(db, "address", addressKey, now);
    if (!pass) {
      const all = blockedFor(allState, ALL_MAX_REFUSALS, now);
      if (all !== null) return blocked("all", all, MESSAGES.all(all));
      const addr = addressState === null ? null : blockedFor(addressState, ADDRESS_MAX_REFUSALS, now);
      if (addr !== null) return blocked("address", addr, MESSAGES.address(addr));
      const lockout = await checkLockout(db, config, key, now);
      if (lockout.lockedOut) return blocked("name", lockout.minutesRemaining, MESSAGES.name(lockout.minutesRemaining));
    }
  }

  // 2. The PIN: always exactly one verifyPin (DIFFERENCES 2 and 3). No hash = no PIN set = cannot sign in;
  // the dummy check keeps that path as slow as a wrong PIN, and its answer is thrown away.
  const hasPin = staff !== null && typeof staff.pin_hash === "string" && staff.pin_hash !== "";
  const matches = await verifyPin(code, hasPin ? (staff.pin_hash as string) : DUMMY_HASH, pepper);
  const passNote = pass ? " (let in by a manager)" : "";

  if (staff !== null && hasPin && matches && staff.active !== true) {
    // DIFFERENCE 3: they proved who they are, so they are told, and it is not counted.
    await auditRefusal(db, targetId, `inactive${via}${passNote}`, now, auditKey);
    return { success: false, error: MESSAGES.switchedOff };
  }

  if (staff === null || !hasPin || !matches) {
    // A refusal: the same answer whatever the reason, counted the same way.
    if (device !== null) {
      await addRefusal(db, "device", device, now, deviceState as BucketState);
    } else {
      await recordFailure(db, config, key, now);
      await addRefusal(db, "all", ALL_KEY, now, allState as BucketState);
      if (addressKey !== null) await addRefusal(db, "address", addressKey, now, addressState as BucketState);
    }
    const reason = staff === null ? "unknown_name" : staff.active !== true ? "inactive, wrong_code" : "wrong_code";
    await auditRefusal(db, targetId, `${reason}${via}${passNote}${nameNote}`, now, auditKey);
    return { success: false, error: MESSAGES.refused };
  }

  // 3. Success. The name's count goes (as before) and this phone's own count; nobody else's.
  await clearFailures(db, key);
  if (device !== null) {
    await clearBucket(db, "device", device);
    await touchDevice(db, device, now);
  }
  const { token } = await createSession(db, staff.staff_id, config, now);
  await audit.write(db, { actorId: staffId, action: "login.success", targetType: "staff", targetId: staffId, details: `session created${via}${passNote}` }, { now });

  const result: LoginResult = {
    success: true,
    token,
    staffId: staffId as string,
    name: staff.name.toString().trim(),
    role: staff.role as Role,
    companiesAuthorized: companiesOf(staff.companies_authorized),
  };
  if (options?.wantsDevice) result.deviceToken = device !== null ? (options.deviceToken as string) : await issueDevice(db, staff.staff_id, now);
  return result;
}

// ---- logout --------------------------------------------------------------------------------------

/** Auth.logout_: no token is fine; the session goes; if it was a live one, audit it by token prefix only. */
export async function logout(deps: Pick<LoginDeps, "db" | "now">, token: string): Promise<{ success: true }> {
  const { db, now } = deps;
  if (!token || typeof token !== "string") return { success: true };
  const hash = await hashToken(token);
  // peek_: an expired session counts as none (and is removed below, as peek_ removes it).
  const row = await db.maybeOne<{ staff_id: string; expires_at: Date }>("select staff_id, expires_at from ops.sessions where token_hash = $1", [hash]);
  const live = row !== null && !(now.getTime() > row.expires_at.getTime());
  await db.query("delete from ops.sessions where token_hash = $1", [hash]);
  if (row && live) {
    await audit.write(db, { actorId: row.staff_id, action: "login.logout", targetType: "session", targetId: token.substring(0, 8) + "...", details: "" }, { now });
  }
  return { success: true };
}
