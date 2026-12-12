// The two RPCs of attendance corrections (card P4-10), the Operations app's own (ADR-0023; listed in
// ops/contracts/rpc-ops.json). An admin or a manager (card R4, ADR-0037): the router applies the
// contract's role rule before these run, and each handler checks again, so a mistake in the contract
// file cannot open them; whose day a manager may touch is checked by the module, from the session and
// the person's current role. Identity is ctx.session, never an argument: an `actorId` or `role` in the
// input is ignored.
import { requireAbility } from "../../auth/abilities";
import * as corrections from "../../modules/attendance-corrections";
import type { RpcContext, RpcHandler } from "../types";

function fixer(ctx: RpcContext): corrections.Actor {
  requireAbility(ctx.session, "schedule.manage"); // card B2
  const s = ctx.session as NonNullable<RpcContext["session"]>;
  return { staffId: s.staffId, role: s.role, ...(s.abilities ? { abilities: s.abilities } : {}) };
}

/** Admin or manager: one person's day as the correction sheet shows it. */
export const rpcGetAttendanceDay: RpcHandler = (ctx, staffId, date) => {
  const actor = fixer(ctx);
  return corrections.getDay(ctx.db, staffId, date, ctx.now, actor);
};

/** Admin or manager: set one person's day to what really happened; with `giveTo`, give the shift to someone else. */
export const rpcCorrectAttendance: RpcHandler = (ctx, input) => {
  const actor = fixer(ctx);
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("input is required");
  const i = input as Record<string, unknown>;
  if (i["giveTo"] !== undefined) {
    return corrections.give(ctx.db, { staffId: i["staffId"], date: i["date"], giveTo: i["giveTo"], reason: i["reason"] }, actor.staffId, ctx.now, actor.role);
  }
  return corrections.correct(
    ctx.db,
    { staffId: i["staffId"], date: i["date"], status: i["status"], scheduledStart: i["scheduledStart"], scheduledEnd: i["scheduledEnd"], actualStart: i["actualStart"], actualEnd: i["actualEnd"], reason: i["reason"] },
    actor.staffId,
    ctx.now,
    actor.role,
  );
};
