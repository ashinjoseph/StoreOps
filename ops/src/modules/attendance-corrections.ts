// Attendance corrections: an admin sets a past day to what really happened (card P4-10). NEW in the
// Operations app (ADR-0023): in the Apps Script app an admin edited the attendance tab by hand, so
// there is nothing to port and nothing for the parity harness to compare; the unit tests in
// ops/test/attendance-corrections.test.ts are the specification.
//
// The owner's two cases:
//   1. someone left early and the other person stayed: both days get their real times;
//   2. a scheduled person did not show and a stand-in worked who was never scheduled: the no-show's
//      day is cancelled and the stand-in's day is added, as worked.
//
// A correction sets the day to exactly what the input says (every field, prefilled by the page from
// getDay); it is not a patch. Payroll pays hours_worked x rate_at_attendance, so a correction changes
// what the person is owed, and the answer says by how much for this one day.
//
// Blank is not zero (ADR-0004). Unlike attendance.ts's reader (which keeps the old app's
// `Number(x) || 0`), this module reads the row itself so that a blank hours_worked,
// rate_at_attendance or hourly_rate is null in the answer and in the audit row, and a blank current
// rate is written as NULL, never 0. One exception, on purpose: a rate_at_attendance of exactly 0 is
// not treated as a snapshot to keep. schedule() and openOrPromote() write 0 there as the old code's
// stand-in for "no rate yet", so keeping it would pay a corrected day nothing; a correction takes the
// person's current rate instead (NULL when that is blank).
//
// Locks, in this order, inside the router's one transaction: the person's staff row, then the day's
// attendance row (when it exists). payShifts and Payments.undo lock the staff row first too, so a
// correction and a payment of the same person are serialised: either the payment reads the
// corrected hours, or the correction sees the payment and is refused. Two corrections of one person
// and day wait for each other, so the row is created once and the second updates it.
//
// Never touched: till sessions, sales, payments, payment items, bonuses. Nothing is deleted.
//
// Card R4 (ADR-0037), the owner: "manager should be able to create or edit shift that is in progress,
// like remove a shift, replace it, or even edit previous ones":
//   - WHO: an admin, anyone's day; a manager, an employee's day only, never their own and never another
//     manager's, a payroll admin's or an admin's (checked here from the actor's role and the person's
//     CURRENT role, read under the staff row lock). A manager is shown no rate, no amount paid and
//     nothing owed (payHidden), as on the Staff screen.
//     Card R5 (ADR-0037, "Changed (Dec 6, the owner)": "A manager should be able to fix his shift also"):
//     a manager may now also correct their OWN day and another manager's; still never an admin's or a
//     payroll admin's. Pay follows viewerCanSeePay: hidden from a manager on anyone else's day, shown on
//     their own. A manager's correction of their own day is audited with details beginning "Own day: ".
//   - a day IN PROGRESS can be corrected: its start (and scheduled times) changed while its till stays
//     open (status in_progress); given an end (worked) or made "did not work" only when no till of that
//     person is open that day.
//   - "Started at HH:MM, still working": today's empty or scheduled day becomes in progress from that
//     time with no till (status in_progress).
//   - "Give this shift to…" (give): person A's day moved to person B in one step.
import { ROLES, type Role } from "../auth/types";
import { ticksColumns } from "../auth/held";
import { ABILITY_IDS, abilitiesFrom, can, holdsMoreThan } from "../auth/abilities";
import type { Db } from "../db/client";
import { lockRow, type Tx } from "../db/tx";
import * as audit from "../lib/audit";
import { diffHours, formatDate, parseDate } from "../lib/dates";
import { attendanceId } from "../lib/ids";
import { roundMoney } from "../lib/money";
import { checkReason as sharedCheckReason } from "../lib/reason";
import { viewerCanSeePay } from "../auth/roles";
import * as attendance from "./attendance";

/** How far back a day can be corrected. */
export const MAX_DAYS_BACK = 370;
/** A worked day may start this long before its Toronto midnight or after the next one. */
const EDGE_MS = 6 * 3_600_000;
/** The longest day a correction accepts. */
const MAX_SPAN_MS = 24 * 3_600_000;
/** Notes are capped at this many characters; the newest text is kept (see capNotes). */
export const NOTES_CAP = 2000;
export { REASON_MAX, REASON_MIN } from "../lib/reason";

