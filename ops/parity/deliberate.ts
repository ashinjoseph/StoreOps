// Deliberate differences from the old app made by card R2 (the review before real data, Dec 5). Stated
// once, here; each is applied in one place (run.ts or worlds.ts), counted, and printed with every run.
// The old app (src/*.gs) is not changed by the card, so where the new app now answers differently on
// purpose, the comparison says exactly how, and checks the new answer against that, never "anything goes".
import { payViewerRefusal } from "../src/auth/roles";
import { ERROR_PREFIXED } from "../src/rpc/registry";
import { addDays, parseDate, wallClock } from "../src/lib/dates";
import { roundMoney } from "../src/lib/money";
import type { Outcome } from "./old-world";

// ── The report link (A4 with A12; ADR-0035) ────────────────

/**
 * The fictional report secret the harness gives the new side (base64url, 43 characters: the shape of a real
 * one). Not a secret: it exists only in the parity databases.
 */
export const PARITY_REPORT_SECRET = "PARITY-fictional-report-key-0123456789abcde";

export const REPORT_LINK_RULE =
  "the report link carries the new app's secret: every pair gives the new side the report secret (public_report_secret, a fictional value) and adds k=<that value> to public_report_url on BOTH sides (the fixture's value and any case's, before the pair is used; a blank stays blank), so both apps send the same link in the same message; the public pages' payloads are compared through the module (no route, no k)";

/** `url` with `k=<secret>` added as its last query parameter, before any trailing spaces; a blank stays blank. */
export function withReportKey(url: string, secret: string = PARITY_REPORT_SECRET): string {
  if (url.trim() === "") return url;
  const m = /^(.*?)(\s*)$/s.exec(url) as RegExpExecArray;
  const body = m[1] as string;
  return `${body}${body.includes("?") ? "&" : "?"}k=${secret}${m[2] as string}`;
}

// ── Pay is seen by an admin or a payroll admin only (A3) ───

export const PAY_RULE =
  "pay is seen by an admin or a payroll admin only: for a step called by anyone else (a manager, an employee), the old answer is compared with rateAtAttendance removed from every record of another person, and rpcGetPaymentHistory's old answer cut to the caller's own payments (the new app sends no one else's); commissions are pay (card R5): an rpcGetCommissionRuns or rpcGetCommissionRules the old app answered to anyone else (a manager) must be refused by the new app, in the router's words for a role it does not list (FORBIDDEN: requires admin or payroll_admin, got <role>, with the call's own prefix where it has one)";

const PAY_VIEWERS = ["admin", "payroll_admin"];
/** Card R5: the commission reads the old app answered a manager, refused by the new app. */
const COMMISSION_READS = ["rpcGetCommissionRuns", "rpcGetCommissionRules"];

/** The old answer as the new app must answer it for this caller, and whether the rule changed anything. */
export function payView(rpc: string, old: Outcome, caller: { staffId: string; role: string } | null): { outcome: Outcome; applied: boolean } {
  if (caller === null || PAY_VIEWERS.includes(caller.role) || old.kind !== "ok") return { outcome: old, applied: false };
  if (COMMISSION_READS.includes(rpc)) {
    return { outcome: { kind: "error", message: (ERROR_PREFIXED.has(rpc) ? `${rpc}: ` : "") + payViewerRefusal(caller.role) }, applied: true };
  }
  let applied = false;
  let value = old.value;
  if (rpc === "rpcGetPaymentHistory" && Array.isArray(value)) {
    const own = value.filter((p) => p !== null && typeof p === "object" && (p as { staffId?: unknown }).staffId === caller.staffId);
    if (own.length !== value.length) applied = true;
    value = own;
  }
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x === null || typeof x !== "object") return x;
    const o = x as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      if (k === "rateAtAttendance" && typeof o["staffId"] === "string" && o["staffId"] !== caller.staffId) {
        applied = true;
        continue;
      }
      out[k] = walk(v);
    }
    return out;
  };
  value = walk(value);
  return { outcome: { kind: "ok", value }, applied };
}

// ── Nobody hands cash to themselves (A2) ───────────────────

export const SELF_HANDOVER_WORDS = "You cannot hand cash to yourself: choose who is taking it.";

export const SELF_HANDOVER_RULE = `a handover to oneself is refused: an rpcRecordCashHandover whose giver (fromStaffId, else the caller) is its receiver (toStaffId, else the cash manager) and that the old app recorded must be refused by the new app with "${SELF_HANDOVER_WORDS}"; the case's later steps and tables are not compared, and the new side must leave cash_handovers and cash_handover_items as they were`;

