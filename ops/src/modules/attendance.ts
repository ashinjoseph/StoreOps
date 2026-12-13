// Attendance: one row per person per workday, the record payroll pays from. The port of
// src/Attendance.gs for the Schedule screen (rpcGetWeekSchedule, rpcScheduleShift,
// rpcCancelScheduledShift, rpcAdjustAttendanceHours, rpcEditAttendanceTimes) plus the reads
// other modules will call.
//
// Records have the field names and shapes Attendance.gs rowToRecord_ returns, with these
// differences: no _rowIndex (a Sheet row number means nothing here), `date` is "YYYY-MM-DD"
// (a Date in the old app), and the instants are Dates.
//
// Same as the old code, deliberately (ADR-0004 warns about each; parity decides, so they are
// kept and listed in the card's report):
//   - a blank hours_worked reads as 0 (`Number(x) || 0`);
//   - a new scheduled row is written with hours_worked = 0 and rate_at_attendance = 0, not blank;
//   - a blank hours_worked is audited as 0 in "before".
//
// One deliberate difference (card P4-11b, ADR-0031): a blank rate is not 0. complete() stores
// rate_at_attendance NULL when the person's hourly rate is blank (the old code copied 0), and a blank
// rate_at_attendance reads as null. A real 0 stays 0, and rows already holding 0 are not rewritten.
//
// Writes: one statement per row changed, in the caller's transaction, the row locked before it is
// read (lockRow) so two managers editing one shift cannot both win, and the audit row written
// with the same action, target, before and after as the old code. The time is the call's `now`.
//
// Order: the Sheet returned rows in the order they were appended. `created_at` is the moment a
// row was appended (a promoted row keeps its own), so lists are `order by created_at,
// attendance_id`. It is the same except among rows created in the same instant and for imported
// history, whose created_at is not always in sheet order (the docs fixture's third shift of a
// day starts before the second); nothing here depends on that order.
//
// Not ported (no RPC being moved calls them): getAll_ (nothing needs every
// row), getUnpaidForStaff_ (Payments' allocation walk; the Payroll card), the per-execution
// cache and _rowIndex (a Sheet read cost and a Sheet row number).
import type { Db } from "../db/client";
import { lockRow, type Tx } from "../db/tx";
import * as audit from "../lib/audit";
import { addDays, diffHours, endOfDay, formatDate, getMondayOf, parseDate, wallClock } from "../lib/dates";
import { attendanceId } from "../lib/ids";
import { roundMoney } from "../lib/money";
import * as payments from "./payments";
import * as staff from "./staff";

export interface AttendanceRecord {
  attendanceId: string;
  staffId: string;
  /** "YYYY-MM-DD", or null. (A Date in the old app.) */
  date: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  actualStart: Date | null;
  actualEnd: Date | null;
  /** Blank in the database reads as 0, as in the old app. */
  hoursWorked: number;
  /** Blank in the database reads as null ("no rate set"; ADR-0031), not 0 as in the old app. */
  rateAtAttendance: number | null;
  status: string;
  notes: string;
  createdBy: string;
  createdAt: Date | null;
  modifiedBy: string;
  modifiedAt: Date | null;
  hoursBasis: string;
}

interface AttendanceRow {
  attendance_id: string;
  staff_id: string;
  date: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  actual_start: Date | null;
  actual_end: Date | null;
  hours_worked: number | null;
  rate_at_attendance: number | null;
  status: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Date | null;
  modified_by: string | null;
  modified_at: Date | null;
  hours_basis: string | null;
}

const COLUMNS =
  "attendance_id, staff_id, date, scheduled_start, scheduled_end, actual_start, actual_end, hours_worked, rate_at_attendance, status, notes, created_by, created_at, modified_by, modified_at, hours_basis";
const ORDER = `order by created_at nulls last, attendance_id collate "C"`;
const trimmed = (v: string | null): string => (v || "").toString().trim();

function toRecord(r: AttendanceRow): AttendanceRecord {
  return {
    attendanceId: trimmed(r.attendance_id),
    staffId: trimmed(r.staff_id),
    date: r.date,
    scheduledStart: trimmed(r.scheduled_start),
    scheduledEnd: trimmed(r.scheduled_end),
    actualStart: r.actual_start,
    actualEnd: r.actual_end,
    hoursWorked: Number(r.hours_worked) || 0,
    rateAtAttendance: r.rate_at_attendance === null ? null : Number(r.rate_at_attendance) || 0,
    status: trimmed(r.status) || "scheduled",
    notes: (r.notes || "").toString(),
    createdBy: trimmed(r.created_by),
    createdAt: r.created_at,
    modifiedBy: trimmed(r.modified_by),
    modifiedAt: r.modified_at,
    hoursBasis: trimmed(r.hours_basis),
  };
}

// ── Reads ──────────────────────────────────────────────────

/** One day by its id, or null. (Attendance.getById) */
export async function getById(db: Db, id: string): Promise<AttendanceRecord | null> {
  if (typeof id !== "string") return null; // the old comparison was ===, so a non-string never matched
  const row = await db.maybeOne<AttendanceRow>(`select ${COLUMNS} from ops.attendance where attendance_id = $1`, [id]);
  return row ? toRecord(row) : null;
}