export interface CorrectionRecord {
  attendanceId: string;
  status: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  /** ISO strings; null when blank. */
  actualStart: string | null;
  actualEnd: string | null;
  hoursWorked: number | null;
  rateAtAttendance: number | null;
  hoursBasis: string | null;
  notes: string | null;
}

/** The whole row, as the audit row holds it. */
export interface FullRecord extends CorrectionRecord {
  staffId: string;
  date: string;
  createdBy: string | null;
  createdAt: string | null;
  modifiedBy: string | null;
  modifiedAt: string | null;
}

export interface DaySession {
  sessionId: string;
  company: string;
  status: string;
  startTime: string | null;
  endTime: string | null;
}

export interface AttendanceDay {
  staffId: string;
  name: string;
  active: boolean;
  date: string;
  record: CorrectionRecord | null;
  currentRate: number | null;
  /** null for a manager (left out: payHidden). */
  paid: number | null;
  tillSessions: DaySession[];
  canCorrect: boolean;
  blockedBy: string | null;
  /** A till of this person is open that day: only the start (and the scheduled times) can change. */
  tillOpen: boolean;
  /** The caller is a manager: the rates, the amount paid and the owed figures are left out (null). */
  payHidden: boolean;
}

/** Who is correcting: the session's person and role (never from the input). */
export interface Actor {
  staffId: string;
  role: string;
  /** The actor's ticks (card B2); absent: their role's day-one ticks. */
  abilities?: readonly string[];
}

/** Server-side callers that are not a person's request (and the old tests) act as an admin. */
const SYSTEM: Actor = { staffId: "", role: "admin" };

export const MANAGER_REFUSAL = "A manager cannot correct an admin's day: ask an admin.";
/** How the audit row's details begin when a manager corrects their own day (card R5). */
export const OWN_DAY_MARK = "Own day: ";

/**
 * Whether this actor may act on this person's day (or till: till-corrections.ts). Card R5: an admin,
 * anyone's; a manager, their own, an employee's and another manager's, by the person's CURRENT role;
 * never an admin's or a payroll admin's (nor a person whose role is unknown).
 */
export function actorMayFix(actor: Actor, person: { staff_id: string; role: string | null; abilities?: string[] | null; tick_rows?: number }): boolean {
  // Per-person access (card B2; the owner's answer 4): your own, or a person who holds nothing you lack. On day
  // one this is card R5's rule (an admin, anyone's; a manager, their own, an employee's or another manager's).
  if (actor.staffId !== "" && person.staff_id === actor.staffId) return can(actor, "schedule.manage") || can(actor, "tills.others");
  const role = (person.role || "").trim();
  if (!(ROLES as readonly string[]).includes(role) && !person.tick_rows) return holdsMoreThan(actor, ABILITY_IDS).length === 0;
  return holdsMoreThan(actor, abilitiesFrom(role as Role, person.abilities ?? null, person.tick_rows ?? 0)).length === 0;
}

/** Why this actor may not correct this person's day, or null (actorMayFix). */
export function whoseDayRefusal(actor: Actor, person: { staff_id: string; role: string | null }): string | null {
  return actorMayFix(actor, person) ? null : MANAGER_REFUSAL;
}

/** Pay on this person's day is left out for this actor: everyone's but their own, unless they see everyone's (viewerCanSeePay). */
export const payHiddenFor = (actor: Actor, staffId: string): boolean => !viewerCanSeePay(actor) && !(actor.staffId !== "" && actor.staffId === staffId);

/** The audit details: `mark` first when a manager acts on their own day or till (card R5), else as they are. */
export const markOwn = (actor: Actor, staffId: string, mark: string, details: string): string =>
  !can(actor, "access") && actor.staffId !== "" && actor.staffId === staffId ? mark + details : details;

export interface CorrectionInput {
  staffId?: unknown;
  date?: unknown;
  status?: unknown;
  scheduledStart?: unknown;
  scheduledEnd?: unknown;
  actualStart?: unknown;
  actualEnd?: unknown;
  reason?: unknown;
  /** "Give this shift to…": the person who takes the day over (give). */
  giveTo?: unknown;
}

export interface CorrectionResult {
  record: CorrectionRecord;
  created: boolean;
  owedBefore: number | null;
  owedAfter: number | null;
  /** The caller is a manager: the rate and the owed figures are null (left out, not "no rate"). */
  payHidden?: boolean;
}

