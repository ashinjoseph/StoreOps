// The open and the close (card P3-05b): rpcOpenShift, rpcCloseShift, rpcNotifyShiftOpen. Thin: each
// shapes the page's input the way the old rpc* function in WebApp.gs did, calls the module, and
// shapes the answer. The contract gives all three to any signed-in person; identity is ctx.session,
// never an argument (an `actorId` in the page's input is ignored, as before).
//
// The old rpcOpenShift and rpcCloseShift prefixed every error with "rpcOpenShift: " /
// "rpcCloseShift: ". These handlers do not: the router adds that prefix for the RPCs that had it
// (orchestrator's ruling), so it is not done twice.
//
// None of the three answers carries a Date: rpcOpenShift sends startTime as an ISO string, as before.
import { can } from "../../auth/abilities";
import { DbError } from "../../db/client";
import { wallClock } from "../../lib/dates";
import * as audit from "../../lib/audit";
import * as notifier from "../../modules/notifier";
import * as staff from "../../modules/staff";
import { checkReason } from "../../modules/till-corrections";
import * as tillClose from "../../modules/till-close";
import * as tillOpen from "../../modules/till-open";
import * as tillSessions from "../../modules/till-sessions";
import { sleep } from "./till-link";
import type { RpcContext, RpcHandler } from "../types";
import type { Session } from "../../auth/types";

function who(ctx: RpcContext): Session {
  if (ctx.session === null) throw new Error("NOT_LOGGED_IN");
  return ctx.session;
}

/** `input.key` as the old code read it: a missing or null input object fails with the engine's own message. */
function field(input: unknown, key: string): unknown {
  if (input === undefined || input === null) throw new Error(`Cannot read properties of ${String(input)} (reading '${key}')`);
  return (input as Record<string, unknown>)[key];
}

/** WebApp.gs num_: absent or '' is null (not sent), anything else `Number(v) || 0`. */
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v) || 0);

/**
 * Any signed-in person opens their own till. An admin may name someone else (input.staffId); the
 * actor is still the admin. A manager may not.
 */
export const rpcOpenShift: RpcHandler = async (ctx, input) => {
  const session = who(ctx);
  const staffId = field(input, "staffId") || session.staffId;
  if (staffId !== session.staffId && session.role !== "admin") throw new Error("FORBIDDEN: can only open your own shift");
  const result = await tillSessions.open(
    ctx.db,
    {
      staffId,
      company: field(input, "company"),
      openingCount: Number(field(input, "openingCount")),
      openingNote: field(input, "openingNote") || "",
      actorId: session.staffId,
    },
    { config: await ctx.config(), now: ctx.now },
  );
  if (!result) throw new Error("TillSessions.open returned null");
  return {
    sessionId: result.sessionId,
    company: result.company,
    staffId: result.staffId,
    status: result.status,
    openingFloat: Number(result.openingFloat) || 0,
    startTime: result.startTime ? result.startTime.toISOString() : null,
  };
};

/** The cashier who opened closes; a manager or admin may close anyone's. */
export const rpcCloseShift: RpcHandler = async (ctx, input) => {
  const session = who(ctx);
  const sessionId = field(input, "sessionId");
  const target = await tillSessions.getById(ctx.db, sessionId);
  if (!target) throw new Error("Session not found: " + String(sessionId));
  if (target.staffId !== session.staffId && !can(session, "tills.others")) {
    throw new Error("FORBIDDEN: only the cashier who opened, or an admin/manager, can close this shift");
  }
  // Someone else's till closes through rpcCloseTillFor, which asks for a reason and audits it as a close for them.
  // The old app let an admin or a manager close it here with no reason; the page never did (it calls Close for).
  if (target.staffId !== session.staffId) {
    const owner = await staff.getById(ctx.db, target.staffId);
    const name = owner ? owner.name : target.staffId;
    throw new Error(`This is ${name}'s till: close it with "Close for ${name}", which asks for a reason.`);
  }
  return closeAnswer(await tillSessions.close(ctx.db, closeInputOf(input as Record<string, unknown>, session.staffId), { config: await ctx.config(), now: ctx.now }), input as Record<string, unknown>);
};

