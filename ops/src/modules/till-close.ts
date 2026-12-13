// The vape close from the till (card P5-03; docs/adr/0051-the-vape-close-reads-the-tills-own-close.md).
//
// The cashier closes and counts on the till, as they already do. The Operations close then reads that
// till shift and records it, so nothing is typed twice and nothing is rounded to the dollar (the owner,
// Dec 12: the vape close was being copied by hand from the till, to the dollar).
//
// Which shift: the matched till store's shifts of the session's day (a shift belongs to the business day
// it was OPENED on), opened by the till login matched to the session's cashier (Staff, Till logins), not
// already used by another close. With several, the one opened nearest the session's own start. The
// till's shift has to be CLOSED and COUNTED there first.
//
// What it records, in the close's own arithmetic (till-sessions.closeFigures, unchanged):
//   cash sales      the till's cash takings, net of cash refunds
//   credit, debit   the till's credit and debit takings, net (one card shape: credit/debit)
//   misc cash       the delivery cash the driver put in this drawer (door_cash), with a note saying so
//   e-transfer      the till's e-transfer takings, net (sales.etransfer_sales, migration 0030): in the day's
//                   sales, never in the drawer, so expected cash is unchanged
//   counted         the till's count
//   end time        the till's close: the day's hours end there, not when this close was recorded
// It is made only when the app's arithmetic gives the till's own expected cash to the cent. Otherwise it
// refuses, in words, and the close is entered by hand as before: an "other" payment (the sales row has
// no column for it), money paid in or out of the drawer, a shift closed without a
// count, a float that differs, or any other difference.
//
// What the till said is kept as it was sent (ops.till_close_snapshots), once, never changed. Nothing is
// written to the till. Identity and permission are the handler's (the cashier who opened, or an admin
// or manager).
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import { formatMoney } from "../lib/money";
import { tillBaseUrl } from "../till/address";
import { maybeSecret } from "../lib/config";
import { tillClientFor } from "../till/index";
import { cents } from "../till/rules";
import type { Shift } from "../till/types";
import { BUDGET_MS, CLIENT_MAX_WAIT_MS, CLIENT_TIMEOUT_MS, MESSAGES, explain, type TillDeps } from "./till-link";
import * as tillSessions from "./till-sessions";

/** Only the vape till has a till system behind it. */
export const COMPANY = "vape";
const DEADLINE_SLACK_MS = 20;

export type LookState =
  | "ready" // a closed, counted shift whose figures the app can record
  | "off" // the till link is switched off
  | "not_configured"
  | "unreachable"
  | "refused"
  | "bad_answer"
  | "no_store" // the till's store is not matched
  | "till_open" // the person's till shift is still open: close it on the till first
  | "not_found" // no shift for them that day
  | "cannot"; // a shift the app cannot record in one tap (words say why): enter it by hand

/** What the close sheet shows, in cents (integers), from the till's own shift. */
export interface TillFigures {
  shiftId: string;
  zNumber: number | null;
  register: string;
  openedAt: string;
  closedAt: string;
  openedBy: string;
  floatCents: number;
  cashCents: number;
  creditCents: number;
  debitCents: number;
  doorCashOrders: number;
  doorCashCents: number;
  /** E-transfer takings, net of refunds (the owner, Dec 12): counted in the day's sales, never in the drawer. */
  etransferCents: number;
  expectedCents: number;
  countedCents: number;
  varianceCents: number;
  note: string | null;
  /** The till changed a sale of this shift after it closed (a void or a method fix): shown, not applied. */
  correctedAt: string | null;
}

export interface Look {
  state: LookState;
  message: string;
  figures: TillFigures | null;
}

interface Found {
  look: Look;
  shift: Shift | null;
  tillStoreId: string | null;
}

const say = (state: LookState, message: string, figures: TillFigures | null = null): Look => ({ state, message, figures });

/** Is the till link set up (address and key)? Shared with the one-tap open (till-open.ts). */
export { isSetUp, readShifts, clock };

function isSetUp(deps: TillDeps): boolean {
  return tillBaseUrl(deps.config.value("till_api_url")) !== null && maybeSecret(deps.env, "till_api_key") !== null;
}

/** A Toronto time of day, "11:01 pm", for the words. */
function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-CA", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit" });
}

