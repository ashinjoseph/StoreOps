// Card R9: who the app says is acting, told to the database for its staff change log (migration 0023).
//
// The trigger on ops.staff copies current_setting('ops.actor') into every ops.staff_change_log row it writes.
// The app sets it, transaction-local, right before each statement that inserts or updates a staff row: the
// session's staff id for a signed-in call, a tool's name ("tool:pin:set") for a tool. A row with no actor was
// therefore written by something that is not the app's own code path, and the Audit log screen says so.
//
// Why here and not once in the router: a setting in the router's transaction would be one more round trip on
// every call, reads included, for the three statements that need it (staff-admin.ts create and update, pin.ts
// setPin). A session-level setting folded into the sign-in check would cost nothing, but it would outlive the
// call on a pooled connection (Hyperdrive), so it is not used. test/staff-change-log.test.ts holds every
// INSERT or UPDATE of ops.staff in ops/src and ops/tools to calling actAs first.
//
// Honest limit: anyone holding the app's database login can set this too. The row still exists, names the
// fields and the database login, and cannot be removed by that login.
import type { Db } from "./client";
import { isTx } from "./tx";

/** The setting the trigger reads. */
export const ACTOR_SETTING = "ops.actor";
/** What a tool calls itself: never a staff id. */
export const TOOL_PREFIX = "tool:";

/** Tell the database who is acting for the rest of this transaction. Throws outside withTransaction (the setting would end with the statement). */
export async function actAs(db: Db, actor: string): Promise<void> {
  if (!isTx(db)) throw new Error("actAs must be called inside withTransaction");
  if (typeof actor !== "string" || actor.trim() === "") throw new Error("actAs: who is acting is required");
  await db.query("select set_config('ops.actor', $1, true)", [actor]);
}
