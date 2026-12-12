// Deliveries and the driver's run (card P5-07): the Operations app's own calls (ops/contracts/rpc-ops.json).
// Identity and role are the session's, never an argument. The router applies the contract's roles; the module
// checks the rest (a run's driver may decide on it and act on its stops; a manager or admin may act on any).
//
//   rpcGetDeliveries        admin, manager   a day's deliveries, its runs and the people who can drive
//   rpcRefreshDeliveries    admin, manager   copy the website's deliveries in now
//   rpcGetMyDeliveryRuns    anyone           my runs of a day: proposed (to approve) and approved (to drive)
//   rpcDecideDeliveryRun    anyone           approve or reject a proposed run (its driver, a manager, an admin)
//   rpcSetDeliveryEta, rpcCheckDeliveryId, rpcMarkDelivered, rpcMarkDeliveryFailed
//                           anyone           a stop of an approved run (its driver, a manager, an admin)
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
  return { day, deliveries: await deliveries.deliveriesOn(ctx.db, day), runs: await deliveries.runsOn(ctx.db, day), drivers: await deliveries.drivers(ctx.db) };
};

export const rpcRefreshDeliveries: RpcHandler = async (ctx) => {
  who(ctx);
  return deliveries.refresh(ctx.db, await tillDeps(ctx));
};

export const rpcGetMyDeliveryRuns: RpcHandler = async (ctx, input) => {
  const s = who(ctx);
  const day = dayOf(ctx, input);
  return { day, runs: await deliveries.runsOn(ctx.db, day, { driverStaffId: s.staffId, statuses: ["proposed", "approved"] }) };
};

export const rpcDecideDeliveryRun: RpcHandler = async (ctx, input) => {
  const s = who(ctx);
  const i = obj(input);
  return deliveries.decide(ctx.db, { runId: i["runId"], approve: i["approve"], reason: i["reason"] }, actor(s), ctx.now);
};

export const rpcSetDeliveryEta: RpcHandler = async (ctx, input) => {
  const s = who(ctx);
  const i = obj(input);
  return deliveries.setEta(ctx.db, { deliveryId: i["deliveryId"], eta: i["eta"] }, actor(s), ctx.now, { config: await ctx.config(), env: ctx.env, fetch: ctx.fetch });
};

export const rpcCheckDeliveryId: RpcHandler = async (ctx, input) => deliveries.checkId(ctx.db, { deliveryId: obj(input)["deliveryId"] }, actor(who(ctx)), ctx.now);

export const rpcMarkDelivered: RpcHandler = async (ctx, input) => deliveries.markDelivered(ctx.db, { deliveryId: obj(input)["deliveryId"] }, actor(who(ctx)), ctx.now);

export const rpcMarkDeliveryFailed: RpcHandler = async (ctx, input) => {
  const i = obj(input);
  return deliveries.markFailed(ctx.db, { deliveryId: i["deliveryId"], reason: i["reason"] }, actor(who(ctx)), ctx.now);
};
