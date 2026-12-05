// A till opened again the same day: a deliberate difference (card R4, ADR-0037). Stated once, here;
// counted and printed with every run.
//
// The old app refuses to open a till for a person whose day is already worked ("Cannot reopen"), whose
// day is cancelled ("Uncancel before opening"), or who already had that till earlier the same day
// ("One shift per person per till per day"). The owner decided (Dec 5) that one person can work both
// tills in a day, and the same till twice: the Operations app opens the till and the day reopens.
//
// So a step that calls rpcOpenShift, is refused by the old side with one of those three messages and
// is answered by the new side with the opened session, is that difference, and so is everything that
// follows it in the case: from then on the two worlds hold different days (one has the session, the
// reopened day, their sales and audit rows; the other does not), so that step's answers, every later
// step's answers and the case's tables are not compared. Every step BEFORE it is compared as usual. What
// the new side does there is specified by ops/test/second-till.test.ts (through the real router, with
// sales, reconcile, commissions, cash position and the no-login report). Anything else (another
// message, another RPC, a refusal on the new side too) is compared as before.
import type { Outcome } from "./old-world";

const OLD_REFUSALS = /(is already completed \(status=worked\)\. Cannot reopen\.|is cancelled\. Uncancel before opening\.|One shift per person per till per day)/;

export const SECOND_OPEN_RULE =
  "a till the old app refuses to open because the person's day is worked or cancelled, or because they had that till earlier the same day, and the new app opens (the owner's decision of Dec 5: one person may work both tills, and the same till twice, in a day): from that step to the end of the case nothing is compared, answers or tables; the steps before it are";

/** Whether this step, a call to `rpc`, is the open SECOND_OPEN_RULE declares. */
export function isSecondOpen(rpc: string, old: Outcome, neu: Outcome): boolean {
  return rpc === "rpcOpenShift" && old.kind === "error" && OLD_REFUSALS.test(old.message) && neu.kind === "ok";
}