/**
 * Admin or manager: close someone else's open till, with a reason (3 to 300 characters, the till
 * corrections' check). The till stays theirs: the cash counted and the day's hours are recorded
 * against them; the caller is the actor on the audit row, which carries the reason. Own tills close
 * through rpcCloseShift, which never asks for a reason.
 */
export const rpcCloseTillFor: RpcHandler = async (ctx, input) => {
  const session = who(ctx);
  if (!can(session, "tills.others")) throw new Error("FORBIDDEN: only an admin or manager can close someone else's till");
  const sessionId = field(input, "sessionId");
  const target = await tillSessions.getById(ctx.db, sessionId);
  if (!target) throw new Error("Session not found: " + String(sessionId));
  if (target.staffId === session.staffId) throw new Error("This is your own till: close it from My Shift.");
  const i = input as Record<string, unknown>;
  const reason = checkReason(i["reason"]);
  return closeAnswer(await tillSessions.close(ctx.db, { ...closeInputOf(i, session.staffId), reason }, { config: await ctx.config(), now: ctx.now }), i);
};

/**
 * Admin or manager: the tills that someone other than the caller left open, with whose they are and
 * since when, so the page can offer "Close for <name>". Nothing is changed.
 */
export const rpcGetOpenTillsToClose: RpcHandler = async (ctx) => {
  const session = who(ctx);
  if (!can(session, "tills.others")) throw new Error("FORBIDDEN: only an admin or manager can close someone else's till");
  const out: Array<{ company: string; sessionId: string; staffId: string; staffName: string; startTime: string | null; openingFloat: number }> = [];
  for (const company of ["cstore", "vape"]) {
    const open = await tillSessions.getOpenForCompany(ctx.db, company);
    if (!open || open.staffId === session.staffId) continue;
    const owner = await staff.getById(ctx.db, open.staffId);
    out.push({ company, sessionId: open.sessionId, staffId: open.staffId, staffName: owner ? owner.name : open.staffId, startTime: open.startTime ? open.startTime.toISOString() : null, openingFloat: Number(open.openingFloat) || 0 });
  }
  return out;
};

// ── The vape close from the till (card P5-03) ──────────────
// Who may: the cashier who opened the till, or an admin or manager; for someone else's till, with a reason
// (rpcCloseTillFor's check). Identity is the session; nothing in the input names who closes.

async function closableBy(ctx: RpcContext, sessionId: unknown): Promise<{ session: Session; own: boolean }> {
  const session = who(ctx);
  const target = await tillSessions.getById(ctx.db, sessionId);
  if (!target) throw new Error("Session not found: " + String(sessionId));
  const own = target.staffId === session.staffId;
  if (!own && !can(session, "tills.others")) throw new Error("FORBIDDEN: only the cashier who opened, or an admin/manager, can close this shift");
  return { session, own };
}

async function tillDeps(ctx: RpcContext) {
  const began = performance.now();
  return { config: await ctx.config(), env: ctx.env, fetch: ctx.fetch, now: ctx.now, sleep, elapsedMs: () => performance.now() - began };
}

/** The till's own figures for an open vape till (read only): what the one-tap close would record, or why it can't. */
export const rpcGetTillClose: RpcHandler = async (ctx, input) => {
  const sessionId = field(input, "sessionId");
  await closableBy(ctx, sessionId);
  return tillClose.look(ctx.db, sessionId, await tillDeps(ctx));
};

/** The one-tap vape open: the person's own open shift on the till today, with its float, or why there is none. Read only. */
export const rpcGetTillOpen: RpcHandler = async (ctx) => {
  const session = who(ctx);
  return tillOpen.look(ctx.db, session.staffId, await tillDeps(ctx));
};

