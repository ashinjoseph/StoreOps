// Sign-in limits (card R1; docs/adr/0034-sign-in-limits-and-known-devices.md). Every number of the design is
// here, with its reason. Everything is counted in the database, on REFUSED attempts only (a wrong PIN, an
// unknown name, a switched-off person, a person with no PIN); an attempt a limit stopped before its PIN was
// checked is not counted again.
//
// Four buckets, each a fixed window of an hour that starts at its first refusal:
//   name     ops.login_failures, as before this card (login.ts): 5 lock that name for the rest of the hour
//   address  ops.signin_refusals 'address': 20 from one address block that address for the rest of the hour
//   all      ops.signin_refusals 'all': 200 across everything block every phone that is not known
//   device   ops.signin_refusals 'device': 10 from one known phone make that phone wait
// An attempt from a KNOWN phone (a valid device token for the name typed: devices.ts) is counted only in its
// own device bucket and is never stopped by the other three. An attempt from any other phone meets all three.
//
// The address is what Cloudflare says the client is (CF-Connecting-IP). It is kept only as an HMAC-SHA-256
// with the pepper as key, never in clear; an IPv6 address counts as its /64, which is what one home or phone
// line is given, so an attacker cannot step through the 2^64 addresses of their own line. With no address
// (a local run, a test) the address bucket is skipped.
//
// Rows older than KEEP_MS are removed by the sign-in itself (housekeeping, called while the 'all' lock is held),
// so no scheduled job is needed. Time is always the caller's `now`; values are always SQL parameters.
import type { Db } from "../db/client";

export const MIN_MS = 60_000;

/**
 * Name bucket defaults: login_max_fails / login_lockout_mins in Settings may change them, as before this card.
 * Card R5 (ADR-0034, "Changed (Dec 6, the owner)"): the lock lasts a day by default. A phone that has signed in
 * before is never stopped by it, so it only holds back phones that are not known: 5 guesses a day per name.
 */
export const NAME_MAX_REFUSALS = 5;
export const NAME_WINDOW_MINUTES = 1440;

/** One window for the address, all and device buckets, and for the audit cap. An hour: the name lock's own length. */
export const WINDOW_MS = 60 * MIN_MS;
/**
 * 20 refusals an hour from one address. A real store's wifi is one address for every phone in it: five people
 * mistyping four times each in one hour is already unusual, and a known phone is never stopped by this. An
 * outsider on one address is held to 20 guesses an hour, 480 a day, spread over all names.
 */
export const ADDRESS_MAX_REFUSALS = 20;
/**
 * 200 refusals an hour across everything. Far above what a store of a handful of people does by mistake (a bad
 * day is a dozen), low enough that an outsider with many addresses gets at most 200 guesses an hour (4,800 a
 * day) against the whole store before every new phone must wait, while known phones carry on.
 */
export const ALL_MAX_REFUSALS = 200;
/** 10 refusals an hour from one known phone for its person: twice the name's allowance, since it has proved itself before. */
export const DEVICE_MAX_REFUSALS = 10;
/** Refused attempts written to the audit log from one address in a window; then one row says the rest were not. */
export const AUDIT_PER_ADDRESS = 30;
/** Rows of signin_refusals and login_failures older than this are removed. A day: enough to look back on an attack. */
export const KEEP_MS = 24 * 60 * MIN_MS;
/** A typed name longer than this is refused before any database work (staff names are at most 80). */
export const MAX_NAME_CHARS = 100;
/** Known phones per person: a phone, a spare, the store's tablet, a home computer, one more. The least recently used goes. */
export const DEVICE_TOKENS_PER_PERSON = 5;
/** A device token unused this long is dead: about half a year away from the store. */
export const DEVICE_UNUSED_DAYS = 180;
export const DEVICE_UNUSED_MS = DEVICE_UNUSED_DAYS * 24 * 60 * MIN_MS;
/** "Let them sign in" lasts this long: time to hand the phone back, short enough not to be left open. */
export const PASS_MINUTES = 15;
/** Characters of the audit log's keyed hash of an unknown name: enough to group repeats, too few to look anything up. */
export const NAME_HASH_HEX = 12;

export type Bucket = "address" | "all" | "device" | "audited";

const encoder = new TextEncoder();

/** HMAC-SHA-256(key = pepper, message = purpose NUL value): 32 bytes. Never stored with the value. */
export async function keyedHash(pepper: string, purpose: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`${purpose}\u0000${value}`)));
}

export const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** The eight 16-bit groups of an IPv6 address as text, or null when it is not one. */
function ipv6Groups(text: string): string[] | null {
  const s = text.replace(/^\[|\]$/g, "").split("%")[0] as string;
  if (!/^[0-9a-fA-F:.]+$/.test(s) || !s.includes(":")) return null;
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (p: string): string[] => (p === "" ? [] : p.split(":"));
  const head = part(halves[0] as string);
  const tail = halves.length === 2 ? part(halves[1] as string) : [];
  // An embedded IPv4 tail (::ffff:203.0.113.7) is two groups.
  const last = tail.length ? tail[tail.length - 1] : head[head.length - 1];
  const v4 = last !== undefined && last.includes(".") ? 1 : 0;
  const missing = 8 - (head.length + tail.length + v4);
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  return [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail].map((g) => (g.includes(".") ? g : g.toLowerCase().replace(/^0+(?=.)/, "")));
}

