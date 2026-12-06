// The one small read the Commissions screen makes to say "The Monday run is paused (Settings)." (card P4-13).
// It exists only in the Operations app (ADR-0023; ops/contracts/rpc-ops.json). Settings are for admins only
// (rpcGetSettings), but the people who open the Commissions screen should be told the run is paused; this
// answers that one yes or no and nothing else. Card R5: commissions are hidden from a manager, so the people
// who open that screen are an admin and a payroll admin; the contract lists those two, and the check is made
// here as well, by the one rule for pay (requirePayViewer). The value is the setting commission_run_paused,
// read the way the Monday run reads it.
import { requirePayViewer } from "../../auth/roles";
import type { RpcHandler } from "../types";

export const rpcGetCommissionRunPaused: RpcHandler = async (ctx) => {
  requirePayViewer(ctx.session);
  return { paused: (await ctx.config()).boolean("commission_run_paused") };
};