export interface GiveResult {
  /** A's day, now cancelled ("Given to <B>"). */
  given: CorrectionResult;
  /** B's day, created or updated ("Taken over from <A>"). */
  taken: CorrectionResult;
  /** B had a scheduled day whose times were replaced by A's: those times, else null. */
  replacedSchedule: { scheduledStart: string | null; scheduledEnd: string | null } | null;
  payHidden?: boolean;
}

interface Row {
  attendance_id: string;
  staff_id: string;
  date: string;
  scheduled_start: string | null;
  scheduled_end: string | null;
  actual_start: Date | null;
  actual_end: Date | null;
  hours_worked: number | null;
  rate_at_attendance: number | null;
  status: string;
  notes: string | null;
  created_by: string | null;
  created_at: Date | null;
  modified_by: string | null;
  modified_at: Date | null;
  hours_basis: string | null;
}

interface Person {
  staff_id: string;
  name: string;
  active: boolean;
  hourly_rate: number | null;
  role: string | null;
}

const COLUMNS =
  "attendance_id, staff_id, date, scheduled_start, scheduled_end, actual_start, actual_end, hours_worked, rate_at_attendance, status, notes, created_by, created_at, modified_by, modified_at, hours_basis";

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
const blankToNull = (v: string | null): string | null => {
  const s = (v ?? "").toString().trim();
  return s === "" ? null : s;
};

function toRecord(r: Row): CorrectionRecord {
  return {
    attendanceId: r.attendance_id,
    status: (r.status || "").trim() || "scheduled",
    scheduledStart: blankToNull(r.scheduled_start),
    scheduledEnd: blankToNull(r.scheduled_end),
    actualStart: iso(r.actual_start),
    actualEnd: iso(r.actual_end),
    hoursWorked: r.hours_worked,
    rateAtAttendance: r.rate_at_attendance,
    hoursBasis: blankToNull(r.hours_basis),
    notes: r.notes === null || r.notes === "" ? null : r.notes,
  };
}

function toFull(r: Row): FullRecord {
  return {
    ...toRecord(r),
    staffId: r.staff_id,
    date: r.date,
    createdBy: blankToNull(r.created_by),
    createdAt: iso(r.created_at),
    modifiedBy: blankToNull(r.modified_by),
    modifiedAt: iso(r.modified_at),
  };
}

/** What one day is worth: hours x rate, rounded; null when either factor is blank. */
export function dayValue(r: Pick<CorrectionRecord, "hoursWorked" | "rateAtAttendance"> | null): number | null {
  if (!r || r.hoursWorked === null || r.rateAtAttendance === null) return null;
  return roundMoney(r.hoursWorked * r.rateAtAttendance);
}

// ── Reads ──────────────────────────────────────────────────

async function readPerson(db: Db, staffId: string): Promise<Person | null> {
  return db.maybeOne<Person>(`select s.staff_id, s.name, s.active, s.hourly_rate, s.role, ${ticksColumns("s")} from ops.staff s where s.staff_id = $1`, [staffId]);
}

async function readRow(db: Db, id: string): Promise<Row | null> {
  return db.maybeOne<Row>(`select ${COLUMNS} from ops.attendance where attendance_id = $1`, [id]);
}

/** The person's till sessions of that day: those filed under the day's attendance id, and any of theirs dated that day. */
async function readSessions(db: Db, id: string, staffId: string, date: string): Promise<DaySession[]> {
  const rows = await db.query<{ session_id: string; company: string; status: string; start_time: Date | null; end_time: Date | null }>(
    `select session_id, company, status, start_time, end_time from ops.till_sessions
      where attendance_id = $1 or (staff_id = $2 and date = $3)
      order by start_time nulls last, session_id collate "C"`,
    [id, staffId, date],
  );
  return rows.map((s) => ({ sessionId: s.session_id, company: s.company, status: (s.status || "").trim() || "open", startTime: iso(s.start_time), endTime: iso(s.end_time) }));
}

// ── Checks ─────────────────────────────────────────────────

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" that is a real calendar day, or null. (lib/dates parseDate rolls 02-30 over to March: not here.) */
export function realDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = DAY.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return value;
}

