// The two RPCs of missed shifts (card P4-12b), the Operations app's own (ADR-0023; listed in
// ops/contracts/rpc-ops.json). An admin or a manager (card R4, ADR-0037): the router applies the
// contract's role rule before these run, and each handler checks again, so a mistake in the contract
// file cannot open them; a manager may enter an employee's shift only (the module checks, from the
// person's current role), and is shown no rate and nothing owed. Identity is ctx.session, never an
// argument: an `actorId` or `role` in the input is dropped.
import { requireRole } from "../../auth/roles";
import * as missed from "../../modules/missed-shifts";
import type { RpcContext, RpcHandler } from "../types";

function fixer(ctx: RpcContext): { staffId: string; role: string } {
  requireRole(ctx.session, ["admin", "manager"]);
  const s = ctx.session as NonNullable<RpcContext["session"]>;
  return { staffId: s.staffId, role: s.role };
}

/** A manager is shown no rate and nothing owed (null here means "left out", and payHidden says so). */
function forRole(res: missed.MissedShiftResult, role: string): missed.MissedShiftResult & { payHidden?: boolean } {
  if (role === "admin") return res;
  return { ...res, attendance: { ...res.attendance, rateAtAttendance: null, owed: null }, payHidden: true };
}

/** What the entry sheet may send; anything else in the input is dropped. */
const FIELDS = [
  "staffId",
  "company",
  "date",
  "startTime",
  "endTime",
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

function pick(input: unknown): missed.MissedShiftInput {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("input is required");
  const i = input as Record<string, unknown>;
  const picked: missed.MissedShiftInput = {};
  for (const k of FIELDS) if (Object.prototype.hasOwnProperty.call(i, k) && i[k] !== undefined) picked[k] = i[k];
  return picked;
}

/** Admin or manager: what entering this shift would write and answer, writing nothing. */
export const rpcPreviewMissedShift: RpcHandler = async (ctx, input) => {
  const actor = fixer(ctx);
  return forRole(await missed.preview(ctx.db, pick(input), actor.staffId, await ctx.config(), ctx.now, actor.role), actor.role);
};

/** Admin or manager: enter a shift that was never opened or closed in the app. */
export const rpcEnterMissedShift: RpcHandler = async (ctx, input) => {
  const actor = fixer(ctx);
  return forRole(await missed.enter(ctx.db, pick(input), actor.staffId, await ctx.config(), ctx.now, actor.role), actor.role);
};