/** Whether a step is a handover to oneself, as both apps resolve the giver and the receiver. */
export function isSelfHandover(rpc: string, input: unknown, callerId: string | null, cashManagerId: string | null): boolean {
  if (rpc !== "rpcRecordCashHandover" || callerId === null) return false;
  const i = (input !== null && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const from = String(i["fromStaffId"] || callerId);
  const to = String(i["toStaffId"] || cashManagerId || "").trim();
  return to !== "" && from === to;
}

/** The new side's answer to a self handover the old app recorded: null when it is the declared refusal, else the difference. */
export function selfHandoverRefused(n: Outcome): string | null {
  return n.kind === "error" && n.message === SELF_HANDOVER_WORDS ? null : `expected the refusal "${SELF_HANDOVER_WORDS}"; answered ${n.kind === "ok" ? "ok" : JSON.stringify(n)}`;
}

// ── Hours from tills stop at midnight (card K9, ADR-0046) ──

export const MIDNIGHT_CAP_RULE =
  "hours counted from tills stop at the end of the day's own Toronto date (card K9, the owner, Dec 11): for an attendance day the case completed (a fresh attendance.complete audit row on the old side) whose old actual_end is after 00:00 Toronto on the date after the day's own (the date in its id), the old row is compared as the new app must hold it: actual_end that midnight, hours_worked the old hours less the hours after it (rounded to cents), notes with \"Till closed at HH:MM on Ddd Mmm D; paid hours stop at midnight: H.HHh.\" appended (after \" | \" when there were notes), and that audit row's after with those hours and cap {capped, at, tillEnd, hoursUncapped}; every other column and row is compared as before, and a day that closed by its midnight is not touched";

interface CapRows {
  rows: Record<string, unknown>[];
}
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number): string => String(n).padStart(2, "0");

/**
 * MIDNIGHT_CAP_RULE, on the OLD side's rows of attendance and audit_log (in place, before keying), given every
 * old row of both tables and which audit rows this case wrote. Returns the days it applied to.
 */
export function midnightCapOld(attendance: CapRows | null, audit: CapRows | null, fresh: (auditRow: Record<string, unknown>) => boolean): string[] {
  if (!attendance || !audit) return [];
  const completes = audit.rows.filter((r) => r["action"] === "attendance.complete" && r["target_type"] === "attendance" && fresh(r));
  const applied: string[] = [];
  for (const a of attendance.rows) {
    const id = String(a["attendance_id"]);
    const log = completes.find((r) => r["target_id"] === id);
    const m = /^A_(\d{4})(\d{2})(\d{2})_/.exec(id);
    if (!log || !m || a["actual_end"] === null || a["actual_end"] === undefined) continue;
    const end = new Date(a["actual_end"] as string | Date);
    const cap = addDays(parseDate(`${m[1]}-${m[2]}-${m[3]}`) as Date, 1);
    if (!(end.getTime() > cap.getTime())) continue;
    const before = Number(a["hours_worked"]);
    const hours = roundMoney(before - (end.getTime() - cap.getTime()) / 3_600_000);
    const w = wallClock(end);
    const sentence = `Till closed at ${p2(w.hour)}:${p2(w.minute)} on ${WEEKDAYS[w.dow]} ${MONTHS[w.month - 1]} ${w.day}; paid hours stop at midnight: ${hours.toFixed(2)}h.`;
    a["actual_end"] = a["actual_end"] instanceof Date ? cap : cap.toISOString();
    a["hours_worked"] = typeof a["hours_worked"] === "number" ? hours : hours.toFixed(2);
    a["notes"] = (a["notes"] ? String(a["notes"]) + " | " : "") + sentence;
    const after = JSON.parse(String(log["after"])) as Record<string, unknown>;
    log["after"] = JSON.stringify({ ...after, hoursWorked: hours, cap: { capped: true, at: cap.toISOString(), tillEnd: end.toISOString(), hoursUncapped: before } });
    applied.push(id);
  }
  return applied;
}

/** Every rule of this file, for the report. */
export const DELIBERATE_RULES: readonly { name: string; text: string }[] = [
  { name: "REPORT_LINK_RULE", text: REPORT_LINK_RULE },
  { name: "PAY_RULE", text: PAY_RULE },
  { name: "SELF_HANDOVER_RULE", text: SELF_HANDOVER_RULE },
  { name: "MIDNIGHT_CAP_RULE", text: MIDNIGHT_CAP_RULE },
];