async function readShifts(deps: TillDeps, storeId: string, day: string, what: "close" | "open" = "close"): Promise<{ ok: true; shifts: Shift[] } | { ok: false; look: Look }> {
  const client = tillClientFor(deps.env, deps.config, {
    fetch: deps.fetch,
    sleep: deps.sleep,
    now: () => new Date(deps.now.getTime() + deps.elapsedMs()),
    timeoutMs: CLIENT_TIMEOUT_MS,
    maxWaitMs: CLIENT_MAX_WAIT_MS,
  });
  const stop = new AbortController();
  try {
    const work = client.listShifts({ storeId, day });
    work.catch(() => undefined);
    const budget = deps.sleep(BUDGET_MS, stop.signal).then(
      () => "budget" as const,
      () => "budget" as const,
    );
    let first: Awaited<typeof work> | "budget" = await Promise.race([work, budget]);
    while (first === "budget") {
      if (deps.elapsedMs() >= BUDGET_MS - DEADLINE_SLACK_MS) return { ok: false, look: say("unreachable", `The till did not answer in time (8 seconds). Try again, or enter the ${what} by hand.`) };
      first = await work;
    }
    if (!first.ok) {
      const why = explain(first.error);
      return { ok: false, look: say(why.state, why.message + ` You can enter the ${what} by hand.`) };
    }
    return { ok: true, shifts: first.data.shifts };
  } catch {
    return { ok: false, look: say("bad_answer", MESSAGES.badAnswer + ` You can enter the ${what} by hand.`) };
  } finally {
    stop.abort();
  }
}

/** The figures, in cents, or the words saying why this shift cannot be recorded in one tap. */
export function figuresOf(shift: Shift, sessionFloat: number): { ok: true; figures: TillFigures } | { ok: false; why: string } {
  const hand = " Enter the close by hand.";
  if (shift.counted === null || shift.expected === null) return { ok: false, why: "The till's shift was closed without a cash count, so there is nothing to record." + hand };
  if (shift.closed_at === null) return { ok: false, why: "The till's shift has no close time." + hand };
  if (typeof shift.register !== "string" || shift.register.trim() === "") return { ok: false, why: "The till's shift names no register." + hand };
  if (!(Date.parse(shift.closed_at) > Date.parse(shift.opened_at))) return { ok: false, why: "The till's shift closes before it opens." + hand };
  const c = (v: unknown): number | null => cents(v);
  const cash = c(shift.takings.cash.net_total);
  const credit = c(shift.takings.credit.net_total);
  const debit = c(shift.takings.debit.net_total);
  const et = c(shift.takings.etransfer.net_total);
  const etSales = c(shift.takings.etransfer.sales_total);
  const other = c(shift.takings.other.net_total);
  const otherSales = c(shift.takings.other.sales_total);
  const door = c(shift.door_cash.total);
  const paidIn = c(shift.cash_moves.paid_in);
  const paidOut = c(shift.cash_moves.paid_out);
  const fl = c(shift.opening_float);
  const expected = c(shift.expected);
  const counted = c(shift.counted);
  if ([cash, credit, debit, et, etSales, other, otherSales, door, paidIn, paidOut, fl, expected, counted].some((v) => v === null)) {
    return { ok: false, why: "The till sent a figure that is not a number." + hand };
  }
  if ((other as number) !== 0 || (otherSales as number) !== 0) return { ok: false, why: 'This shift took an "other" payment, which the app cannot record.' + hand };
  if ((paidIn as number) !== 0 || (paidOut as number) !== 0) return { ok: false, why: "Money was paid into or out of the drawer in this shift, which the app does not record." + hand };
  if ((cash as number) < 0) return { ok: false, why: "The till's cash sales are below zero for this shift." + hand };
  const sessionFloatCents = Math.round(sessionFloat * 100);
  if ((fl as number) !== sessionFloatCents) {
    return { ok: false, why: `The till's float is ${formatMoney((fl as number) / 100)} and the app's is ${formatMoney(sessionFloat)}.` + hand };
  }
  // The close's own arithmetic on these figures: float + cash sales + misc cash (the door cash).
  const appExpected = sessionFloatCents + (cash as number) + (door as number);
  if (appExpected !== expected) {
    return { ok: false, why: `The till expects ${formatMoney((expected as number) / 100)} in the drawer and the app works out ${formatMoney(appExpected / 100)}.` + hand };
  }
  return {
    ok: true,
    figures: {
      shiftId: shift.shift_id,
      zNumber: shift.z_number,
      register: shift.register,
      openedAt: shift.opened_at,
      closedAt: shift.closed_at,
      openedBy: shift.opened_by.name,
      floatCents: fl as number,
      cashCents: cash as number,
      creditCents: credit as number,
      debitCents: debit as number,
      doorCashOrders: shift.door_cash.orders,
      doorCashCents: door as number,
      etransferCents: et as number,
      expectedCents: expected as number,
      countedCents: counted as number,
      varianceCents: (counted as number) - (expected as number),
      note: shift.close_note,
      correctedAt: shift.last_corrected_at,
    },
  };
}

