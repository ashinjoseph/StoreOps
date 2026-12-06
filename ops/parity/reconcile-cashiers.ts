// Reconcile after card S1 (review B1; docs/adr/0041-reconcile-reports-each-cashier-and-uses-the-closes-thresholds.md).
// Stated once, here; printed, with how often each part was used, with every run.
//
// The Operations app deliberately reconciles differently from the old app, for the same day:
//   1. STATUS. A cash variance the close calls minor (above variance_ok_threshold, within
//      variance_minor_threshold) is "minor" in reconcile too; the old app said "investigate" (one threshold).
//      So where the NEW side says "minor" and the old says "investigate", the two are the same: in the answers
//      of the reconcile calls (a `status` key), in validation_results.status, and in the message's verdict,
//      where the new side adds " (minor)". "minor" against "OK", or anything else, is still a difference.
//   2. CARDS NOT VERIFIED. With Clover off, a till that entered credit and debit is described as
//      "credit $X · debit $Y, not verified" (and "…, not independently verified" in the cstore template);
//      the old words were "single total" for every till. The new words are compared as the old ones.
//   3. EACH CASHIER. With two or more cashiers in one till group, the new message says the net is "of N
//      cashiers" and adds each cashier's own line ("↳ <name>   var <±$x>   <verdict>", or in the cash
//      parameter " · <name> <±$x> <verdict>"); those are removed and "net var" read as "var" before comparing.
//      The answers carry ADDED keys (`cashiers`; on the no-login page `cashierCount`, `cashierVars`,
//      `rerunAt`), which are removed from the new side before comparing.
// Nothing else is relaxed: every other key, word and figure of these answers, messages and rows is compared
// as before. ops/test/reconcile-cashiers.test.ts (through the real router) is the specification of the new side.
import type { Outcome } from "./old-world";

export const RECONCILE_CASHIERS_RULE =
  "card S1 (ADR-0041): in the reconcile calls' answers, validation_results.status and the reconcile message (the WhatsApp requests and the reconcile.day audit row), the new side's \"minor\" is compared as the old \"investigate\" and its \" (minor)\" is removed; Clover-off card words \"credit $X · debit $Y, not (independently) verified\" are compared as \"single total, …\"; with two or more cashiers in a group the per-cashier lines and \"net … of N cashiers\" are removed; the ADDED answer keys cashiers, cashierCount, cashierVars and rerunAt are removed from the new side";

/** The calls whose answers the rule reads. */
export const RECONCILE_CALLS = new Set(["rpcReconcileDay", "rpcGetReconciliation", "Reconcile.reconcileDay", "PublicReport.build"]);

const ADDED_KEYS = new Set(["cashiers", "cashierCount", "cashierVars", "rerunAt"]);
const MONEY = String.raw`\$[\d,]+\.\d{2}`;
const VERDICT = "(?:OK|minor|investigate)";

/** How often each part changed what was compared, in this run. */
export const reconcileTally = { answers: 0, rows: 0, messages: 0 };

/** One text of the message as the old app wrote it, when it differs from it only as the rule declares. */
export function oldWords(text: string): string {
  return (
    text
      // 3. Each cashier: the lines (a newline, an audit row's " | ", or a flattened template's single space before them).
      .replace(new RegExp(String.raw`(?:\n| \| | )↳ [^\n|↳]*? {1,3}var [+-]${MONEY} {1,3}${VERDICT}`, "g"), "")
      // ... the cash parameter's entries, and its "net … of N cashiers".
      .replace(new RegExp(String.raw`\(net var ([+-]${MONEY}) of \d+ cashiers\) (✅|⚠️)(?: · [^·]+? [+-]${MONEY} ${VERDICT}| · \+\d+ more off| · \d+ OK)*`, "g"), "(var $1) $2")
      .replace(new RegExp(String.raw`net var ([+-]${MONEY}) of \d+ cashiers`, "g"), "var $1")
      // 2. The card words.
      .replace(new RegExp(String.raw`credit ${MONEY} · debit ${MONEY}, not (independently )?verified`, "g"), "single total, not $1verified")
      // 1. The verdict.
      .replace(/ \(minor\)/g, "")
  );
}

function walkStrings(v: unknown, fn: (s: string) => string): unknown {
  if (typeof v === "string") return fn(v);
  if (Array.isArray(v)) return v.map((x) => walkStrings(x, fn));
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walkStrings(x, fn)]));
  return v;
}

/** An answer of a reconcile call with the rule applied (a copy); anything else comes back as it was. */
function answerView(value: unknown, side: "old" | "new"): { value: unknown; changed: boolean } {
  let changed = false;
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x === null || typeof x !== "object") return x;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) {
      if (side === "new" && ADDED_KEYS.has(k)) {
        changed = true;
        continue;
      }
      if (side === "new" && k === "status" && v === "minor") {
        changed = true;
        out[k] = "investigate";
        continue;
      }
      out[k] = walk(v);
    }
    return out;
  };
  return { value: walk(value), changed };
}

/** Both outcomes of one step, with the rule applied where it applies. */
export function reconcileAnswers(rpc: string, o: Outcome, n: Outcome): { old: Outcome; new: Outcome } {
  if (!RECONCILE_CALLS.has(rpc) || o.kind !== "ok" || n.kind !== "ok") return { old: o, new: n };
  const a = answerView(o.value, "old");
  const b = answerView(n.value, "new");
  if (b.changed) reconcileTally.answers++;
  return { old: { kind: "ok", value: a.value }, new: { kind: "ok", value: b.value } };
}

/** The WhatsApp requests of one step, with the message's words read as the old app's. */
export function reconcileOutbound<T>(rpc: string, requests: T): T {
  if (!RECONCILE_CALLS.has(rpc)) return requests;
  const before = JSON.stringify(requests);
  const after = walkStrings(requests, oldWords) as T;
  if (JSON.stringify(after) !== before) reconcileTally.messages++;
  return after;
}

interface Rows {
  rows: Record<string, unknown>[];
}

/** The two sides' rows of one table as the rule compares them (in place, as sign-in.ts does). */
export function reconcileRows(table: string, o: Rows, n: Rows): void {
  if (table === "validation_results") {
    for (const r of n.rows) {
      if (r["status"] === "minor") {
        r["status"] = "investigate";
        reconcileTally.rows++;
      }
    }
  }
  if (table === "audit_log") {
    for (const side of [o, n]) {
      for (const r of side.rows) {
        if (r["action"] !== "reconcile.day" || typeof r["details"] !== "string") continue;
        const was = r["details"];
        r["details"] = oldWords(was);
        if (side === n && r["details"] !== was) reconcileTally.rows++;
      }
    }
  }
}
