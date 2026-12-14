// What became of each WhatsApp message (the owner, Dec 14: a close message Meta accepted never arrived, and
// the app could not see it). Meta answers "accepted" when it takes a message; whether it was then delivered,
// read, or failed (a payment problem, a paused template, a number not on WhatsApp...) it says later, in a
// delivery report it POSTs to the app's webhook. This module keeps each accepted message with Meta's id
// (ops.whatsapp_messages, migration 0033), applies those reports, and lists what happened.
//
// The webhook (GET and POST /webhooks/whatsapp, src/index.ts):
//   - GET is Meta checking the address: hub.mode=subscribe and hub.verify_token equal to the Worker secret
//     WHATSAPP_WEBHOOK_VERIFY_TOKEN answers hub.challenge; anything else is 403.
//   - POST is a report, signed by Meta with the app secret (X-Hub-Signature-256: sha256=<hex HMAC of the raw
//     body>, the Worker secret WHATSAPP_APP_SECRET). An unsigned or wrongly signed body is refused and nothing
//     is read. A report about a message this app did not send is ignored.
// The recipient is kept as its last four digits only. Nothing here sends anything.
import type { Db } from "../db/client";

export type Status = "accepted" | "sent" | "delivered" | "read" | "failed";
const RANK: Record<Status, number> = { accepted: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
const isStatus = (v: unknown): v is Status => typeof v === "string" && Object.prototype.hasOwnProperty.call(RANK, v);

/** The last four digits of a number, for telling recipients apart without keeping the number. */
export function tailOf(to: string): string {
  const digits = String(to).replace(/\D/g, "");
  return digits.slice(-4) || "0";
}

/** Meta's id for an accepted message, from its answer's body; null when it has none. */
export function messageIdOf(body: string): string | null {
  try {
    const v = JSON.parse(body) as { messages?: Array<{ id?: unknown }> };
    const id = v?.messages?.[0]?.id;
    return typeof id === "string" && id !== "" ? id : null;
  } catch {
    return null;
  }
}

/** Keep one accepted message. A second write of the same id changes nothing. */
export async function recordAccepted(db: Db, m: { messageId: string; kind: string; to: string; at: Date }): Promise<void> {
  await db.query(
    "insert into ops.whatsapp_messages (message_id, sent_at, kind, recipient_tail) values ($1, $2, $3, $4) on conflict (message_id) do nothing",
    [m.messageId, m.at, m.kind || "text", tailOf(m.to)],
  );
}

// ── Meta's signature ─────────────────────────────────────────

const hex = (buf: ArrayBuffer): string => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Does `header` (X-Hub-Signature-256) sign `raw` with `appSecret`? Compared in constant time. */
export async function signatureOk(appSecret: string, raw: string, header: string | null): Promise<boolean> {
  if (!appSecret || !header || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const got = header.slice("sha256=".length).toLowerCase();
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

// ── A report ─────────────────────────────────────────────────

export interface StatusReport {
  messageId: string;
  status: Status;
  at: Date;
  errorCode: string | null;
  errorText: string | null;
}

/** The statuses in a webhook body (entry[].changes[].value.statuses[]); anything else in it is ignored. */
export function reportsIn(body: unknown): StatusReport[] {
  const out: StatusReport[] = [];
  const entries = (body as { entry?: unknown })?.entry;
  for (const e of Array.isArray(entries) ? entries : []) {
    const changes = (e as { changes?: unknown })?.changes;
    for (const c of Array.isArray(changes) ? changes : []) {
      const statuses = (c as { value?: { statuses?: unknown } })?.value?.statuses;
      for (const s of Array.isArray(statuses) ? statuses : []) {
        const o = s as Record<string, unknown>;
        if (typeof o["id"] !== "string" || !isStatus(o["status"])) continue;
        const secs = Number(o["timestamp"]);
        const err = Array.isArray(o["errors"]) ? (o["errors"][0] as Record<string, unknown> | undefined) : undefined;
        const details = (err?.["error_data"] as { details?: unknown } | undefined)?.details;
        const words = [err?.["title"], err?.["message"], details].filter((x): x is string => typeof x === "string" && x !== "");
        out.push({
          messageId: o["id"],
          status: o["status"],
          at: Number.isFinite(secs) && secs > 0 ? new Date(secs * 1000) : new Date(0),
          errorCode: err && err["code"] !== undefined ? String(err["code"]) : null,
          errorText: words.length ? [...new Set(words)].join(": ").slice(0, 500) : null,
        });
      }
    }
  }
  return out;
}

/**
 * Apply reports to the messages this app sent. A status only moves forward (accepted, sent, delivered, read),
 * and failed wins over all of them; a report that arrives late about an earlier step changes nothing.
 * Answers how many messages changed.
 */
export async function apply(db: Db, reports: readonly StatusReport[]): Promise<number> {
  let changed = 0;
  for (const r of reports) {
    const row = await db.maybeOne<{ status: Status }>("select status from ops.whatsapp_messages where message_id = $1", [r.messageId]);
    if (!row) continue;
    if (RANK[r.status] <= RANK[row.status]) continue;
    await db.query("update ops.whatsapp_messages set status = $2, status_at = $3, error_code = $4, error_text = $5 where message_id = $1", [
      r.messageId,
      r.status,
      r.at,
      r.status === "failed" ? r.errorCode : null,
      r.status === "failed" ? r.errorText : null,
    ]);
    changed++;
  }
  return changed;
}

// ── What happened ────────────────────────────────────────────

export interface MessageView {
  sentAt: string;
  kind: string;
  to: string;
  status: Status;
  statusAt: string | null;
  errorCode: string | null;
  errorText: string | null;
}

/** The messages of the last `days` days, newest first (at most 100). */
export async function recent(db: Db, now: Date, days = 7): Promise<MessageView[]> {
  const rows = await db.query<{ sent_at: Date; kind: string; recipient_tail: string; status: Status; status_at: Date | null; error_code: string | null; error_text: string | null }>(
    `select sent_at, kind, recipient_tail, status, status_at, error_code, error_text from ops.whatsapp_messages
      where sent_at >= $1 order by sent_at desc, message_id limit 100`,
    [new Date(now.getTime() - days * 86_400_000)],
  );
  return rows.map((r) => ({
    sentAt: r.sent_at.toISOString(),
    kind: r.kind,
    to: "…" + r.recipient_tail,
    status: r.status,
    statusAt: r.status_at ? r.status_at.toISOString() : null,
    errorCode: r.error_code,
    errorText: r.error_text,
  }));
}
