// Known phones (card R1; ADR-0034; OWASP's "device cookies"). After a person signs in on the Operations page,
// that page is given a long random device token for that person and keeps it. Later attempts that bring it, for
// the same person, are counted in a small bucket of their own and are not stopped by the name lockout, the
// address limit or the overall limit: a stranger cannot lock a person out of a phone they have used before.
//
// The token: 32 random bytes as 64 hex characters, handed to the page once per sign-in. Stored only as its
// SHA-256 (ops.device_tokens.token_hash), per person, with when it was made and last used. At most
// DEVICE_TOKENS_PER_PERSON per person (the least recently used goes); dead after DEVICE_UNUSED_DAYS unused;
// all of a person's go when their PIN is set or reset (pin.ts setPin) and when they are switched off
// (staff-admin.ts update). A token of person A offered for person B is worth nothing, and so is a made-up one:
// either is one SHA-256 and one indexed read, then the attempt is treated as from a new phone.
import type { Db } from "../db/client";
import { hashToken } from "./sessions";
import { DEVICE_TOKENS_PER_PERSON, DEVICE_UNUSED_MS } from "./limits";

const TOKEN = /^[0-9a-f]{64}$/;

/** A fresh device token: 64 hex characters from 32 random bytes. */
export function newDeviceToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The token's shape, or null: anything else the page sent is ignored before it is hashed. */
export function wellFormed(token: unknown): string | null {
  return typeof token === "string" && TOKEN.test(token) ? token : null;
}

/**
 * The hash of `token` when it is a live device token of `staffId`, else null. Always one SHA-256 and one read
 * when a well-formed token is offered, whoever it names (an unknown name looks it up under no person).
 */
export async function knownDevice(db: Db, staffId: string | null, token: string | null, now: Date): Promise<Uint8Array | null> {
  if (token === null) return null;
  const hash = await hashToken(token);
  const row = await db.maybeOne<{ token_hash: Uint8Array }>(
    "select token_hash from ops.device_tokens where token_hash = $1 and staff_id = $2 and last_used_at > $3",
    [hash, staffId ?? "", new Date(now.getTime() - DEVICE_UNUSED_MS)],
  );
  return row ? hash : null;
}

/** A known phone was used to sign in: it stays known for another DEVICE_UNUSED_DAYS. */
export const touchDevice = (db: Db, hash: Uint8Array, now: Date) => db.query("update ops.device_tokens set last_used_at = $2 where token_hash = $1", [hash, now]);

/** Make a device token for a person who has just signed in on a new phone; keep their newest DEVICE_TOKENS_PER_PERSON. */
export async function issueDevice(db: Db, staffId: string, now: Date): Promise<string> {
  const token = newDeviceToken();
  await db.query("insert into ops.device_tokens (token_hash, staff_id, created_at, last_used_at) values ($1, $2, $3, $3)", [await hashToken(token), staffId, now]);
  await db.query(
    `delete from ops.device_tokens where staff_id = $1 and token_hash not in (
       select token_hash from ops.device_tokens where staff_id = $1 order by last_used_at desc, created_at desc, token_hash limit $2)`,
    [staffId, DEVICE_TOKENS_PER_PERSON],
  );
  return token;
}

/** Forget every phone of a person (a PIN set or reset, a switch-off). Returns how many went. */
export async function dropDevices(db: Db, staffId: string): Promise<number> {
  return (await db.query("delete from ops.device_tokens where staff_id = $1 returning staff_id", [staffId])).length;
}
