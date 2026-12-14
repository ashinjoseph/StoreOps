// Meta's delivery reports for WhatsApp messages (Dec 14; modules/whatsapp-status.ts says what is kept).
//   GET  /webhooks/whatsapp  Meta checking the address: answers hub.challenge when hub.mode is "subscribe" and
//                            hub.verify_token is the Worker secret WHATSAPP_WEBHOOK_VERIFY_TOKEN; else 403.
//   POST /webhooks/whatsapp  a report, signed with the Meta app's secret (WHATSAPP_APP_SECRET). Refused (401)
//                            unsigned or wrongly signed, before anything is read; otherwise applied and 200.
// No session: Meta is the caller, and the signature is what proves it. Nothing in a report is logged.
import type { Db } from "../db/client";
import { withTransaction } from "../db/tx";
import { maybeSecret } from "../lib/config";
import * as status from "../modules/whatsapp-status";

export const WHATSAPP_WEBHOOK_PATH = "/webhooks/whatsapp";
/** A report is a few kilobytes; anything far larger is not one. */
const MAX_BODY_BYTES = 256 * 1024;

export interface WebhookDeps {
  openDb: () => Promise<Db & { close(): Promise<void> }>;
  env: Readonly<Record<string, unknown>>;
  log: (entry: Record<string, unknown>) => void;
}

const text = (body: string, code: number): Response => new Response(body, { status: code, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export async function handleWhatsAppWebhook(request: Request, deps: WebhookDeps): Promise<Response> {
  if (request.method === "GET") {
    const q = new URL(request.url).searchParams;
    const want = maybeSecret(deps.env, "whatsapp_webhook_verify_token");
    const challenge = q.get("hub.challenge") ?? "";
    if (want && q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === want && /^[A-Za-z0-9_-]{1,200}$/.test(challenge)) return text(challenge, 200);
    return text("forbidden", 403);
  }
  if (request.method !== "POST") return text("method not allowed", 405);
  const secret = maybeSecret(deps.env, "whatsapp_app_secret");
  if (!secret) return text("not set up", 503);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return text("too large", 413);
  if (!(await status.signatureOk(secret, raw, request.headers.get("x-hub-signature-256")))) return text("bad signature", 401);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return text("not json", 400);
  }
  const reports = status.reportsIn(body);
  if (reports.length === 0) return text("ok", 200);
  const conn = await deps.openDb();
  try {
    const changed = await withTransaction(conn, (tx) => status.apply(tx, reports));
    deps.log({ event: "whatsapp.reports", reports: reports.length, changed });
  } finally {
    await conn.close();
  }
  return text("ok", 200);
}
