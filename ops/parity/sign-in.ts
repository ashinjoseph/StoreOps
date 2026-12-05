// Sign-in after card R1 (docs/adr/0034-sign-in-limits-and-known-devices.md). Stated once, here; printed, with
// how often it was used, with every run.
//
// The Operations app deliberately answers some sign-ins differently from the old app, for the same input:
//   1. ANSWERS. A switched-off person is no longer told "Account is inactive" before the PIN is checked: a wrong
//      PIN gets "Invalid name or code" (and is counted), the right PIN "This account is switched off: ask a
//      manager." The name lock's words became "Too many wrong tries for this name. Try again in N minute(s), or
//      ask a manager to let you sign in." So a refused rpcLogin whose OLD words are "Account is inactive" may
//      have any of the new refusal words, and one whose old words are the old lock with N minutes must have the
//      new lock with the same N. Every other answer, refusal or success, is compared exactly.
//   2. AUDIT. A refused sign-in's audit row never holds the typed name: the matched person's id, or "unknown
//      name" and a keyed hash; its details say which limit, and "inactive, wrong_code" for a switched-off
//      person's wrong PIN. So login.fail rows are compared on everything but target_id and details (on both
//      sides, before rows are matched). ops/test/signin-limits.test.ts and auth-login.test.ts pin those two.
//   3. COUNTS. A switched-off person's refusals are counted like anyone's (so a lock cannot tell who has
//      left); the old app never counted them. So login_failures rows of a switched-off person's name are left
//      out on both sides. Everyone else's counts are compared as before.
// Nothing here relaxes a success, a session, or any other RPC or table.
import { connect } from "../src/db/client";
import { MESSAGES } from "../src/auth/limits";
import type { Outcome } from "./old-world";

export const SIGN_IN_RULE =
  "card R1 (ADR-0034): a refused rpcLogin whose old words are \"Account is inactive\" may have any of the new refusal words, and the old lock's words must be the new lock's with the same minutes; login.fail audit rows are compared without target_id and details; login_failures rows of a switched-off person's name are left out on both sides";

/** How often each part changed what was compared, in this run. */
export const signInTally = { answers: 0, auditRows: 0, failureRows: 0 };

const OLD_INACTIVE = "Account is inactive";
const OLD_LOCK = /^Too many failed attempts\. Try again in (\d+) minutes\.$/;
const NEW_REFUSALS = new Set<string>([MESSAGES.refused, MESSAGES.switchedOff]);
const PLACEHOLDER = "<sign-in words: card R1>";

const refusal = (o: Outcome): { error: string } | null => {
  if (o.kind !== "ok" || o.value === null || typeof o.value !== "object") return null;
  const v = o.value as Record<string, unknown>;
  return v["success"] === false && typeof v["error"] === "string" ? { error: v["error"] } : null;
};
const withWords = (o: Outcome, error: string): Outcome => ({ kind: "ok", value: { ...(o as { value: Record<string, unknown> }).value, error } });

/** Part 1, for one step: both outcomes, with the words replaced by one placeholder where the rule allows the difference. */
export function signInAnswers(rpc: string, o: Outcome, n: Outcome): { old: Outcome; new: Outcome } {
  if (rpc !== "rpcLogin") return { old: o, new: n };
  const a = refusal(o);
  const b = refusal(n);
  if (a === null || b === null || a.error === b.error) return { old: o, new: n };
  const lock = OLD_LOCK.exec(a.error);
  const allowed =
    (a.error === OLD_INACTIVE && (NEW_REFUSALS.has(b.error) || /^Too many wrong tries for this name\. Try again in \d+ minutes?, or ask a manager to let you sign in\.$/.test(b.error))) ||
    (lock !== null && b.error === MESSAGES.name(Number(lock[1])));
  if (!allowed) return { old: o, new: n };
  signInTally.answers++;
  return { old: withWords(o, PLACEHOLDER), new: withWords(n, PLACEHOLDER) };
}

interface Rows {
  rows: Record<string, unknown>[];
}

/** Parts 2 and 3, for one table: the two sides' rows as the rule compares them. */
export async function signInRows(table: string, o: Rows, n: Rows, appUrl: string): Promise<void> {
  if (table === "audit_log") {
    for (const side of [o, n]) {
      for (const r of side.rows) {
        if (r["action"] !== "login.fail") continue;
        r["target_id"] = PLACEHOLDER;
        r["details"] = PLACEHOLDER;
        if (side === o) signInTally.auditRows++;
      }
    }
  }
  if (table === "login_failures") {
    const db = await connect(appUrl);
    let off: Set<string>;
    try {
      off = new Set((await db.query<{ k: string }>("select lower(btrim(name)) as k from ops.staff where active = false")).map((r) => r.k));
    } finally {
      await db.close();
    }
    for (const side of [o, n]) {
      const before = side.rows.length;
      side.rows = side.rows.filter((r) => !off.has(String(r["name_key"])));
      signInTally.failureRows += before - side.rows.length;
    }
  }
}
