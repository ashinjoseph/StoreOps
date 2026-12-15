// Deliveries, read and marked (card P5-07; ADR-0056): the Operations app's own calls (ops/contracts/rpc-ops.json).
// Identity and ticks are the session's, never an argument. Every call needs the Deliveries tick (the router checks
// it; the module checks it again for the marks).
//
//   rpcGetDeliveries        a day's deliveries, as last read, with the marks made here
//   rpcRefreshDeliveries    read the till's deliveries now
//   rpcSetDeliveryEta       the arrival time
//   rpcMarkDeliveryOut      out for delivery
//   rpcMarkDelivered        delivered, with what was collected at the door
//   rpcMarkDeliveryFailed   could not deliver, with one of the till's four reasons (and a note)
import * as deliveries from "../../deliveries/deliveries";
import type { Session } from "../../auth/types";
import type { RpcContext, RpcHandler } from "../types";
import { sleep } from "./till-link";

function who(ctx: RpcContext): Session {
  if (ctx.session === null) throw new Error("NOT_LOGGED_IN");
  return ctx.session;
}
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
function dayOf(ctx: RpcContext, input: unknown): string {
  const d = obj(input)["day"];
  if (d === undefined || d === null || d === "") return deliveries.torontoDay(ctx.now);
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error("The day must be written yyyy-mm-dd.");
  return d;
}
async function tillDeps(ctx: RpcContext) {
  const began = performance.now();
  return { config: await ctx.config(), env: ctx.env, fetch: ctx.fetch, now: ctx.now, sleep, elapsedMs: () => performance.now() - began };
}
const actor = (s: Session): deliveries.Actor => ({ staffId: s.staffId, role: s.role, ...(s.abilities ? { abilities: s.abilities } : {}) });

export const rpcGetDeliveries: RpcHandler = async (ctx, input) => {
  who(ctx);
  const day = dayOf(ctx, input);
  return { day, deliveries: await deliveries.deliveriesOn(ctx.db, day) };
};

export const rpcRefreshDeliveries: RpcHandler = async (ctx) => {
  who(ctx);
  return deliveries.refresh(ctx.db, await tillDeps(ctx));
};

export const rpcSetDeliveryEta: RpcHandler = async (ctx, input) => {
  const i = obj(input);
  return deliveries.setEta(ctx.db, { deliveryId: i["deliveryId"], eta: i["eta"] }, actor(who(ctx)), ctx.now);
};

export const rpcMarkDeliveryOut: RpcHandler = async (ctx, input) => deliveries.markOut(ctx.db, { deliveryId: obj(input)["deliveryId"] }, actor(who(ctx)), ctx.now);

export const rpcMarkDelivered: RpcHandler = async (ctx, input) => {
  const i = obj(input);
  return deliveries.markDelivered(ctx.db, { deliveryId: i["deliveryId"], collectedAmount: i["collectedAmount"], collectedMethod: i["collectedMethod"] }, actor(who(ctx)), ctx.now);
};

export const rpcMarkDeliveryFailed: RpcHandler = async (ctx, input) => {
  const i = obj(input);
  return deliveries.markFailed(ctx.db, { deliveryId: i["deliveryId"], reason: i["reason"], note: i["note"] }, actor(who(ctx)), ctx.now);
};