/** Whole calendar days from `a` to `b` (both "YYYY-MM-DD"). */
export function daysBetween(a: string, b: string): number {
  const ms = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

const midnightOf = (day: string): Date => parseDate(day) as Date;
const nextDay = (day: string): string => {
  const t = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + 1));
  return t.toISOString().slice(0, 10);
};

/** Why a day cannot be corrected because of its date, or null. */
function dateRefusal(day: string, now: Date): string | null {
  const today = formatDate(now);
  if (day > today) return "Use the schedule for a day that has not happened yet.";
  if (daysBetween(day, today) > MAX_DAYS_BACK) return `Cannot correct a day more than ${MAX_DAYS_BACK} days ago.`;
  return null;
}

const paidRefusal = (paid: number, payHidden = false): string =>
  payHidden ? "Cannot correct: this day has been paid, in part or in full. Ask an admin." : "Cannot correct: $" + paid.toFixed(2) + " has been paid against this day. Undo the payment first.";
const tillRefusal = (name: string): string => "Close " + name + "'s till first.";

// The one reason rule (ops/src/lib/reason.ts, card S4), in the words this module has always given.
const checkReason = (value: unknown): string => sharedCheckReason(value);

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isBlank = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function checkScheduled(start: unknown, end: unknown): { start: string | null; end: string | null } {
  const one = (v: unknown, label: string): string | null => {
    if (isBlank(v)) return null;
    const s = typeof v === "string" ? v.trim() : "";
    if (!HHMM.test(s)) throw new Error(`${label} must be blank or a time as HH:MM (24-hour, 00:00 to 23:59).`);
    return s;
  };
  const a = one(start, "Scheduled start");
  const b = one(end, "Scheduled end");
  if ((a === null) !== (b === null)) throw new Error("Give both scheduled times, or neither (not scheduled).");
  if (a !== null && b !== null && minutes(b) <= minutes(a)) throw new Error("The scheduled end must be after the scheduled start.");
  return { start: a, end: b };
}

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

/**
 * A strict instant: an ISO date-time with `Z` or an offset, every field in range (no 02-30, no 24:00).
 * attendance.parseInstant is not used: it reads zoneless text as Toronto and anything else as
 * `new Date` does (which rolls 02-30 over), which suits a port, not a new rule.
 */
export function readInstant(value: unknown, label: string): Date {
  const m = typeof value === "string" ? INSTANT.exec(value.trim()) : null;
  if (!m) throw new Error(`${label} must be a date and time with its zone, such as 2026-06-01T09:00:00-04:00.`);
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
  const s = m[6] === undefined ? 0 : Number(m[6]);
  const ms = m[7] === undefined ? 0 : Number(m[7].padEnd(3, "0"));
  const offH = m[10] === undefined ? 0 : Number(m[10]);
  const offM = m[11] === undefined ? 0 : Number(m[11]);
  const wall = new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms));
  const inRange =
    wall.getUTCFullYear() === y && wall.getUTCMonth() === mo - 1 && wall.getUTCDate() === d && h <= 23 && mi <= 59 && s <= 59 && offH <= 14 && offM <= 59;
  if (!inRange) throw new Error(`${label} is not a real date and time.`);
  const sign = m[9] === "-" ? -1 : 1;
  return new Date(wall.getTime() - sign * (offH * 60 + offM) * 60_000);
}

/** Whether `typed` (to the minute, no seconds) is `stored` as the sheet shows it, or exactly `stored`. */
function sameMinute(typed: Date, stored: Date | null): boolean {
  if (!(stored instanceof Date)) return false;
  if (typed.getTime() === stored.getTime()) return true;
  return typed.getTime() % 60_000 === 0 && Math.floor(stored.getTime() / 60_000) * 60_000 === typed.getTime();
}

function checkActual(day: string, startValue: unknown, endValue: unknown, now: Date): { start: Date; end: Date; hours: number } {
  if (isBlank(startValue) || isBlank(endValue)) throw new Error("A worked day needs its actual start and end.");
  const start = readInstant(startValue, "The actual start");
  const end = readInstant(endValue, "The actual end");
  if (end.getTime() <= start.getTime()) throw new Error("The actual end must be after the actual start.");
  if (end.getTime() - start.getTime() > MAX_SPAN_MS) throw new Error("A day cannot be longer than 24 hours.");
  const from = midnightOf(day).getTime() - EDGE_MS;
  const until = midnightOf(nextDay(day)).getTime() + EDGE_MS;
  if (start.getTime() < from || start.getTime() >= until) throw new Error(`The actual start must be on ${day} (Toronto time), or within 6 hours of it.`);
  if (end.getTime() > now.getTime()) throw new Error("The actual end cannot be in the future.");
  return { start, end, hours: roundMoney(diffHours(start, end)) };
}