/**
 * What the address bucket counts: an IPv4 address as it is, an IPv6 address as its /64 (the first four groups),
 * anything else as its trimmed text (at most 64 characters). Null for none.
 */
export function addressUnit(address: string | null | undefined): string | null {
  if (typeof address !== "string") return null;
  const a = address.trim().slice(0, 64);
  if (a === "") return null;
  const g = ipv6Groups(a);
  if (g !== null) return `${g.slice(0, 4).join(":")}::/64`;
  return a;
}

/** Take one bucket's lock until the call's transaction ends (the router wraps every call in one). */
export const lockBucket = (db: Db, name: string, key: Uint8Array) =>
  db.query("select pg_advisory_xact_lock(hashtextextended('ops.signin:' || $1 || ':' || encode($2::bytea, 'hex'), 0))", [name, key]);

export interface BucketState {
  count: number;
  /** The current window's start, or null when there is none (no row, or the last window has ended). */
  windowStart: Date | null;
}

/** The current window of one bucket. */
export async function bucketState(db: Db, bucket: Bucket, key: Uint8Array, now: Date): Promise<BucketState> {
  const row = await db.maybeOne<{ window_start: Date; n: number }>(
    `select window_start, count(*)::int as n from ops.signin_refusals
      where bucket = $1 and bucket_key = $2
        and window_start = (select max(window_start) from ops.signin_refusals where bucket = $1 and bucket_key = $2)
      group by window_start`,
    [bucket, key],
  );
  if (!row || now.getTime() - row.window_start.getTime() >= WINDOW_MS) return { count: 0, windowStart: null };
  return { count: row.n, windowStart: row.window_start };
}

/** Minutes left in the window when the bucket is full, else null. */
export function blockedFor(state: BucketState, max: number, now: Date): number | null {
  if (state.windowStart === null || state.count < max) return null;
  // Between 1 and 60: a window that starts a moment in the future (two Workers' clocks) still says at most an hour.
  return Math.min(WINDOW_MS / MIN_MS, Math.max(1, Math.ceil((state.windowStart.getTime() + WINDOW_MS - now.getTime()) / MIN_MS)));
}

/** Add one refusal to a bucket, in its current window or a new one starting now. */
export async function addRefusal(db: Db, bucket: Bucket, key: Uint8Array, now: Date, state?: BucketState): Promise<void> {
  const s = state ?? (await bucketState(db, bucket, key, now));
  await db.query("insert into ops.signin_refusals (bucket, bucket_key, window_start, refused_at) values ($1, $2, $3, $4)", [bucket, key, s.windowStart ?? now, now]);
}

export const clearBucket = (db: Db, bucket: Bucket, key: Uint8Array) => db.query("delete from ops.signin_refusals where bucket = $1 and bucket_key = $2", [bucket, key]);

/**
 * Remove what is older than KEEP_MS: refusal rows, failed-name rows and device tokens past their life. A name's
 * failed rows are kept for the name lock's whole length when that is longer (`nameLockMs`, from Settings, up to
 * a week): removing its first row early would end the lock early (card R5).
 */
export async function housekeeping(db: Db, now: Date, nameLockMs: number = KEEP_MS): Promise<void> {
  const keepFrom = new Date(now.getTime() - KEEP_MS);
  await db.query("delete from ops.signin_refusals where refused_at < $1", [keepFrom]);
  await db.query("delete from ops.login_failures where failed_at < $1", [new Date(now.getTime() - Math.max(KEEP_MS, nameLockMs))]);
  await db.query("delete from ops.device_tokens where last_used_at < $1", [new Date(now.getTime() - DEVICE_UNUSED_MS)]);
  await db.query("delete from ops.signin_passes where expires_at <= $1", [now]);
}

/** The 'all' bucket's key: none (the empty byte string). */
export const ALL_KEY = new Uint8Array(0);

/** "1 minute", "50 minutes". */
export const minutes = (n: number): string => `${n} minute${n === 1 ? "" : "s"}`;

/** Card R5: under an hour, "50 minutes"; an hour or more, "about 1 hour", "about 24 hours" (whole hours, rounded up: never sooner than it is). */
export const minutesOrHours = (n: number): string => {
  if (n < 60) return minutes(n);
  const h = Math.ceil(n / 60);
  return `about ${h} hour${h === 1 ? "" : "s"}`;
};

/** What the person is told. None says how many tries were made or whether the name exists. */
export const MESSAGES = {
  refused: "Invalid name or code",
  name: (n: number) => `Too many wrong tries for this name. Try again in ${minutesOrHours(n)}, or ask a manager to let you sign in.`,
  address: (n: number) => `Too many wrong tries from this network. Try again in ${minutes(n)}, or ask a manager to let you sign in.`,
  all: (n: number) =>
    `Sign-in on new phones is paused for ${minutes(n)}: there have been too many wrong tries. A phone that has signed in here before still works, or ask a manager to let you sign in.`,
  device: (n: number) => `Too many wrong tries on this phone. Try again in ${minutes(n)}, or ask a manager to let you sign in.`,
  switchedOff: "This account is switched off: ask a manager.",
} as const;
