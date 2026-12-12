// The corrections notice (the owner, Dec 12: "just flag it to admin when [a manager] did the correction"). Whoever
// holds the Audit log tick sees, at the top of the app, each till and each day that SOMEONE ELSE corrected since
// they last pressed "Seen": who, whose till or day, when, the reason, and for a till the day's sales before and
// after. Nothing new is stored: the corrections are already audit rows (till.correct, attendance.correct), and
// "Seen" is one more audit row (notices.seen) by the viewer. The first look covers the last 14 days.
import type { Db } from "../db/client";
import * as audit from "../lib/audit";
import { roundMoney } from "../lib/money";

export const NOTICE_ACTIONS: readonly string[] = Object.freeze(["till.correct", "attendance.correct"]);
export const SEEN_ACTION = "notices.seen";
export const FIRST_LOOK_DAYS = 14;
export const LIMIT = 50;

export interface Viewer {
  staffId: string;
}

export interface Notice {
  logId: string;
  at: string;
  kind: "till" | "day";
  byId: string | null;
  byName: string;
  forId: string | null;
  forName: string;
  /** The till's or the day's business date, YYYY-MM-DD; null when the row does not say. */
  date: string | null;
  /** The till's store (cstore, vape); null for a day. */
  company: string | null;
  /** The reason as written, with the "Own till: " / "Own day: " mark when the person corrected their own. */
  reason: string;
  /** A till only: the day's sales before and after (null when the row holds no sales); a day: null. */
  totalBefore: number | null;
  totalAfter: number | null;
  /** A day only: hours before and after (null when blank or not a day). */
  hoursBefore: number | null;
  hoursAfter: number | null;
}

export interface NoticeList {
  since: string;
  firstLook: boolean;
  items: Notice[];
  more: boolean;
}

interface Row {
  log_id: string;
  timestamp: Date;
  actor_id: string | null;
  action: string;
  before: string | null;
  after: string | null;
  details: string | null;
  actor_name: string | null;
}

const SALES_COLUMNS = [
  "cash_sales", "credit_card_sales", "debit_card_sales", "card_total_sales",
  "misc_cash_sales", "misc_credit_sales", "misc_debit_sales", "misc_card_sales", "etransfer_sales",
] as const;

function parse(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const day = (v: unknown): string | null => {
  const s = str(v);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

/** A sales row's total as the app counts it (blank counts nothing; a row with no figure at all is null, not 0). */
function salesTotal(sales: Record<string, unknown> | null): number | null {
  if (!sales) return null;
  const figures = SALES_COLUMNS.map((c) => num(sales[c]));
  if (figures.every((f) => f === null)) return null;
  return roundMoney(figures.reduce<number>((s, f) => s + (f ?? 0), 0));
}

function toNotice(r: Row, names: ReadonlyMap<string, string>): Notice {
  const before = parse(r.before);
  const after = parse(r.after);
  const base = {
    logId: r.log_id,
    at: r.timestamp.toISOString(),
    byId: r.actor_id,
    byName: r.actor_name ?? r.actor_id ?? "someone",
    reason: r.details ?? "",
  };
  if (r.action === "till.correct") {
    const session = obj(after?.["session"]) ?? obj(before?.["session"]);
    const forId = str(session?.["staff_id"]);
    return {
      ...base,
      kind: "till",
      forId,
      forName: (forId && names.get(forId)) || forId || "someone",
      date: day(session?.["date"]),
      company: str(session?.["company"]),
      totalBefore: salesTotal(obj(before?.["sales"])),
      totalAfter: salesTotal(obj(after?.["sales"])),
      hoursBefore: null,
      hoursAfter: null,
    };
  }
  const rec = after ?? before;
  const forId = str(rec?.["staffId"]);
  return {
    ...base,
    kind: "day",
    forId,
    forName: (forId && names.get(forId)) || forId || "someone",
    date: day(rec?.["date"]),
    company: null,
    totalBefore: null,
    totalAfter: null,
    hoursBefore: num(before?.["hoursWorked"]),
    hoursAfter: num(after?.["hoursWorked"]),
  };
}

/** The corrections someone else made since the viewer last pressed Seen (or in the last 14 days), newest first. */
export async function list(db: Db, viewer: Viewer, now: Date): Promise<NoticeList> {
  const seen = await db.maybeOne<{ at: Date | null }>(
    `select max("timestamp") as at from ops.audit_log where action = $1 and actor_id = $2`,
    [SEEN_ACTION, viewer.staffId],
  );
  const firstLook = !seen?.at;
  const since = seen?.at ?? new Date(now.getTime() - FIRST_LOOK_DAYS * 86_400_000);
  const rows = await db.query<Row>(
    `select a.log_id, a."timestamp", a.actor_id, a.action, a."before", a."after", a.details, s.name as actor_name
       from ops.audit_log a left join ops.staff s on s.staff_id = a.actor_id
      where a.action = any($1) and a."timestamp" > $2 and a.actor_id is distinct from $3
      order by a."timestamp" desc, a.log_id desc
      limit $4`,
    [NOTICE_ACTIONS, since, viewer.staffId, LIMIT + 1],
  );
  const kept = rows.slice(0, LIMIT);
  const ids = new Set<string>();
  for (const r of kept) {
    const a = parse(r.after) ?? parse(r.before);
    const id = r.action === "till.correct" ? str(obj(a?.["session"])?.["staff_id"]) : str(a?.["staffId"]);
    if (id) ids.add(id);
  }
  const names = new Map<string, string>();
  if (ids.size) {
    const people = await db.query<{ staff_id: string; name: string }>(
      "select staff_id, name from ops.staff where staff_id = any($1)",
      [[...ids]],
    );
    for (const p of people) names.set(p.staff_id, p.name);
  }
  return { since: since.toISOString(), firstLook, items: kept.map((r) => toNotice(r, names)), more: rows.length > LIMIT };
}

/** "Seen": everything up to now leaves the viewer's notice. One audit row by the viewer; nothing else changes. */
export async function markSeen(db: Db, viewer: Viewer, now: Date): Promise<{ seenAt: string }> {
  await audit.write(
    db,
    { actorId: viewer.staffId, action: SEEN_ACTION, targetType: "staff", targetId: viewer.staffId, details: "Seen the corrections notice" },
    { now },
  );
  return { seenAt: now.toISOString() };
}