/** The start of a day still in progress: a real instant with its zone, not in the future, on that Toronto day or within 6 hours of it. */
function checkStart(day: string, startValue: unknown, now: Date): Date {
  if (isBlank(startValue)) throw new Error("Give the time they started.");
  const start = readInstant(startValue, "The actual start");
  const from = midnightOf(day).getTime() - EDGE_MS;
  const until = midnightOf(nextDay(day)).getTime() + EDGE_MS;
  if (start.getTime() < from || start.getTime() >= until) throw new Error(`The actual start must be on ${day} (Toronto time), or within 6 hours of it.`);
  if (start.getTime() > now.getTime()) throw new Error("The start cannot be in the future.");
  return start;
}

/** Appends "Corrected: <reason>" (after " | " when there are notes), keeping at most NOTES_CAP characters: the newest text, behind "…". */
export function capNotes(existing: string | null, reason: string): string {
  const note = (existing ? existing + " | " : "") + "Corrected: " + reason;
  return note.length <= NOTES_CAP ? note : "…" + note.slice(note.length - (NOTES_CAP - 1));
}

// ── The calls ──────────────────────────────────────────────

/** A record as a manager is shown it: no rate (null here means "left out", and payHidden says so). */
const withoutPay = (r: CorrectionRecord): CorrectionRecord => ({ ...r, rateAtAttendance: null });

/** What the correction sheet shows before anything is changed. (rpcGetAttendanceDay) */
export async function getDay(db: Db, staffId: unknown, date: unknown, now: Date, actor: Actor = SYSTEM): Promise<AttendanceDay> {
  const person = typeof staffId === "string" && staffId !== "" ? await readPerson(db, staffId) : null;
  if (!person) throw new Error("Staff not found: " + String(staffId));
  const refusal = whoseDayRefusal(actor, person);
  if (refusal) throw new Error(refusal);
  const day = realDay(date);
  if (!day) throw new Error("date is not a readable date");
  const id = attendanceId(midnightOf(day), person.staff_id);
  const payHidden = payHiddenFor(actor, person.staff_id);

  const row = await readRow(db, id);
  const sessions = await readSessions(db, id, person.staff_id, day);
  const paid = await attendance.paidAmount(db, id);
  const record = row ? toRecord(row) : null;
  const tillOpen = sessions.some((s) => s.status === "open");

  // A day in progress can be corrected (its start while a till is open; its end once none is): card R4.
  let blockedBy = dateRefusal(day, now);
  if (!blockedBy && paid > 0) blockedBy = paidRefusal(paid, payHidden);

  return {
    staffId: person.staff_id,
    name: person.name,
    active: person.active === true,
    date: day,
    record: record && payHidden ? withoutPay(record) : record,
    currentRate: payHidden ? null : person.hourly_rate,
    paid: payHidden ? null : paid,
    tillSessions: sessions,
    canCorrect: blockedBy === null,
    blockedBy,
    tillOpen,
    payHidden,
  };
}

