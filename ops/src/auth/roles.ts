// Port of Auth.require_ (src/Auth.gs:182-189). Roles come from the session only,
// never from anything the client sent (AGENTS.md hard rule 5).
import { can, requireAbility } from "./abilities";
import { FORBIDDEN_PREFIX, NOT_LOGGED_IN, type Session } from "./types";

/** Throws `NOT_LOGGED_IN` for no session, `FORBIDDEN: requires a or b, got role` for a wrong role. */
export function requireRole(session: Session | null | undefined, allowed: string | readonly string[]): void {
  if (!session) throw new Error(NOT_LOGGED_IN);
  const roles: readonly string[] = typeof allowed === "string" ? [allowed] : allowed;
  if (!roles.includes(session.role)) {
    throw new Error(`${FORBIDDEN_PREFIX}: requires ${roles.join(" or ")}, got ${session.role}`);
  }
}

/** The roles that see everyone's pay (card R2, review A3). */
export const PAY_VIEWER_ROLES: readonly string[] = ["admin", "payroll_admin"];

/**
 * Card R2 (review A3): the one rule for every answer that carries pay (a rate, an amount owed, a payment).
 * True: the caller may see everyone's (an admin or a payroll admin). False: only their own (a manager, an
 * employee, or no session at all). Every place that answers pay asks this, and nothing else.
 */
export function viewerCanSeePay(session: { readonly role: string; readonly abilities?: readonly string[] } | null | undefined): boolean {
  // Card B2: the tick "pay" (held on day one by exactly PAY_VIEWER_ROLES).
  return !!session && can(session, "pay");
}

/** The refusal of a call only a pay viewer may make, in the router's own words for a role it does not list. */
export const payViewerRefusal = (role: string): string => `${FORBIDDEN_PREFIX}: requires ${PAY_VIEWER_ROLES.join(" or ")}, got ${role}`;

/**
 * Card R5: commissions are pay. The commission runs and rules (and whether the Monday run is paused) answer
 * only someone who may see everyone's pay (viewerCanSeePay); anyone else, a manager included, is refused as
 * the router refuses a role outside a contract (NOT_LOGGED_IN with no session).
 */
export function requirePayViewer(session: Session | null | undefined): Session {
  // Card B2: commissions are their own tick (held on day one by exactly PAY_VIEWER_ROLES; the same words).
  return requireAbility(session, "commissions");
}