/** Every day of one person, in the order the rows were created. (Attendance.getForStaff) */
export async function getForStaff(db: Db, staffId: string): Promise<AttendanceRecord[]> {
  if (typeof staffId !== "string") return [];
  const rows = await db.query<AttendanceRow>(`select ${COLUMNS} from ops.attendance where staff_id = $1 ${ORDER}`, [staffId]);
  return rows.map(toRecord);
}

/** One person's day: the id is deterministic from the Toronto date. (Attendance.getForDateAndStaff) */
export async function getForDateAndStaff(db: Db, date: Date | string, staffId: string): Promise<AttendanceRecord | null> {
  const day = date instanceof Date ? date : parseDate(date);
  if (!day) return null;
  return getById(db, attendanceId(day, staffId));
}

/**
 * Days from `start` to `end` inclusive (a day counts when its Toronto midnight is not before `start`
 * and not after `end`), optionally one person's, in creation order. A blank bound gives []. An
 * unreadable bound (an Invalid Date) is no bound at all, because the old comparisons with it were all
 * false and so kept every row (kept). (Attendance.getForDateRange)
 */
export async function getForDateRange(db: Db, startDate: Date | string, endDate: Date | string, filterStaffId?: string | null): Promise<AttendanceRecord[]> {
  const start = startDate instanceof Date ? startDate : parseDate(startDate);
  const end = endDate instanceof Date ? endDate : parseDate(endDate);
  if (!start || !end) return [];
  const where: string[] = [];
  const params: unknown[] = [];
  if (!Number.isNaN(start.getTime())) {
    // The first day whose midnight is not before `start`: its own day if it is exactly midnight, else the next.
    const first = formatDate(start);
    const midnight = parseDate(first) as Date;
    params.push(midnight.getTime() >= start.getTime() ? first : formatDate(addDays(midnight, 1)));
    where.push(`date >= $${params.length}`);
  }
  if (!Number.isNaN(end.getTime())) {
    params.push(formatDate(end)); // the midnight of `end`'s own day is never after `end`
    where.push(`date <= $${params.length}`);
  }
  if (filterStaffId) {
    params.push(String(filterStaffId));
    where.push(`staff_id = $${params.length}`);
  }
  const rows = await db.query<AttendanceRow>(`select ${COLUMNS} from ops.attendance ${where.length ? "where " + where.join(" and ") : ""} ${ORDER}`, params);
  return rows.map(toRecord);
}

/**
 * What has been paid against one day through payment items of type shift, rounded; a voided
 * payment's items count for nothing. (`Payments.getAttendancePaidAmounts([id])[id] || 0`)
 */
export async function paidAmount(db: Db, id: string): Promise<number> {
  return (await payments.getAttendancePaidAmounts(db, [id]))[id] || 0;
}

// ── Hours ──────────────────────────────────────────────────

/** Hours implied by the scheduled HH:mm window (overnight-safe). 0 if unset or unreadable. */
export function scheduledHours(att: Pick<AttendanceRecord, "scheduledStart" | "scheduledEnd">): number {
  const mins = (s: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec((s || "").toString().trim());
    if (!m) return null;
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  };
  const a = mins(att.scheduledStart);
  const b = mins(att.scheduledEnd);
  if (a === null || b === null) return 0;
  let d = b - a;
  if (d <= 0) d += 24 * 60; // overnight shift
  return roundMoney(d / 60);
}

/** Hours from the actual open to close span. 0 if either time is missing. */
export function actualHours(att: Pick<AttendanceRecord, "actualStart" | "actualEnd">): number {
  if (!(att.actualStart instanceof Date) || !(att.actualEnd instanceof Date)) return 0;
  return roundMoney(diffHours(att.actualStart, att.actualEnd));
}

// ── Time input ─────────────────────────────────────────────

const ZONELESS = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

/** Toronto's offset from UTC at an instant, in ms. */
function offsetAt(t: number): number {
  const w = wallClock(new Date(t));
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second, 0) - Math.floor(t / 1000) * 1000;
}

/**
 * `new Date(value)` as the old RPC did it, in the old app's time zone. Apps Script ran in Toronto, so a
 * time with no zone ("2026-06-01T09:00:00") meant Toronto time; a Worker runs in UTC, so the same text
 * is read here explicitly as Toronto (a repeated hour takes the first, a skipped one the offset from
 * before the jump, as V8 does). Text with a zone, a number (epoch ms), null (the epoch) and a Date
 * are read as `new Date` reads them; undefined and unreadable text are an Invalid Date. Other zoneless
 * spellings ("Jun 1 2026 9am") are left to `new Date`, which in a Worker reads them as UTC (a known gap).
 */