/** Set one person's day to what really happened. (rpcCorrectAttendance) */
export async function correct(db: Tx, input: CorrectionInput, actorId: string, now: Date, actorRole = "admin"): Promise<CorrectionResult> {
  if (!actorId) throw new Error("actorId required");
  const actor: Actor = { staffId: actorId, role: actorRole };

  // 1. The person, locked first: every correction and payment of this person waits here. Whose day it
  //    is decides whether a manager may (their CURRENT role, read under the lock).
  const staffId = input.staffId;
  const exists = typeof staffId === "string" && staffId !== "" && (await lockRow(db, "staff", staffId));
  const person = exists ? await readPerson(db, staffId as string) : null;
  if (!person) throw new Error("Staff not found: " + String(staffId));
  const refusal = whoseDayRefusal(actor, person);
  if (refusal) throw new Error(refusal);
  const payHidden = payHiddenFor(actor, person.staff_id);

  // 2. The day: real, today or earlier in Toronto, not too long ago.
  const day = realDay(input.date);
  if (!day) throw new Error("date is not a readable date");
  const byDate = dateRefusal(day, now);
  if (byDate) throw new Error(byDate);

  // 3. Why.
  const reason = checkReason(input.reason);

  // 4. Nothing paid against it.
  const id = attendanceId(midnightOf(day), person.staff_id);
  await lockRow(db, "attendance", id);
  const before = await readRow(db, id);
  const paid = await attendance.paidAmount(db, id);
  if (paid > 0) throw new Error(paidRefusal(paid, payHidden));

  // 5. What it becomes. With a till of theirs open that day, only the start can change (it stays in
  //    progress); an end, or "did not work", waits for the till to close.
  const status = input.status;
  if (status !== "worked" && status !== "cancelled" && status !== "in_progress") throw new Error("status must be worked, cancelled or in_progress.");
  const sessions = await readSessions(db, id, person.staff_id, day);
  const tillOpen = sessions.some((s) => s.status === "open");
  if (tillOpen && status !== "in_progress") throw new Error(tillRefusal(person.name));
  const was = before ? (before.status || "").trim() || "scheduled" : null;
  if (status === "in_progress" && was !== "in_progress") {
    // "Started at HH:MM, still working": today only, on an empty or a scheduled day.
    if (day !== formatDate(now)) throw new Error("Only today's day can be started as still working: give it an end time instead.");
    if (was !== null && was !== "scheduled") throw new Error("This day is " + (was === "worked" ? "already worked" : "marked did not work") + ": correct its times instead.");
  }

  // 6. What was planned.
  const scheduled = checkScheduled(input.scheduledStart, input.scheduledEnd);

  // 7 and 8. What happened.
  let actualStart: Date | null = null;
  let actualEnd: Date | null = null;
  let hours: number | null = null;
  let rate: number | null = before ? before.rate_at_attendance : null;
  if (status === "worked") {
    const actual = checkActual(day, input.actualStart, input.actualEnd, now);
    actualStart = actual.start;
    actualEnd = actual.end;
    hours = actual.hours;
    // Card S1: the sheet shows times to the minute, so a worked day saved with its times unchanged comes
    // back without its seconds (09:00:37 as 09:00). Those are the times it already has: they, and its
    // hours, are kept as they are (a day saved unchanged changes nothing but its notes).
    if (was === "worked" && before && sameMinute(actual.start, before.actual_start) && sameMinute(actual.end, before.actual_end)) {
      actualStart = before.actual_start;
      actualEnd = before.actual_end;
      hours = before.hours_worked === null ? hours : Number(before.hours_worked);
    }
    // A snapshot is kept; a blank or a 0 (the old code's "no rate yet") takes the current rate, NULL when that is blank.
    if (!(rate !== null && rate > 0)) rate = person.hourly_rate === null ? null : Number(person.hourly_rate);
  } else if (status === "in_progress") {
    // In progress: the start only; no end, and hours 0 as an in-progress day holds them (the till's
    // close, or a correction with an end, completes it).
    actualStart = checkStart(day, input.actualStart, now);
    hours = 0;
  } else if (sessions.length > 0) {
    throw new Error(person.name + " opened a till that day: it was worked. Correct the times instead.");
  }

  // 9 and 10. Write it.
  const notes = capNotes(before ? before.notes : null, reason);
  await writeDay(db, id, person.staff_id, day, before, { status, scheduled, actualStart, actualEnd, hours, rate, notes }, actorId, now);
  const after = (await readRow(db, id)) as Row;

  // 11. One audit row with the whole record before and after.
  await audit.write(
    db,
    { actorId, action: "attendance.correct", targetType: "attendance", targetId: id, before: before ? toFull(before) : null, after: toFull(after), details: markOwn(actor, person.staff_id, OWN_DAY_MARK, reason) },
    { now },
  );

  const record = toRecord(after);
  if (payHidden) return { record: withoutPay(record), created: before === null, owedBefore: null, owedAfter: null, payHidden: true };
  return { record, created: before === null, owedBefore: before ? dayValue(toRecord(before)) : null, owedAfter: dayValue(record) };
}

interface DayValues {
  status: string;
  scheduled: { start: string | null; end: string | null };
  actualStart: Date | null;
  actualEnd: Date | null;
  hours: number | null;
  rate: number | null;
  notes: string;
}