/** The e-transfer sales of a shift, before refunds, in cents. */
const etSalesOf = (shift: Shift): number | null => cents(shift.takings.etransfer.sales_total);

/** Pick the till shift for an open vape session, or say why there is none to record. */
async function find(db: Db, session: tillSessions.TillSessionRecord, deps: TillDeps): Promise<Found> {
  const none = (look: Look): Found => ({ look, shift: null, tillStoreId: null });
  if (session.company !== COMPANY) return none(say("cannot", "Only the vape till's close can be read from the till."));
  if (session.status !== "open") return none(say("cannot", "This till is already closed."));
  if (!deps.config.boolean("till_enabled")) return none(say("off", MESSAGES.off));
  if (!isSetUp(deps)) return none(say("not_configured", MESSAGES.not_configured));
  const store = await db.maybeOne<{ till_store_id: string }>("select till_store_id::text as till_store_id from ops.till_stores where ended_at is null order by matched_at, match_id limit 1");
  if (store === null) return none(say("no_store", "The till's store is not matched to this store yet (Staff, Till logins). Enter the close by hand."));
  const link = await db.maybeOne<{ till_staff_id: string }>(
    "select till_staff_id::text as till_staff_id from ops.till_staff_links where staff_id = $1 and till_store_id = $2 and ended_at is null",
    [session.staffId, store.till_store_id],
  );
  if (link === null) return none(say("cannot", "This person is not matched to a till login yet (Staff, Till logins). Enter the close by hand."));
  if (session.date === null) return none(say("cannot", "This till has no day." + " Enter the close by hand."));

  const read = await readShifts(deps, store.till_store_id, session.date);
  if (!read.ok) return none(read.look);
  const used = new Set(
    (await db.query<{ till_shift_id: string }>("select till_shift_id::text as till_shift_id from ops.till_close_snapshots where session_id <> $1", [session.sessionId])).map((r) => r.till_shift_id),
  );
  const theirs = read.shifts.filter((s) => s.opened_by.staff_id === link.till_staff_id && !used.has(s.shift_id));
  // A till shift that closed before this session was opened in the app is another session's (closed by hand), never this one's.
  const startedAt = session.startTime ? session.startTime.getTime() : 0;
  const done = theirs.filter((s) => s.status !== "open" && (s.closed_at === null || Date.parse(s.closed_at) > startedAt));
  if (done.length === 0) {
    if (theirs.some((s) => s.status === "open")) return none(say("till_open", "Your shift is still open on the till. Close it and count the cash on the till first, then tap again."));
    return none(say("not_found", `The till has no shift for you on ${session.date}. Check the till, or enter the close by hand.`));
  }
  const start = session.startTime ? session.startTime.getTime() : 0;
  const shift = [...done].sort((a, b) => Math.abs(Date.parse(a.opened_at) - start) - Math.abs(Date.parse(b.opened_at) - start) || a.shift_id.localeCompare(b.shift_id))[0] as Shift;
  const f = figuresOf(shift, session.openingFloat);
  if (!f.ok) return { look: say("cannot", f.why), shift, tillStoreId: store.till_store_id };
  if (session.startTime && Date.parse(f.figures.closedAt) <= session.startTime.getTime()) {
    return { look: say("cannot", "The till's shift closed before this till was opened in the app. Enter the close by hand."), shift, tillStoreId: store.till_store_id };
  }
  if (Date.parse(f.figures.closedAt) > deps.now.getTime() + deps.elapsedMs()) {
    return { look: say("cannot", "The till's close time is in the future. Enter the close by hand."), shift, tillStoreId: store.till_store_id };
  }
  const words = `Closed on the till at ${clock(f.figures.closedAt)}: counted ${formatMoney(f.figures.countedCents / 100)}, expected ${formatMoney(f.figures.expectedCents / 100)}.`;
  return { look: say("ready", words, f.figures), shift, tillStoreId: store.till_store_id };
}

/** What the close sheet shows: the till's figures for this session, or why there are none. Nothing is written. */
export async function look(db: Db, sessionId: unknown, deps: TillDeps): Promise<Look> {
  const session = await tillSessions.getById(db, sessionId);
  if (!session) throw new Error("Session not found: " + String(sessionId));
  return (await find(db, session, deps)).look;
}