export function parseInstant(value: unknown): Date {
  if (typeof value === "string") {
    const m = ZONELESS.exec(value);
    if (m) {
      const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
      const s = m[6] === undefined ? 0 : Number(m[6]);
      const ms = m[7] === undefined ? 0 : Number(m[7].padEnd(3, "0"));
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && s <= 59) {
        const guess = Date.UTC(y, mo - 1, d, h, mi, s, ms);
        const before = offsetAt(guess - 86_400_000);
        const after = offsetAt(guess + 86_400_000);
        const valid: number[] = [];
        for (const off of new Set([before, after])) {
          const t = guess - off;
          if (offsetAt(t) === off) valid.push(t);
        }
        return new Date(valid.length > 0 ? Math.min(...valid) : guess - before);
      }
    }
  }
  return new Date(value as never);
}

// ── Writes ─────────────────────────────────────────────────

export interface ScheduleInput {
  staffId?: unknown;
  date?: unknown;
  scheduledStart?: unknown;
  scheduledEnd?: unknown;
  notes?: unknown;
  actorId?: unknown;
}

/** A cell value as the Sheet kept it: '' is a blank cell (NULL), anything else its text. */
const cell = (v: unknown): string | null => (v === "" || v === null || v === undefined ? null : String(v));

async function mustGet(db: Db, id: string): Promise<AttendanceRecord> {
  const rec = await getById(db, id);
  if (!rec) throw new Error("attendance not found: " + String(id));
  return rec;
}

/**
 * Schedule a day in advance; scheduling the same person and day again updates the times in place.
 * A day in progress or worked is refused. (Attendance.schedule)
 */
export async function schedule(db: Tx, input: ScheduleInput, now: Date): Promise<AttendanceRecord> {
  if (!input.staffId) throw new Error("staffId required");
  if (!input.date) throw new Error("date required");
  if (!input.actorId) throw new Error("actorId required");
  const actorId = String(input.actorId);

  const person = typeof input.staffId === "string" ? await staff.getById(db, input.staffId) : null;
  if (!person) throw new Error("Staff not found: " + String(input.staffId));

  const date = input.date instanceof Date ? input.date : (parseDate(input.date) as Date);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid date");
  const id = attendanceId(date, person.staffId);

  await lockRow(db, "attendance", id);
  const existing = await getById(db, id);

  if (existing) {
    if (existing.status === "in_progress" || existing.status === "worked") {
      throw new Error("Cannot schedule: attendance " + id + " is already " + existing.status);
    }
    const before = { scheduledStart: existing.scheduledStart, scheduledEnd: existing.scheduledEnd };
    const sets: string[] = [];
    const params: unknown[] = [id];
    if (input.scheduledStart != null) {
      params.push(cell(input.scheduledStart));
      sets.push(`scheduled_start = $${params.length}`);
    }
    if (input.scheduledEnd != null) {
      params.push(cell(input.scheduledEnd));
      sets.push(`scheduled_end = $${params.length}`);
    }
    if (existing.status === "cancelled") sets.push("status = 'scheduled'");
    params.push(actorId, now);
    sets.push(`modified_by = $${params.length - 1}`, `modified_at = $${params.length}`);
    await db.query(`update ops.attendance set ${sets.join(", ")} where attendance_id = $1`, params);

    await audit.write(
      db,
      {
        actorId,
        action: "attendance.schedule_update",
        targetType: "attendance",
        targetId: id,
        before,
        after: { scheduledStart: input.scheduledStart, scheduledEnd: input.scheduledEnd },
      },
      { now },
    );
    return mustGet(db, id);
  }

  // hours_worked and rate_at_attendance are written as 0, not blank: what the old code wrote.
  await db.query(
    `insert into ops.attendance (attendance_id, staff_id, date, scheduled_start, scheduled_end, actual_start, actual_end,
       hours_worked, rate_at_attendance, status, notes, created_by, created_at, modified_by, modified_at, hours_basis)
     values ($1, $2, $3, $4, $5, null, null, 0, 0, 'scheduled', $6, $7, $8, null, null, null)`,
    [id, person.staffId, formatDate(date), cell(input.scheduledStart || ""), cell(input.scheduledEnd || ""), cell(input.notes || ""), actorId, now],
  );
  await audit.write(
    db,
    {
      actorId,
      action: "attendance.schedule",
      targetType: "attendance",
      targetId: id,
      after: { staffId: person.staffId, date: formatDate(date), scheduledStart: input.scheduledStart, scheduledEnd: input.scheduledEnd },
    },
    { now },
  );
  return mustGet(db, id);
}

/** Cancel a day (any status), appending the reason to its note. Refused when anything was paid against it. (Attendance.cancel) */
export async function cancel(db: Tx, id: string, actorId: string, reason: unknown, now: Date): Promise<AttendanceRecord> {
  if (typeof id === "string") await lockRow(db, "attendance", id);
  const existing = await mustGet(db, id);

  const paid = await paidAmount(db, id);
  if (paid > 0) throw new Error("Cannot cancel: $" + paid.toFixed(2) + " has been paid against this attendance. Undo the payment first.");

  const note = (existing.notes ? existing.notes + " | " : "") + "Cancelled: " + String(reason || "");
  await db.query("update ops.attendance set status = 'cancelled', notes = $2, modified_by = $3, modified_at = $4 where attendance_id = $1", [id, cell(note), actorId, now]);

  await audit.write(
    db,
    { actorId, action: "attendance.cancel", targetType: "attendance", targetId: id, before: { status: existing.status }, after: { status: "cancelled", reason: reason || "" } },
    { now },
  );
  return mustGet(db, id);
}

