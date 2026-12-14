// The Notifier's one RPC. Thin: who may call is the contract's `roles` (admin, manager, payroll_admin),
// applied by the router before this runs. Everything else is in modules/notifier.ts.
import { maybeSecret } from "../../lib/config";
import * as notifier from "../../modules/notifier";
import * as status from "../../modules/whatsapp-status";
import type { RpcHandler } from "../types";

/**
 * What would stop WhatsApp messages arriving, checked without sending one: the switch, the URL, the
 * token, recipients, templates, and Meta's own view of the token and phone number. Never returns the
 * token. A failed check is an answer ({ ok: false, checks }), not an error.
 */
export const rpcCheckWhatsApp: RpcHandler = async (ctx) =>
  notifier.diagnose({ config: await ctx.config(), env: ctx.env, fetch: ctx.fetch, db: ctx.db, now: ctx.now });

/**
 * Operations app (Dec 14): what became of the WhatsApp messages of the last 7 days, from Meta's delivery
 * reports (modules/whatsapp-status.ts): accepted, sent, delivered, read, or failed with Meta's reason. Each
 * recipient as its last four digits. `reportsOn`: whether the delivery reports are set up (the two Worker
 * secrets); without them every message stays "accepted".
 */
export const rpcGetWhatsAppMessages: RpcHandler = async (ctx) => ({
  reportsOn: maybeSecret(ctx.env, "whatsapp_app_secret") !== null && maybeSecret(ctx.env, "whatsapp_webhook_verify_token") !== null,
  messages: await status.recent(ctx.db, ctx.now, 7),
});
