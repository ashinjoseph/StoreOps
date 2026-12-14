// Send a day's close message again (the owner, Dec 14: a close message did not arrive, and a re-run of the
// past day, by design, sends none). The message is rebuilt the way the day's own reconcile builds it
// (reconcile.buildRecords over the day's closed tills, from the figures as they stand now, Clover asked for
// the day's windows) and sent by the same sender (reconcile.sendNotifications). Nothing else is written:
// no result rows, no till touched. One audit row, `reconcile.resend`, keeps the reason and what Meta
// answered. Today is allowed too (a message that failed tonight); a day with a till still open is not.
import { DbError } from "../db/client";
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import { endOfDay, formatDate, parseDate } from "../lib/dates";
import { checkReason } from "../lib/reason";
import * as reconcile from "./reconcile";
import * as staff from "./staff";
import * as tillSessions from "./till-sessions";
import { MAX_DAYS_BACK } from "./till-corrections";

export interface ResendInput {
  date?: unknown;
  reason?: unknown;
}

export interface ResendResult {
  date: string;
  sent: boolean;
  whatsapp: reconcile.SendSummary;
  whatsappSummary: string;
}

const DATE_FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;

function checkDate(value: unknown): string {
  const m = typeof value === "string" ? DATE_FORMAT.exec(value) : null;
  if (!m) throw new Error("Enter the date as YYYY-MM-DD.");
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) throw new Error("Enter the date as YYYY-MM-DD.");
  return value as string;
}

/** Rebuild and send `input.date`'s close message. `db` is the caller's transaction. Never throws for Clover or WhatsApp. */
export async function resendDayMessage(db: Tx, deps: reconcile.ReconcileDeps, actorId: string, input: ResendInput): Promise<ResendResult> {
  if (!actorId) throw new Error("actorId required");
  const dateStr = checkDate(input.date);
  const todayStr = formatDate(deps.now);
  if (dateStr > todayStr) throw new Error("That day has not happened yet.");
  if (Math.round((Date.parse(todayStr + "T00:00:00Z") - Date.parse(dateStr + "T00:00:00Z")) / 86_400_000) > MAX_DAYS_BACK) {
    throw new Error(`Cannot send a message for a day more than ${MAX_DAYS_BACK} days ago.`);
  }
  const reason = checkReason(input.reason);

  // One run of the day at a time (the reconcile's own key for the day).
  await db.query("select pg_advisory_xact_lock(hashtextextended('ops.reconcile.day:' || $1, 0))", [dateStr]);
  const day = parseDate(dateStr) as Date;
  const sessions = (await tillSessions.getForDateRange(db, day, endOfDay(day))) || [];
  const open = sessions.find((s) => s.status === "open");
  if (open) {
    const name = (await staff.getAll(db)).find((p) => p.staffId === open.staffId)?.name || open.staffId;
    throw new Error(`${name}'s ${open.company} till from that day is still open: close it first.`);
  }
  const closed = reconcile.closedSessions(sessions);
  if (closed.length === 0) throw new Error(`No closed till on ${dateStr}.`);

  const fallbackEnd = dateStr === todayStr ? deps.now.getTime() : endOfDay(day).getTime();
  const merchants = await reconcile.buildRecords(db, deps, day, closed, fallbackEnd);
  let whatsapp: reconcile.SendSummary;
  try {
    whatsapp = await reconcile.sendNotifications(db, deps, day, merchants);
  } catch (e) {
    if (e instanceof DbError) throw e;
    whatsapp = { sent: false, reason: "exception", detail: e instanceof Error ? e.message : String(e) };
  }
  const summary = reconcile.describeSend(whatsapp);
  await audit.write(
    db,
    { actorId, action: "reconcile.resend", targetType: "validation_results", targetId: dateStr, after: { date: dateStr, reason, sent: whatsapp.sent }, details: reason + " · " + summary },
    { now: deps.now },
  );
  return { date: dateStr, sent: whatsapp.sent, whatsapp, whatsappSummary: summary };
}