/**
 * Admin: replace actual_start and actual_end (a data-entry fix), recompute the hours, clear the pay basis
 * so the day is reviewed again. Any status; refused when anything was paid. (Attendance.editActualTimes)
 */
export async function editActualTimes(db: Tx, id: string, start: Date, end: Date, actorId: string, now: Date): Promise<AttendanceRecord> {
  if (typeof id === "string") await lockRow(db, "attendance", id);
  const existing = await mustGet(db, id);

  const paid = await paidAmount(db, id);
  if (paid > 0) throw new Error("Cannot edit: $" + paid.toFixed(2) + " already paid. Undo the payment first.");

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new Error("Invalid start or end time");
  if (end <= start) throw new Error("End time must be after start time");

  const hours = roundMoney(diffHours(start, end));
  await db.query(
    "update ops.attendance set actual_start = $2, actual_end = $3, hours_worked = $4, hours_basis = null, modified_by = $5, modified_at = $6 where attendance_id = $1",
    [id, start, end, hours, actorId, now],
  );
  await audit.write(
    db,
    {
      actorId,
      action: "attendance.edit_times",
      targetType: "attendance",
      targetId: id,
      before: { actualStart: existing.actualStart, actualEnd: existing.actualEnd, hoursWorked: existing.hoursWorked },
      after: { actualStart: start, actualEnd: end, hoursWorked: hours },
    },
    { now },
  );
  return mustGet(db, id);
}

/**
 * Set the recorded hours to the scheduled window or the actual span, on a worked or in-progress day
 * with nothing paid against it, and remember which. (Attendance.adjustHours)
 */
export async function adjustHours(db: Tx, id: string, basis: unknown, actorId: string, now: Date): Promise<AttendanceRecord> {
  if (!actorId) throw new Error("actorId required");
  if (basis !== "scheduled" && basis !== "actual") throw new Error('basis must be "scheduled" or "actual"');
  if (typeof id === "string") await lockRow(db, "attendance", id);
  const existing = await mustGet(db, id);
  if (existing.status !== "worked" && existing.status !== "in_progress") throw new Error("Can only adjust hours on a worked or in-progress day");

  const paid = await paidAmount(db, id);
  if (paid > 0) throw new Error("Cannot adjust: $" + paid.toFixed(2) + " already paid. Undo the payment first.");

  const hours = basis === "scheduled" ? scheduledHours(existing) : actualHours(existing);
  if (!(hours > 0)) throw new Error("No " + basis + " hours available to apply");

  await db.query("update ops.attendance set hours_worked = $2, hours_basis = $3, modified_by = $4, modified_at = $5 where attendance_id = $1", [id, hours, basis, actorId, now]);
  await audit.write(
    db,
    { actorId, action: "attendance.adjust_hours", targetType: "attendance", targetId: id, before: { hoursWorked: existing.hoursWorked }, after: { hoursWorked: hours, basis } },
    { now },
  );
  return mustGet(db, id);
}

// ── The Schedule screen ────────────────────────────────────