/** Open your own vape till with the float of your open till shift (the one you saw: `shiftId`). */
export const rpcOpenFromTill: RpcHandler = async (ctx, input) => {
  const session = who(ctx);
  const i = (input ?? {}) as Record<string, unknown>;
  const { result, figures } = await tillOpen.open(ctx.db, { staffId: session.staffId, actorId: session.staffId, shiftId: i["shiftId"], openingNote: i["openingNote"] }, await tillDeps(ctx));
  if (!result) throw new Error("TillSessions.open returned null");
  return {
    sessionId: result.sessionId,
    company: result.company,
    staffId: result.staffId,
    status: result.status,
    openingFloat: Number(result.openingFloat) || 0,
    startTime: result.startTime ? result.startTime.toISOString() : null,
    fromTill: figures,
  };
};

/** Close an open vape till from the till's closed shift (the one the person saw: `shiftId`). */
export const rpcCloseFromTill: RpcHandler = async (ctx, input) => {
  const i = (input ?? {}) as Record<string, unknown>;
  const sessionId = field(input, "sessionId");
  const { session, own } = await closableBy(ctx, sessionId);
  const reason = own ? undefined : checkReason(i["reason"]);
  const { result, figures } = await tillClose.close(ctx.db, { sessionId, shiftId: i["shiftId"], actorId: session.staffId, ...(reason === undefined ? {} : { reason }) }, await tillDeps(ctx));
  return { ...closeAnswer(result, i), fromTill: figures };
};

/** What the page's close sheet sends, as the module is given it (the actor is the session, never the payload). */
function closeInputOf(i: Record<string, unknown>, actorId: string): tillSessions.CloseInput {
  return {
    sessionId: i["sessionId"],
    cashSales: Number(i["cashSales"]) || 0,
    // null, not 0, when the page did not send it: the row's card shape follows presence.
    creditCard: num(i["creditCardSales"]),
    debitCard: num(i["debitCardSales"]),
    cashback: Number(i["cashbackPaid"]) || 0,
    miscCash: Number(i["miscCashSales"]) || 0,
    miscCredit: num(i["miscCreditSales"]),
    miscDebit: num(i["miscDebitSales"]),
    cardTotal: num(i["cardTotalSales"]),
    miscCard: num(i["miscCardSales"]),
    miscNotes: i["miscNotes"] || "",
    physicalCount: Number(i["physicalCount"]),
    // null means "the page didn't ask", read as "still at the expected balance".
    lottoCounted: i["lottoCounted"] == null ? null : Number(i["lottoCounted"]),
    lottoTopupFromTill: Number(i["lottoTopupFromTill"]) || 0,
    lottoNote: i["lottoNote"] || "",
    notes: i["closingNote"] || "",
    actorId,
  };
}

/** The close's answer, as the old rpcCloseShift sent it. */
function closeAnswer(result: tillSessions.CloseResult, i: Record<string, unknown>) {
  return {
    sessionId: result.session ? result.session.sessionId : i["sessionId"],
    expectedCash: Number(result.expectedCash) || 0,
    counted: Number(result.counted) || 0,
    variance: Number(result.variance) || 0,
    cashRemoved: Number(result.cashRemoved) || 0,
    floatLeft: Number(result.floatLeft) || 0,
    varianceStatus: result.varianceStatus || "OK",
    lottoReserveCounted: result.lottoReserveCounted,
    lottoReserveShort: Number(result.lottoReserveShort) || 0,
  };
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number): string => String(n).padStart(2, "0");

/** Utilities.formatDate(now, 'America/Toronto', 'EEE d MMM, HH:mm'): "Sat 21 Nov, 09:00". */
function shortWhen(d: Date): string {
  const w = wallClock(d);
  return `${DOW[w.dow]} ${w.day} ${MON[w.month - 1]}, ${p2(w.hour)}:${p2(w.minute)}`;
}

