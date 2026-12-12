// The two RPCs of till corrections (card P4-12a), the Operations app's own (ADR-0023; listed in
// ops/contracts/rpc-ops.json). An admin or a manager (card R5, ADR-0037): the router applies the
// contract's role rule before these run, and each handler checks again, so a mistake in the contract
// file cannot open them; whose till a manager may correct is checked by the module, from the session
// and the cashier's current role. Identity is ctx.session, never an argument: an `actorId` or `role`
// in the input is ignored.
import { requireAbility } from "../../auth/abilities";
import * as corrections from "../../modules/till-corrections";
import type { RpcContext, RpcHandler } from "../types";

function fixer(ctx: RpcContext): { staffId: string; role: string } {
  requireAbility(ctx.session, "tills.others"); // card B2
  const s = ctx.session as NonNullable<RpcContext["session"]>;
  return { staffId: s.staffId, role: s.role, ...(s.abilities ? { abilities: s.abilities } : {}) };
}

/** The figures the correction sheet may send; anything else in the input is dropped. */
const FIELDS = [
  "sessionId",
  "openingFloat",
  "closingCashCounted",
  "cashSales",
  "creditCardSales",
  "debitCardSales",
  "cardTotalSales",
  "miscCashSales",
  "miscCreditSales",
  "miscDebitSales",
  "miscCardSales",
  "miscNotes",
  "lottoReserveCounted",
  "lottoTopupFromTill",
  "lottoReserveNote",
  "notes",
  "reason",
] as const;

/** Admin or manager: one closed till as the correction sheet shows it. */
export const rpcGetTillCorrection: RpcHandler = async (ctx, sessionId) => {
  const actor = fixer(ctx);
  return corrections.getCorrection(ctx.db, sessionId, await ctx.config(), ctx.now, actor);
};

/** Admin or manager: set a closed till's figures to what was really counted and sold. */
export const rpcCorrectTillSession: RpcHandler = async (ctx, input) => {
  const actor = fixer(ctx);
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("input is required");
  const i = input as Record<string, unknown>;
  const picked: corrections.TillCorrectionInput = {};
  for (const k of FIELDS) if (Object.prototype.hasOwnProperty.call(i, k) && i[k] !== undefined) picked[k] = i[k];
  return corrections.correct(ctx.db, picked, actor.staffId, await ctx.config(), ctx.now, actor.role);
};