/** Update the day (marked modified) or create it (`A_<yyyyMMdd>_<staff>`), with the pay basis cleared. */
async function writeDay(db: Tx, id: string, staffId: string, day: string, before: Row | null, v: DayValues, actorId: string, now: Date): Promise<void> {
  if (before) {
    await db.query(
      `update ops.attendance set status = $2, scheduled_start = $3, scheduled_end = $4, actual_start = $5, actual_end = $6,
         hours_worked = $7, rate_at_attendance = $8, hours_basis = null, notes = $9, modified_by = $10, modified_at = $11
       where attendance_id = $1`,
      [id, v.status, v.scheduled.start, v.scheduled.end, v.actualStart, v.actualEnd, v.hours, v.rate, v.notes, actorId, now],
    );
  } else {
    await db.query(
      `insert into ops.attendance (attendance_id, staff_id, date, scheduled_start, scheduled_end, actual_start, actual_end,
         hours_worked, rate_at_attendance, status, notes, created_by, created_at, modified_by, modified_at, hours_basis)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, null, null, null)`,
      [id, staffId, day, v.scheduled.start, v.scheduled.end, v.actualStart, v.actualEnd, v.hours, v.rate, v.status, v.notes, actorId, now],
    );
  }
}

/** Appends `text` to the notes (after " | "), capped as capNotes caps them. */
function appendNotes(existing: string | null, text: string): string {
  const note = (existing ? existing + " | " : "") + text;
  return note.length <= NOTES_CAP ? note : "…" + note.slice(note.length - (NOTES_CAP - 1));
}

/**
 * "Give this shift to…" (the owner's "replace"): person A's day moves to person B, with the same
 * scheduled and actual times, in one step (rpcCorrectAttendance with `giveTo`). Allowed when A's day is
 * scheduled, in progress or worked, A had no till that day (the till's cash and sales are in A's name)
 * and nothing is paid against it; and B has no day, or a scheduled one (its times are replaced) or a
 * cancelled one, no till that day and nothing paid. The whose-day rule applies to both. A's day
 * becomes cancelled ("Given to <B>"), its actual times and hours cleared, its schedule kept; B's is
 * created or updated ("Taken over from <A>"), with B's own rate as a correction takes it (never A's;
 * blank stays blank), the hours of a worked day the span of its times, the pay basis cleared. Two
 * audit rows, `attendance.give` and `attendance.take`, each naming the other day.
 */
