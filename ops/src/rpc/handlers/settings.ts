// The two RPCs of the Settings screen (card P4-09). They exist only in the Operations app (ADR-0023;
// ops/contracts/rpc-ops.json). Who may call is the contract's `roles` (admin), applied by the router
// before these run; the check is made here as well, in case the contract is ever wrong. Identity is
// ctx.session, never an argument: an `actorId` or `role` in the page's input is ignored.
import { requireAbility } from "../../auth/abilities";
import { lastBackup } from "../../backup/status";
import * as reportLink from "../../modules/report-link";
import * as settings from "../../modules/settings";
import type { RpcContext, RpcHandler } from "../types";

function admin(ctx: RpcContext): { staffId: string } {
  requireAbility(ctx.session, "settings"); // card B2
  return ctx.session as { staffId: string };
}

/**
 * Admin only: every setting with its default and how it is read, the unknown rows, the secrets (by name and set/not set only), the till key's
 * expiry warning, and `lastBackup`: the line about the nightly copy (card P4-06a; src/backup/status.ts).
 */
export const rpcGetSettings: RpcHandler = async (ctx) => {
  admin(ctx);
  return { ...(await settings.list(ctx.db, ctx.env, ctx.now)), lastBackup: await lastBackup(ctx.db, ctx.now) };
};

/**
 * Admin only (card R2, ADR-0035): "Make a new report link". A new report secret, and public_report_url set to
 * this app's own sales link (the origin of this request). Answers `{ recon, sales, message }`: the two full
 * links, which no other call returns. The old link stops working at once. Audited without the secret.
 */
export const rpcMakeReportLink: RpcHandler = async (ctx) => {
  const actorId = admin(ctx).staffId;
  return reportLink.make(ctx.db, { origin: ctx.origin, actorId }, ctx.now);
};

/** Admin only: `{ key, value }`. A blank value goes back to the default. Answers `{ key, value, isDefault, changed }`. */
export const rpcUpdateSetting: RpcHandler = async (ctx, input) => {
  const actorId = admin(ctx).staffId;
  const o = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  return settings.update(ctx.db, { key: o["key"], value: o["value"], actorId }, { now: ctx.now });
};
