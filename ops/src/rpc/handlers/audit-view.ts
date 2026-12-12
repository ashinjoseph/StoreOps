// The audit log screen's one call (card P4-13). It exists only in the Operations app (ADR-0023;
// ops/contracts/rpc-ops.json). Who may call is the contract's `roles` (admin), applied by the router before
// this runs; the check is made here as well, in case the contract is ever wrong. Identity is ctx.session,
// never an argument: a `role` or `actorId` in the page's input is only ever read as a filter on the log.
// The module reads and writes nothing else and takes no lock; reading the log is not itself logged.
import { requireAbility } from "../../auth/abilities";
import * as auditView from "../../modules/audit-view";
import * as staffChangeLog from "../../modules/staff-change-log";
import type { RpcHandler } from "../types";

/** Admin only: one page of the audit log, newest first, filtered as `input` says. */
export const rpcGetAuditLog: RpcHandler = async (ctx, input) => {
  requireAbility(ctx.session, "audit"); // card B2
  return auditView.page(ctx.db, input);
};

/**
 * Admin only (card R9): the database's own record of changes to people's role, rate, on/off switch, tills and
 * PIN (ops.staff_change_log), newest first, and how many of the last 90 days' were made outside the app.
 */
export const rpcGetStaffChangeLog: RpcHandler = async (ctx, input) => {
  requireAbility(ctx.session, "audit"); // card B2
  return staffChangeLog.page(ctx.db, ctx.session, input);
};