export async function give(db: Tx, input: CorrectionInput, actorId: string, now: Date, actorRole = "admin"): Promise<GiveResult> {
  if (!actorId) throw new Error("actorId required");
  const actor: Actor = { staffId: actorId, role: actorRole };
  const aId = input.staffId;
  const bId = input.giveTo;
  if (typeof aId !== "string" || aId === "") throw new Error("Staff not found: " + String(aId));
  if (typeof bId !== "string" || bId === "") throw new Error("Choose who takes the shift.");
  if (aId === bId) throw new Error("Choose someone else to take the shift.");

  // Both staff rows, in id order (a payment of either waits; two gives cannot deadlock).
  const [first, second] = aId < bId ? [aId, bId] : [bId, aId];
  const firstExists = await lockRow(db, "staff", first);
  const secondExists = await lockRow(db, "staff", second);
  const a = firstExists || secondExists ? await readPerson(db, aId) : null;
  if (!a) throw new Error("Staff not found: " + aId);
  const b = await readPerson(db, bId);
  if (!b) throw new Error("Staff not found: " + bId);
  for (const p of [a, b]) {
    const refusal = whoseDayRefusal(actor, p);
    if (refusal) throw new Error(refusal);
  }
  // Pay is left out per day: a manager sees their own day's, nobody else's (card R5).
  const hiddenA = payHiddenFor(actor, a.staff_id);
  const hiddenB = payHiddenFor(actor, b.staff_id);

  const day = realDay(input.date);
  if (!day) throw new Error("date is not a readable date");
  const byDate = dateRefusal(day, now);
  if (byDate) throw new Error(byDate);
  const reason = checkReason(input.reason);

  const idA = attendanceId(midnightOf(day), a.staff_id);
  const idB = attendanceId(midnightOf(day), b.staff_id);
  for (const id of idA < idB ? [idA, idB] : [idB, idA]) await lockRow(db, "attendance", id);
  const beforeA = await readRow(db, idA);
  const beforeB = await readRow(db, idB);

  // A: a day to give, no till, nothing paid.
  const statusA = beforeA ? (beforeA.status || "").trim() || "scheduled" : null;
  if (!beforeA || statusA === "cancelled") throw new Error(a.name + " has no shift that day to give.");
  if ((await readSessions(db, idA, a.staff_id, day)).length > 0) {
    throw new Error(
      a.name + " opened a till that day, so its cash and sales are in " + a.name + "'s name and the shift cannot be given away. Close that till if it is open, then correct the two days: " + a.name + "'s, and " + b.name + "'s.",
    );
  }
  const paidA = await attendance.paidAmount(db, idA);
  if (paidA > 0) throw new Error(paidRefusal(paidA, hiddenA));

  // B: nothing that day, or only a scheduled or cancelled day; no till; nothing paid.
  const statusB = beforeB ? (beforeB.status || "").trim() || "scheduled" : null;
  if (statusB === "in_progress" || statusB === "worked") throw new Error(b.name + " already " + (statusB === "worked" ? "worked" : "is working") + " that day: correct the two days instead.");
  if ((await readSessions(db, idB, b.staff_id, day)).length > 0) throw new Error(b.name + " opened a till that day: correct the two days instead.");
  const paidB = await attendance.paidAmount(db, idB);
  if (paidB > 0) throw new Error(paidRefusal(paidB, hiddenB));

  // B's day: A's times; B's own rate (a snapshot over 0 is kept, else the current rate; blank stays blank).
  const status = statusA as string;
  const actualStart = status === "scheduled" ? null : beforeA.actual_start;
  const actualEnd = status === "worked" ? beforeA.actual_end : null;
  const hours = status === "worked" && actualStart && actualEnd ? roundMoney(diffHours(actualStart, actualEnd)) : 0;
  let rate: number | null = beforeB ? beforeB.rate_at_attendance : null;
  if (!(rate !== null && rate > 0)) rate = b.hourly_rate === null ? null : Number(b.hourly_rate);
  const scheduled = { start: blankToNull(beforeA.scheduled_start), end: blankToNull(beforeA.scheduled_end) };
  const replacedSchedule = statusB === "scheduled" ? { scheduledStart: blankToNull(beforeB!.scheduled_start), scheduledEnd: blankToNull(beforeB!.scheduled_end) } : null;

  await writeDay(
    db,
    idA,
    a.staff_id,
    day,
    beforeA,
    { status: "cancelled", scheduled, actualStart: null, actualEnd: null, hours: null, rate: beforeA.rate_at_attendance, notes: appendNotes(beforeA.notes, "Given to " + b.name + ": " + reason) },
    actorId,
    now,
  );
  await writeDay(db, idB, b.staff_id, day, beforeB, { status, scheduled, actualStart, actualEnd, hours, rate, notes: appendNotes(beforeB ? beforeB.notes : null, "Taken over from " + a.name + ": " + reason) }, actorId, now);
  const afterA = (await readRow(db, idA)) as Row;
  const afterB = (await readRow(db, idB)) as Row;

  await audit.write(
    db,
    { actorId, action: "attendance.give", targetType: "attendance", targetId: idA, before: toFull(beforeA), after: { ...toFull(afterA), givenTo: idB }, details: markOwn(actor, a.staff_id, OWN_DAY_MARK, reason) },
    { now },
  );
  await audit.write(
    db,
    { actorId, action: "attendance.take", targetType: "attendance", targetId: idB, before: beforeB ? toFull(beforeB) : null, after: { ...toFull(afterB), takenFrom: idA }, details: markOwn(actor, b.staff_id, OWN_DAY_MARK, reason) },
    { now },
  );

  const recA = toRecord(afterA);
  const recB = toRecord(afterB);
  const result = (before: Row | null, rec: CorrectionRecord, hidden: boolean): CorrectionResult =>
    hidden
      ? { record: withoutPay(rec), created: before === null, owedBefore: null, owedAfter: null, payHidden: true }
      : { record: rec, created: before === null, owedBefore: before ? dayValue(toRecord(before)) : null, owedAfter: dayValue(rec) };
  return { given: result(beforeA, recA, hiddenA), taken: result(beforeB, recB, hiddenB), replacedSchedule, ...(hiddenA || hiddenB ? { payHidden: true } : {}) };
}