/**
 * Any signed-in person: the WhatsApp "tills opened" notice, sent by the page after an open. The owner
 * (Dec 13): one message when BOTH tills are open, not one per till. So it sends only when the cstore and
 * the vape till are both open on today's (Toronto) day, and only once a day: the first send that goes out
 * leaves a notify.tills_opened audit row, and later opens that day (a second till, a reopen) send nothing.
 * Until then it answers { sent: false, reason: "waiting" }; switched off it answers "disabled" as before.
 * The template's three fields stay (hard rule 7): {{1}} the names ("Cleo Marsh and Dara Vance", or one name
 * when one person opened both), {{2}} "Cstore and Vape", {{3}} the time of the second open. A failed send
 * (anything but switched off) leaves a notify.shift_open_failed audit row and is returned to the page; it
 * never fails the call. `company` is no longer used: which tills are open is read here.
 */
export const rpcNotifyShiftOpen: RpcHandler = async (ctx, _company) => {
  const session = who(ctx);
  const config = await ctx.config();
  if (!config.boolean("notifier_enabled", "false")) return { sent: false, reason: "disabled" };
  // One at a time: two opens at the same moment must not both send.
  await ctx.db.query("select pg_advisory_xact_lock(hashtextextended('ops.notify.tills_opened', 0))");
  const today = wallClock(ctx.now);
  const todayIso = `${today.year}-${p2(today.month)}-${p2(today.day)}`;
  const cstore = await tillSessions.getOpenForCompany(ctx.db, "cstore");
  const vape = await tillSessions.getOpenForCompany(ctx.db, "vape");
  if (!cstore || !vape || cstore.date !== todayIso || vape.date !== todayIso) {
    return { sent: false, reason: "waiting", detail: "The open message goes once both tills are open." };
  }
  const already = await ctx.db.maybeOne<{ n: number }>(
    `select count(*)::int as n from ops.audit_log where action = 'notify.tills_opened' and target_id = $1`,
    [todayIso],
  );
  if (already && already.n > 0) return { sent: false, reason: "already_sent" };
  const people = await ctx.db.query<{ staff_id: string; name: string }>("select staff_id, name from ops.staff where staff_id = any($1)", [[cstore.staffId, vape.staffId]]);
  const nameOf = (id: string) => people.find((p) => p.staff_id === id)?.name || id;
  const names = cstore.staffId === vape.staffId ? nameOf(cstore.staffId) : `${nameOf(cstore.staffId)} and ${nameOf(vape.staffId)}`;
  const label = "Cstore and Vape";
  const when = shortWhen(ctx.now);
  const params = [names, label, when];
  const plain = "🟢 " + names + " opened the " + label + " tills\n🕐 " + when;
  let r: notifier.SendResult | { sent: false; reason: "exception"; detail: string };
  try {
    r = await notifier.sendOp({ config: await ctx.config(), env: ctx.env, fetch: ctx.fetch, db: ctx.db, now: ctx.now }, "shift_open", params, plain);
  } catch (e) {
    if (e instanceof DbError) throw e;
    r = { sent: false, reason: "exception", detail: e instanceof Error ? e.message : String(e) };
  }
  if (r && r.sent) {
    await audit.write(
      ctx.db,
      { actorId: session.staffId, action: "notify.tills_opened", targetType: "notification", targetId: todayIso, details: plain.replace("\n", " · ") },
      { now: ctx.now },
    );
  }
  if (r && !r.sent && !("reason" in r && r.reason === "disabled")) {
    const rows = "results" in r ? r.results : [];
    const why = rows
      .filter((x) => !x.sent)
      .map((x) => x.to + " " + x.reason + (x.detail ? ": " + x.detail : ""))
      .join("; ");
    const detail = "detail" in r ? r.detail : undefined;
    const reason = "reason" in r ? r.reason : undefined;
    await audit.write(
      ctx.db,
      {
        actorId: session.staffId,
        action: "notify.shift_open_failed",
        targetType: "notification",
        targetId: label,
        details: "WhatsApp shift-open NOT sent — " + (why || reason || "no reason") + (detail ? " (" + detail + ")" : ""),
      },
      { now: ctx.now },
    );
  }
  return r;
};