export interface CloseFromTillInput {
  sessionId: unknown;
  /** The till shift the person saw: the close is refused if the till's answer now names another. */
  shiftId: unknown;
  actorId: string;
  /** A manager or admin closing someone else's till gives one (the till corrections' check). */
  reason?: unknown;
}

/**
 * Close an open vape session from the till's closed shift: the till is read again now, the shift must be
 * the one the person saw, and its figures go through the close unchanged (till-sessions.close). The
 * snapshot is written in the same transaction.
 */
export async function close(db: Tx, input: CloseFromTillInput, deps: TillDeps): Promise<{ result: tillSessions.CloseResult; figures: TillFigures }> {
  if (typeof input.shiftId !== "string" || input.shiftId === "") throw new Error("shiftId required");
  const session = await tillSessions.getById(db, input.sessionId);
  if (!session) throw new Error("Session not found: " + String(input.sessionId));
  const found = await find(db, session, deps);
  if (found.look.state !== "ready" || found.look.figures === null || found.shift === null || found.tillStoreId === null) throw new Error(found.look.message);
  const f = found.look.figures;
  if (f.shiftId !== input.shiftId) throw new Error("The till's figures changed since they were shown. Look at them again before closing.");

  const door = f.doorCashCents;
  const closeInput: tillSessions.CloseInput = {
    sessionId: session.sessionId,
    actorId: input.actorId,
    cashSales: f.cashCents / 100,
    creditCard: f.creditCents / 100,
    debitCard: f.debitCents / 100,
    miscCash: door / 100,
    miscNotes: door === 0 ? "" : `Delivery cash at the door, ${f.doorCashOrders} order${f.doorCashOrders === 1 ? "" : "s"} (from the till)`,
    physicalCount: f.countedCents / 100,
    notes: f.note ?? "",
    endTime: new Date(f.closedAt),
    fromTill: { shiftId: f.shiftId, zNumber: f.zNumber },
    // E-transfer, when the shift took any (a sale and its refund net to 0 still records 0: the till took one).
    ...(f.etransferCents !== 0 || (etSalesOf(found.shift) ?? 0) !== 0 ? { etransfer: f.etransferCents / 100 } : {}),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  };
  // Everything that could still refuse comes BEFORE the close, because the close sends the "till closed" message.
  // 1. The close's own arithmetic must give the till's expected cash (find() checked; this is the proof).
  const proof = tillSessions.closeFigures(deps.config, {
    company: session.company, openingFloat: session.openingFloat, floatAmount: tillSessions.getExpectedFloat(deps.config, session.company), lottoExpected: 0, prevReserveCounted: null, lottoCounted: 0,
    physicalCount: f.countedCents / 100, cashSales: closeInput.cashSales, creditCard: closeInput.creditCard, debitCard: closeInput.debitCard, miscCash: closeInput.miscCash, miscNotes: closeInput.miscNotes,
  });
  if (Math.round(proof.expectedCash * 100) !== f.expectedCents) throw new Error("The close works out a different expected cash from the till's. Nothing was saved; enter the close by hand.");
  // 2. What the till said, kept (its unique shift id also stops two sessions closing from one till shift at once).
  const s = found.shift;
  await db.query(
    `insert into ops.till_close_snapshots
       (session_id, till_store_id, till_shift_id, z_number, register, opened_at, closed_at, opened_by_till_id, opening_float, expected, counted, variance,
        cash_net, credit_net, debit_net, etransfer_net, other_net, door_cash_orders, door_cash_total, paid_in, paid_out, last_corrected_at, shift, fetched_at, taken_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::jsonb, $24, $25)`,
    [
      session.sessionId, found.tillStoreId, s.shift_id, s.z_number, s.register, s.opened_at, s.closed_at, s.opened_by.staff_id, s.opening_float, s.expected, s.counted,
      (f.countedCents - f.expectedCents) / 100, s.takings.cash.net_total, s.takings.credit.net_total, s.takings.debit.net_total, s.takings.etransfer.net_total, s.takings.other.net_total,
      s.door_cash.orders, s.door_cash.total, s.cash_moves.paid_in, s.cash_moves.paid_out, s.last_corrected_at, JSON.stringify(s), new Date(deps.now.getTime() + deps.elapsedMs()), input.actorId,
    ],
  );
  // 3. The close itself, last.
  const result = await tillSessions.close(db, closeInput, { config: deps.config, now: new Date(deps.now.getTime() + deps.elapsedMs()) });
  return { result, figures: f };
}
