// The report pages' link (card R2, review A4 with A12; ADR-0035). It exists only in the Operations app.
//
// The two no-login pages (`/?v=recon`, `/?v=sales`) answer only a request that carries `k=<secret>`, the
// secret the app keeps in the config table as public_report_secret (kind "stored": never listed, shown,
// typed or returned by a settings call). Anything else gets the closed page (public/pages.ts). With no
// secret set the pages are closed: closed by default.
//
// "Make a new report link" (Settings, admin only) makes a new secret (32 random bytes, base64url), and sets
// public_report_url to this app's own address (the origin of the admin's request) as the sales link the close
// message carries: `<origin>/?v=sales&k=<secret>`. The old link stops working at once. It is audited (who,
// when, and that the link changed); the audit row never holds the secret, nor does any answer but the one
// that made it (shown to the admin once).
//
// The messages (shift close, reconcile) carry the link only while public_report_url carries the current
// secret (`messageLinkOk`). An imported public_report_url (the old app's address) carries none: the message
// then leaves the link out, and the Settings screen says so.
//
// Every comparison of a secret goes through `sameSecret`: its time depends on the secret's length only,
// never on how much of what was given matches it.
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import type { Config } from "../lib/config";

export const SECRET_KEY = "public_report_secret" as const;
export const URL_KEY = "public_report_url" as const;
/** 32 random bytes in base64url, no padding: 43 characters. */
export const SECRET_BYTES = 32;
const SECRET_SHAPE = /^[A-Za-z0-9_-]{43}$/;
/** The longest `k` worth comparing (anything longer is refused at once: its length says nothing about the secret). */
const MAX_GIVEN = 200;

/** What the Settings screen says while messages carry no report link. */
export const NOT_SET_WARNING = "The report link in messages is not set for this app: press Make a new report link.";

/** A new secret: 32 bytes from the platform's cryptographic random source, base64url without padding. */
export function newSecret(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  const bytes = random(new Uint8Array(SECRET_BYTES));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Whether `given` is `secret`, in time that depends only on the secret's length: every byte of the secret is
 * compared, whatever `given` is, and nothing returns early on the first difference. False for a blank secret
 * (closed by default) and for anything that is not text.
 */
export function sameSecret(given: unknown, secret: string | null): boolean {
  if (typeof given !== "string" || secret === null || secret === "" || given.length > MAX_GIVEN) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(secret);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a.length === 0 ? 0 : (a[i % a.length] as number)) ^ (b[i] as number);
  return diff === 0;
}

/** The secret as kept, or null when none is set (or it is not one this app made). */
export function currentSecret(config: Config): string | null {
  const s = config.storedSecret(SECRET_KEY);
  return s !== null && SECRET_SHAPE.test(s) ? s : null;
}

/** The `k` of a stored link, or null. */
function keyOf(url: string): string | null {
  try {
    return new URL(url.trim()).searchParams.get("k");
  } catch {
    return null;
  }
}

/** Whether public_report_url is a link of this app with the current secret: only then does a message carry it. */
export function messageLinkOk(config: Config): boolean {
  const url = (config.value(URL_KEY, "") || "").toString();
  if (url.trim() === "") return false;
  return sameSecret(keyOf(url), currentSecret(config));
}

/** A stored link with its secret hidden, for every place that shows or records public_report_url. */
export function masked(url: string | null): string | null {
  if (url === null) return null;
  return url.replace(/([?&]k=)[^&#]*/g, "$1•••");
}

/** Whether a link carries a `k` (one an admin may not type: it comes from the button only). */
export function hasKey(url: string): boolean {
  return /[?&]k=/.test(url);
}

/** What the Settings screen shows about the link. Never the secret. */
export interface LinkStatus {
  /** Whether a secret is set (the pages are open to a link that carries it). */
  secretSet: boolean;
  /** Whether the close and reconcile messages carry the report link. */
  inMessages: boolean;
  /** The warning line, or null. */
  warning: string | null;
}

export function status(config: Config): LinkStatus {
  const inMessages = messageLinkOk(config);
  return { secretSet: currentSecret(config) !== null, inMessages, warning: inMessages ? null : NOT_SET_WARNING };
}

/**
 * An origin the link may be made for: https; or plain http on this machine or a private network address
 * (local development, and the Wi-Fi staging of the cutover guide, which has no https).
 */
export function linkOrigin(origin: unknown): string | null {
  if (typeof origin !== "string") return null;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return null;
  }
  const h = u.hostname;
  const local = h === "localhost" || h === "127.0.0.1" || /^10\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h);
  if (!(u.protocol === "https:" || (u.protocol === "http:" && local)) || u.username !== "" || u.password !== "") return null;
  return u.origin;
}

export const linkFor = (origin: string, view: "recon" | "sales", secret: string): string => `${origin}/?v=${view}&k=${secret}`;

export interface MadeLink {
  recon: string;
  sales: string;
  message: string;
}

/**
 * "Make a new report link": a new secret, and public_report_url set to this app's sales link with it. In the
 * caller's transaction (the router's). Both rows are locked first, so two presses at once leave one secret.
 * Answers the two full links, which no other call ever returns.
 */
export async function make(tx: Tx, input: { origin: unknown; actorId: string }, now: Date, random?: (bytes: Uint8Array) => Uint8Array): Promise<MadeLink> {
  const origin = linkOrigin(input.origin);
  if (origin === null) throw new Error("A report link is made only for this app's own https address (or this computer or the local network), so no link was made.");
  const secret = newSecret(random);
  const sales = linkFor(origin, "sales", secret);
  const recon = linkFor(origin, "recon", secret);
  for (const [key, description] of [
    [SECRET_KEY, "The report pages' secret, made by Make a new report link on the Settings screen. Never shown."],
    [URL_KEY, null],
  ] as const) {
    await tx.query("insert into ops.config (key, value, description) values ($1, null, $2) on conflict (key) do nothing", [key, description]);
  }
  const before = await tx.query<{ key: string; value: string | null }>("select key, value from ops.config where key = any($1::text[]) order by key for update", [[SECRET_KEY, URL_KEY]]);
  const oldUrl = before.find((r) => r.key === URL_KEY)?.value ?? null;
  const hadSecret = !!before.find((r) => r.key === SECRET_KEY)?.value;
  await tx.query("update ops.config set value = $2 where key = $1", [SECRET_KEY, secret]);
  await tx.query("update ops.config set value = $2 where key = $1", [URL_KEY, sales]);
  await audit.write(
    tx,
    {
      actorId: input.actorId,
      action: "config.report_link",
      targetType: "config",
      targetId: URL_KEY,
      before: { value: masked(oldUrl), secretSet: hadSecret },
      after: { value: masked(sales), secretSet: true },
      details: "Made a new report link" + (hadSecret ? "; the old link stopped working" : ""),
    },
    { now },
  );
  return {
    recon,
    sales,
    message: "A new report link was made" + (hadSecret ? ": the old link stopped working." : ".") + " The links are shown once: copy them now.",
  };
}
