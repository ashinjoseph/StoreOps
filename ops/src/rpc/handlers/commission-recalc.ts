// Recalculating a past week's commissions (card R6, ADR-0038): the Operations app's own calls (ADR-0023;
// listed in ops/contracts/rpc-ops.json). An admin or a payroll admin, the roles of rpcRunCommissionEngine: the
// router applies the contract's role rule before these run, and each handler asks requirePayViewer again, so a
// mistake in the contract file cannot open them (commissions are pay, card R5). Identity is ctx.session, never an
// argument: only the fields named below are read from the input.
//
//   rpcPreviewCommissionRecalc(token, { weekStart })                        writes nothing
//   rpcRecalculateCommissionWeek(token, { weekStart, reason, fingerprint }) applies what the preview showed
//   rpcGetCommissionWeekMarks(token)                                       the run list's marks (read only)
//
// The third is a read the card did not name: the run list must show when a week was last recalculated and
// whether its sales changed since, and rpcGetCommissionRuns cannot carry it (its answer is compared with the
// Apps Script app's by the parity harness and must stay exactly as it is).
import { requirePayViewer } from "../../auth/roles";
import * as recalc from "../../modules/commission-recalc";
import type { RpcContext, RpcHandler } from "../types";

function field(input: unknown, name: string): unknown {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("input is required");
  const i = input as Record<string, unknown>;
  return Object.prototype.hasOwnProperty.call(i, name) ? i[name] : undefined;
}

/** What a recalculation of the week would do: each rule and person, old and new, the totals, and the fingerprint. */
export const rpcPreviewCommissionRecalc: RpcHandler = async (ctx: RpcContext, input) => {
  requirePayViewer(ctx.session);
  return recalc.preview(ctx.db, { weekStart: field(input, "weekStart") }, ctx.now);
};

/** Apply what the preview showed; refused when anything it was worked out from has changed since. */
export const rpcRecalculateCommissionWeek: RpcHandler = async (ctx: RpcContext, input) => {
  const session = requirePayViewer(ctx.session);
  return recalc.apply(ctx.db, { weekStart: field(input, "weekStart"), reason: field(input, "reason"), fingerprint: field(input, "fingerprint") }, session.staffId, ctx.now);
};

/** For the run list: each week's first run, last recalculation (when, who, why) and whether its sales changed since. */
export const rpcGetCommissionWeekMarks: RpcHandler = async (ctx: RpcContext) => {
  requirePayViewer(ctx.session);
  return recalc.weekMarks(ctx.db, ctx.now);
};
