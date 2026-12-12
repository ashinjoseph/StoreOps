// Per-person access (card B3; docs/plans/2026-12-access-per-person.md): the Access screen's four calls. Who may
// call is the contract's (rpc-ops.json; the ability `access` in rpc-access.json). Identity and ticks come from the
// session only; a staffId in the input is the person being changed, never the one changing.
import * as access from "../../modules/access";
import * as notices from "../../modules/correction-notices";
import type { RpcContext, RpcHandler } from "../types";

const actorOf = (ctx: RpcContext): access.Actor => {
  const s = ctx.session;
  if (!s) throw new Error("NOT_LOGGED_IN");
  return { staffId: s.staffId, role: s.role, ...(s.abilities ? { abilities: s.abilities } : {}) };
};
const fields = (input: unknown): Record<string, unknown> => (typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {});

/** Everyone with their label and ticks, the labels, the abilities by group, and what the viewer may change. */
export const rpcGetAccess: RpcHandler = async (ctx) => access.view(ctx.db, actorOf(ctx));

/** `{ staffId, abilities, reason }`: set a person's ticks to exactly these. */
export const rpcSetAccess: RpcHandler = async (ctx, input) => {
  const o = fields(input);
  return access.setTicks(ctx.db, actorOf(ctx), { staffId: o["staffId"], abilities: o["abilities"], reason: o["reason"] }, ctx.now);
};

/** `{ staffId, labelId, applyTicks, reason }`: give a person a label, and with applyTicks its preset ticks. */
export const rpcSetAccessLabel: RpcHandler = async (ctx, input) => {
  const o = fields(input);
  return access.setLabel(ctx.db, actorOf(ctx), { staffId: o["staffId"], labelId: o["labelId"], applyTicks: o["applyTicks"], reason: o["reason"] }, ctx.now);
};

/** `{ labelId?, name, abilities, reason }`: add a label, or change one's name (not a built-in's) and preset ticks. */
export const rpcSaveAccessLabel: RpcHandler = async (ctx, input) => {
  const o = fields(input);
  return access.saveLabel(ctx.db, actorOf(ctx), { labelId: o["labelId"], name: o["name"], abilities: o["abilities"], reason: o["reason"] }, ctx.now);
};

/** Anyone signed in: their own ticks and label, for the menu (card C1). Nothing about anyone else. */
export const rpcGetMyAccess: RpcHandler = async (ctx) => {
  const s = ctx.session;
  if (!s) throw new Error("NOT_LOGGED_IN");
  const row = await ctx.db.maybeOne<{ access_label: string | null; name: string | null }>(
    "select st.access_label, l.name from ops.staff st left join ops.access_labels l on l.label_id = st.access_label where st.staff_id = $1",
    [s.staffId],
  );
  return { abilities: [...(s.abilities ?? [])], label: row?.access_label ?? null, labelName: row?.name ?? null };
};

// The corrections notice (the owner, Dec 12): whoever holds the Audit log tick sees the tills and days someone
// else corrected since they last pressed Seen. Who may call is the contract's (rpc-ops.json; `audit` in rpc-access.json).
const viewerOf = (ctx: RpcContext) => {
  const s = ctx.session;
  if (!s) throw new Error("NOT_LOGGED_IN");
  return { staffId: s.staffId };
};
export const rpcGetCorrectionNotices: RpcHandler = async (ctx) => notices.list(ctx.db, viewerOf(ctx), ctx.now);
export const rpcMarkCorrectionsSeen: RpcHandler = async (ctx) => notices.markSeen(ctx.db, viewerOf(ctx), ctx.now);