export interface WeekCell {
  staffId: string;
  staffName: string;
  date: string;
  attendanceId: string | null;
  status: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  hoursWorked: number;
  scheduledHours: number;
  actualHours: number;
  hoursBasis: string;
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Util.formatDate as the old app's runtime answered it for an unreadable date: "NaN-NaN-NaN", not an
 * error (lib/dates.ts formatDate throws instead). Only the week grid uses it, so that an unreadable
 * weekStartStr gets the same answer as before: a grid of seven "NaN-NaN-NaN" days with no shifts.
 */
const label = (d: Date): string => (Number.isNaN(d.getTime()) ? "NaN-NaN-NaN" : formatDate(d));

/**
 * A 7-day grid for a week starting on the given date (not snapped to a Monday: the old code did not),
 * or this week's Monday when it is blank: every active person by every day. (rpcGetWeekSchedule)
 */
export async function weekSchedule(db: Db, weekStartStr: unknown, now: Date) {
  const weekStart = parseDate(weekStartStr) || getMondayOf(now);
  const weekEnd = endOfDay(addDays(weekStart, 6));

  const activeStaff = await staff.getActive(db);
  const days: Array<{ date: string; dayName: string }> = [];
  for (let i = 0; i < 7; i++) days.push({ date: label(addDays(weekStart, i)), dayName: DAY_NAMES[i] as string });

  // One read for the whole grid: the ids are deterministic, so the cells are looked up in a map.
  const ids = new Map<string, string>();
  if (!Number.isNaN(weekStart.getTime())) {
    for (const s of activeStaff) for (const d of days) ids.set(`${s.staffId}|${d.date}`, attendanceId(parseDate(d.date) as Date, s.staffId));
  }
  const rows = ids.size === 0 ? [] : await db.query<AttendanceRow>(`select ${COLUMNS} from ops.attendance where attendance_id = any($1::text[])`, [[...new Set(ids.values())]]);
  const byId = new Map(rows.map((r) => [r.attendance_id, toRecord(r)]));

  const cells: WeekCell[] = [];
  for (const s of activeStaff) {
    for (const d of days) {
      const att = byId.get(ids.get(`${s.staffId}|${d.date}`) ?? "");
      cells.push({
        staffId: s.staffId,
        staffName: s.name,
        date: d.date,
        attendanceId: att ? att.attendanceId : null,
        status: att ? att.status : null,
        scheduledStart: att ? att.scheduledStart : "",
        scheduledEnd: att ? att.scheduledEnd : "",
        hoursWorked: att ? att.hoursWorked : 0,
        scheduledHours: att ? scheduledHours(att) : 0,
        actualHours: att ? actualHours(att) : 0,
        hoursBasis: att ? att.hoursBasis : "",
      });
    }
  }

  return {
    weekStart: label(weekStart),
    weekEnd: label(weekEnd),
    days,
    staff: activeStaff.map((s) => ({ staffId: s.staffId, name: s.name })),
    cells,
  };
}

// ── The till open and close (card P3-05b) ──────────────────
//
// openOrPromote and complete are called by modules/till-sessions.ts, inside the open's and the
// close's transaction: the port of Attendance.openOrPromote_ and Attendance.complete_. complete
// reads the day's till sessions itself (one query on ops.till_sessions), not through
// modules/till-sessions.ts, so the two modules do not import each other.

/**
 * Get or create the day for (date, staff) when a till opens: no row → a new one in progress from
 * `now` (hours and rate written as 0, not blank, as before); scheduled → promoted to in progress
 * from `now`; in progress → returned unchanged. (Attendance.openOrPromote)
 *
 * Deliberate difference (card R4, ADR-0037): the old code refused a worked or a cancelled day. Here a
 * worked day REOPENS and a cancelled day becomes in progress from `now` (reopen, below): opening a till
 * is never refused because of the day, its pay or an earlier correction.
 */
// `startAt`: when the work started, if not `now` (the one-tap vape open: the till's own open time, till-open.ts).
export async function openOrPromote(db: Tx, staffId: string, dateObj: Date, actorId: string, now: Date, startAt: Date = now): Promise<AttendanceRecord> {
  if (!staffId) throw new Error("staffId required");
  if (!dateObj) throw new Error("date required");
  if (!actorId) throw new Error("actorId required");

  const person = typeof staffId === "string" ? await staff.getById(db, staffId) : null;
  if (!person) throw new Error("Staff not found: " + String(staffId));
  if (Number.isNaN(dateObj.getTime())) throw new Error("Invalid date");

  const id = attendanceId(dateObj, staffId);
  await lockRow(db, "attendance", id);
  const existing = await getById(db, id);

  if (existing) {
    if (existing.status === "worked" || existing.status === "cancelled") return reopen(db, existing, actorId, now);
    if (existing.status === "in_progress") return existing;
    // scheduled → promote
    await db.query("update ops.attendance set status = 'in_progress', actual_start = $2, modified_by = $3, modified_at = $4 where attendance_id = $1", [id, startAt, actorId, now]);
    await audit.write(
      db,
      { actorId, action: "attendance.promote", targetType: "attendance", targetId: id, before: { status: "scheduled" }, after: { status: "in_progress", actualStart: startAt } },
      { now },
    );
    return mustGet(db, id);
  }

  // hours_worked and rate_at_attendance are written as 0, not blank: what the old code wrote.
  await db.query(
    `insert into ops.attendance (attendance_id, staff_id, date, scheduled_start, scheduled_end, actual_start, actual_end,
       hours_worked, rate_at_attendance, status, notes, created_by, created_at, modified_by, modified_at, hours_basis)
     values ($1, $2, $3, null, null, $4, null, 0, 0, 'in_progress', null, $5, $6, null, null, null)`,
    [id, staffId, formatDate(dateObj), startAt, actorId, now],
  );
  await audit.write(
    db,
    { actorId, action: "attendance.open", targetType: "attendance", targetId: id, after: { staffId, date: formatDate(dateObj), status: "in_progress", actualStart: startAt } },
    { now },
  );
  return mustGet(db, id);
}

// ── A day that reopens (card R4, ADR-0037) ─────────────────

/**
 * A split shift: a stretch LONGER than this in which the person had no till open is not worked time.
 * 30 minutes, because moving from one till to the other (count one drawer, walk over, count the other)
 * takes minutes, and a lunch or a trip home takes longer: the owner's split shift, 9:00 to 13:00 on
 * cstore and 16:00 to 20:00 on vape, is 8 hours, not 11. A gap of 30 minutes or less counts as worked.
 * This is the one place the figure is set.
 */
export const SPLIT_GAP_MS = 30 * 60_000;

/** Notes are capped at this many characters, keeping the newest text (as attendance-corrections.ts capNotes does). */
const NOTES_CAP = 2000;
function appendNote(existing: string, text: string): string {
  const note = (existing ? existing + " | " : "") + text;
  return note.length <= NOTES_CAP ? note : "…" + note.slice(note.length - (NOTES_CAP - 1));
}

/** "HH:MM" on Toronto's clock. */
function clock(d: Date): string {
  const w = wallClock(d);
  return String(w.hour).padStart(2, "0") + ":" + String(w.minute).padStart(2, "0");
}

export interface Stretch {
  start: Date | null;
  end: Date | null;
}

/**
 * Milliseconds of the stretches longer than SPLIT_GAP_MS in which no till was open: the stretches (each
 * clipped to start no earlier than `from`) are merged where they overlap or touch, and each space
 * between two of them longer than SPLIT_GAP_MS is counted. The time from `from` to the first stretch is
 * never a gap (a start a manager moved earlier than the first till is worked time).
 */
export function splitGapMs(from: Date, stretches: readonly Stretch[]): number {
  const list = stretches
    .filter((s): s is { start: Date; end: Date } => s.start instanceof Date && s.end instanceof Date)
    .map((s) => ({ a: Math.max(s.start.getTime(), from.getTime()), b: s.end.getTime() }))
    .filter((s) => s.b >= s.a)
    .sort((x, y) => x.a - y.a);
  let gaps = 0;
  let end: number | null = null;
  for (const s of list) {
    if (end !== null && s.a - end > SPLIT_GAP_MS) gaps += s.a - end;
    end = end === null ? s.b : Math.max(end, s.b);
  }
  return gaps;
}

/**
 * A day's hours: from `dayStart` to `dayEnd`, less the split-shift gaps (splitGapMs), rounded as
 * before. With no gap over 30 minutes it is exactly the old `roundMoney(diffHours(dayStart, dayEnd))`.
 */
export function dayHours(dayStart: Date, dayEnd: Date, stretches: readonly Stretch[]): number {
  const gaps = splitGapMs(dayStart, stretches);
  return roundMoney(diffHours(dayStart, new Date(dayEnd.getTime() - gaps)));
}

// ── Hours from tills stop at midnight (card K9, ADR-0046) ──

/**
 * The end of a day's own Toronto date: 00:00 Toronto on the next date (a 23- or 25-hour day on a clock
 * change ends at its real midnight). Null when the row has no readable date (then nothing is capped).
 */
export function dayCap(date: string | null): Date | null {
  const d = date ? parseDate(date) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return addDays(d, 1);
}

/**
 * A day's tills as hours count them, with the cap: each stretch clipped to end (and start) no later than
 * `cap`, and the day's end the latest till end but no later than `cap`. `applied` is whether a till ended
 * after the cap, `tillEnd` that latest real end. A null cap, or one not after the day's start (a row whose
 * start is past its own date: not a day the tills make), leaves everything as it was.
 */
export function capTills(dayStart: Date, tillEnd: Date, stretches: readonly Stretch[], cap: Date | null): { dayEnd: Date; stretches: Stretch[]; applied: boolean } {
  if (!cap || cap.getTime() <= dayStart.getTime() || tillEnd.getTime() <= cap.getTime()) return { dayEnd: tillEnd, stretches: [...stretches], applied: false };
  const clip = (d: Date | null): Date | null => (d instanceof Date && d.getTime() > cap.getTime() ? cap : d);
  return { dayEnd: cap, stretches: stretches.map((s) => ({ start: clip(s.start), end: clip(s.end) })), applied: true };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The sentence a capped day's notes gain: "Till closed at 08:10 on Fri Dec 11; paid hours stop at midnight: 15.00h." */
function capNote(tillEnd: Date, hours: number): string {
  const w = wallClock(tillEnd);
  return "Till closed at " + clock(tillEnd) + " on " + WEEKDAYS[w.dow] + " " + MONTHS[w.month - 1] + " " + w.day + "; paid hours stop at midnight: " + hours.toFixed(2) + "h.";
}

/** What a reopen keeps of a day whose hours were set by hand: the start they ran from, those hours, up to that end, and when it reopened (ISO). */
export interface Kept {
  start: string;
  hours: number;
  until: string;
  since: string;
}

type SessionTimes = { status: string | null; start_time: Date | null; end_time: Date | null };

/** The day's closed (or validated) sessions. */
async function closedSessions(db: Db, id: string): Promise<SessionTimes[]> {
  const rows = await db.query<SessionTimes>("select status, start_time, end_time from ops.till_sessions where attendance_id = $1", [id]);
  return rows.filter((s) => {
    const st = trimmed(s.status) || "open";
    return st === "closed" || st === "validated";
  });
}

/**
 * A worked or a cancelled day whose person opens a till: back in progress, with one audit row
 * `attendance.reopen` (before and after). Never refused.
 *   - worked: the recorded start is kept; the end and the hours are cleared the way an in-progress day
 *     holds them (end blank, hours 0); the pay basis is cleared, so the day is reviewed again. When the
 *     day's hours were set by hand (they are not what its tills make from its start: a correction or a
 *     time edit), the reopen KEEPS them (`kept`, in the audit row and in the notes) and the next close
 *     adds the tills opened since (complete). Anything paid against the day stays paid against it:
 *     payroll owes only what the completed day is worth beyond that.
 *   - cancelled ("did not work"): in progress from `now`; the audit row says it had been cancelled.
 */
async function reopen(db: Tx, existing: AttendanceRecord, actorId: string, now: Date): Promise<AttendanceRecord> {
  const id = existing.attendanceId;
  const before = {
    status: existing.status,
    actualStart: existing.actualStart,
    actualEnd: existing.actualEnd,
    hoursWorked: existing.hoursWorked,
    hoursBasis: existing.hoursBasis,
    notes: existing.notes,
  };
  const paid = await paidAmount(db, id);

  if (existing.status === "cancelled") {
    const notes = appendNote(existing.notes, "Opened a till at " + clock(now) + " after the day was marked did not work.");
    await db.query(
      "update ops.attendance set status = 'in_progress', actual_start = $2, actual_end = null, hours_worked = 0, hours_basis = null, notes = $3, modified_by = $4, modified_at = $5 where attendance_id = $1",
      [id, now, notes, actorId, now],
    );
    await audit.write(
      db,
      {
        actorId,
        action: "attendance.reopen",
        targetType: "attendance",
        targetId: id,
        before,
        after: { status: "in_progress", actualStart: now, actualEnd: null, hoursWorked: 0, hoursBasis: null, notes, kept: null, paid },
        details: "A till was opened on a day marked did not work: it had been cancelled.",
      },
      { now },
    );
    return mustGet(db, id);
  }

  // Were the hours set by hand? Not when a pay basis was chosen (that is cleared and reviewed again),
  // nor when they and the end are exactly what the day's tills make from its recorded start.
  let kept: Kept | null = null;
  if (!existing.hoursBasis && existing.actualStart instanceof Date && existing.actualEnd instanceof Date) {
    const sessions = await closedSessions(db, id);
    const ends = sessions.map((s) => s.end_time).filter((d): d is Date => d instanceof Date);
    const lastEnd = ends.length ? new Date(Math.max(...ends.map((d) => d.getTime()))) : null;
    // What the tills make, as the close counts them now (card K9: capped at the day's midnight) or as a close
    // before K9 counted them (a row stored then is not rewritten, so it still reads as counted from its tills).
    const raw = sessions.map((s) => ({ start: s.start_time, end: s.end_time }));
    const matches = (end: Date, stretches: readonly Stretch[]): boolean =>
      end.getTime() === (existing.actualEnd as Date).getTime() && Math.abs(dayHours(existing.actualStart as Date, end, stretches) - existing.hoursWorked) < 0.005;
    let byTills = false;
    if (lastEnd !== null) {
      const capped = capTills(existing.actualStart, lastEnd, raw, dayCap(existing.date));
      byTills = matches(capped.dayEnd, capped.stretches) || matches(lastEnd, raw);
    }
    if (!byTills) kept = { start: existing.actualStart.toISOString(), hours: existing.hoursWorked, until: existing.actualEnd.toISOString(), since: now.toISOString() };
  }

  const notes = kept
    ? appendNote(existing.notes, "Reopened at " + clock(now) + ": the " + kept.hours.toFixed(2) + "h set by hand up to " + clock(existing.actualEnd as Date) + " are kept, and the tills opened since are added at the close.")
    : existing.notes;
  await db.query(
    "update ops.attendance set status = 'in_progress', actual_end = null, hours_worked = 0, hours_basis = null, notes = $2, modified_by = $3, modified_at = $4 where attendance_id = $1",
    [id, cell(notes), actorId, now],
  );
  await audit.write(
    db,
    {
      actorId,
      action: "attendance.reopen",
      targetType: "attendance",
      targetId: id,
      before,
      after: { status: "in_progress", actualStart: existing.actualStart, actualEnd: null, hoursWorked: 0, hoursBasis: null, notes, kept, paid },
      details: "A till was opened again on a worked day.",
    },
    { now },
  );
  return mustGet(db, id);
}

/** The latest reopen of a day, as its audit row recorded it (its `kept`), or null when the day never reopened. */
async function lastReopen(db: Db, id: string): Promise<{ kept: Kept | null } | null> {
  const row = await db.maybeOne<{ after: string | null }>(
    `select "after" from ops.audit_log where action = 'attendance.reopen' and target_type = 'attendance' and target_id = $1 order by seq desc limit 1`,
    [id],
  );
  if (!row) return null;
  try {
    const after = JSON.parse(row.after || "{}") as { kept?: Kept | null };
    return { kept: after.kept ?? null };
  } catch {
    return { kept: null };
  }
}

/**
 * Complete a day when its last till session closes: hours from the day's actual start (else the
 * earliest session start) to the latest session end, less any stretch over 30 minutes with no till
 * open (SPLIT_GAP_MS; card R4: with no such gap it is exactly the old span), rounded; the person's
 * rate snapshotted (NULL when it is blank, never 0: ADR-0031); status worked. A worked or cancelled day
 * is returned unchanged. (Attendance.complete)
 *
 * A day that reopened (card R4): a snapshot holding a real rate is kept (a raise between the two closes
 * does not re-price the first part; the Staff screen's re-rate decides that). When the reopen kept hours
 * set by hand, and the start has not been changed since, the hours are those kept hours plus the tills
 * opened since the reopen, counted from the kept end with the same gap rule; the notes say so.
 *
 * A till closed after the day's own Toronto date (card K9, ADR-0046): the hours stop at that date's
 * midnight (capTills), actual_end is that midnight, the notes gain one sentence (capNote) and the audit
 * row's `after` a `cap` (the instant, the till's real end, the hours it would have made). A day whose tills
 * all closed by its midnight is computed exactly as before and gets neither.
 */
export async function complete(db: Tx, id: string, now: Date, actorId: string): Promise<AttendanceRecord> {
  if (typeof id === "string") await lockRow(db, "attendance", id);
  const existing = await mustGet(db, id);
  if (existing.status === "worked") return existing;
  if (existing.status === "cancelled") return existing;

  const rows = await db.query<{ status: string | null; start_time: Date | null; end_time: Date | null }>(
    "select status, start_time, end_time from ops.till_sessions where attendance_id = $1",
    [id],
  );
  const sessions = rows.filter((s) => {
    const st = trimmed(s.status) || "open";
    return st === "closed" || st === "validated";
  });
  if (sessions.length === 0) throw new Error("Cannot complete: no closed till_sessions for " + id);

  const allStarts = sessions.map((s) => s.start_time).filter((d): d is Date => d instanceof Date);
  const allEnds = sessions.map((s) => s.end_time).filter((d): d is Date => d instanceof Date);
  if (allStarts.length === 0 || allEnds.length === 0) throw new Error("Cannot compute hours: missing till_session start/end times");

  const dayStart = existing.actualStart || new Date(Math.min(...allStarts.map((d) => d.getTime())));
  const tillEnd = new Date(Math.max(...allEnds.map((d) => d.getTime())));
  const raw = sessions.map((s) => ({ start: s.start_time, end: s.end_time }));
  // Card K9 (ADR-0046): no time after the end of the day's own Toronto date counts. The tills keep their
  // real end; only what the hours count from them is clipped.
  const cap = capTills(dayStart, tillEnd, raw, dayCap(existing.date));

  // A reopened day: kept hours set by hand, or counted again when the start has changed since.
  const reopened = await lastReopen(db, id);
  const kept = reopened ? reopened.kept : null;
  const keptApplies = !!(kept && existing.actualStart && kept.start === existing.actualStart.toISOString());
  /** The day's end and hours from these tills (the cap applied to them or not), and the note a kept day gains. */
  const count = (end: Date, stretches: readonly Stretch[]): { dayEnd: Date; hours: number; note: string | null } => {
    if (kept && keptApplies) {
      const until = new Date(kept.until);
      const since = new Date(kept.since).getTime();
      const later = stretches.filter((s) => s.start instanceof Date && s.start.getTime() >= since);
      const dayEnd = end.getTime() < until.getTime() ? until : end;
      const added = dayHours(until, dayEnd, [{ start: until, end: until }, ...later]);
      const hours = roundMoney(kept.hours + added);
      return { dayEnd, hours, note: "Closed at " + clock(dayEnd) + ": " + kept.hours.toFixed(2) + "h kept + " + added.toFixed(2) + "h from the tills opened since = " + hours.toFixed(2) + "h." };
    }
    const hours = dayHours(dayStart, end, stretches);
    return { dayEnd: end, hours, note: kept ? "Closed at " + clock(end) + ": the start was changed after the day reopened, so all its tills were counted again from the new start: " + hours.toFixed(2) + "h." : null };
  };
  const counted = count(cap.dayEnd, cap.stretches);
  const dayEnd = counted.dayEnd;
  const hours = counted.hours;
  let notes = existing.notes;
  if (counted.note !== null) notes = appendNote(notes, counted.note);
  const capped = cap.applied ? { capped: true, at: cap.dayEnd.toISOString(), tillEnd: tillEnd.toISOString(), hoursUncapped: count(tillEnd, raw).hours } : null;
  if (capped) notes = appendNote(notes, capNote(tillEnd, hours));

  // The rate as stored: a blank is NULL here, where the old code copied 0 (`Number(x) || 0`).
  const rates = await staff.hourlyRatesOf(db, [existing.staffId]);
  let rate = rates.has(existing.staffId) ? (rates.get(existing.staffId) as number | null) : 0;
  if (reopened && existing.rateAtAttendance !== null && existing.rateAtAttendance > 0) rate = existing.rateAtAttendance;

  if (notes === existing.notes) {
    await db.query(
      "update ops.attendance set actual_end = $2, hours_worked = $3, rate_at_attendance = $4, status = 'worked', modified_by = $5, modified_at = $6 where attendance_id = $1",
      [id, dayEnd, hours, rate, actorId, now],
    );
  } else {
    await db.query(
      "update ops.attendance set actual_end = $2, hours_worked = $3, rate_at_attendance = $4, status = 'worked', modified_by = $5, modified_at = $6, notes = $7 where attendance_id = $1",
      [id, dayEnd, hours, rate, actorId, now, cell(notes)],
    );
  }
  await audit.write(
    db,
    {
      actorId,
      action: "attendance.complete",
      targetType: "attendance",
      targetId: id,
      before: { status: existing.status, hoursWorked: existing.hoursWorked },
      after: capped ? { status: "worked", hoursWorked: hours, rate, cap: capped } : { status: "worked", hoursWorked: hours, rate },
    },
    { now },
  );
  return mustGet(db, id);
}
