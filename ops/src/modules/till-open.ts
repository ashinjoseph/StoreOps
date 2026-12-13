// The one-tap vape open (the owner, Dec 13: "update opening for vape also as one tap since float is entered in
// till"). The cashier opens their shift on the till and enters the float there, as they already do. The
// Operations open then reads that till shift and opens the vape till with the till's own float, so the float is
// not typed twice. The same rules as the one-tap close (till-close.ts, ADR-0051):
//
// Which shift: the matched till store's shifts of today (Toronto), opened by the till login matched to the
// person (Staff, Till logins), still OPEN on the till, and not already used by an earlier session. With
// several, the newest.
//
// What it records: the till's float as the counted float, and the till's open time as the till's start, so
// the day's hours start when the till did (as the close ends them when the till closed). A float that is not
// the expected one still needs a note, as when it is typed. Nothing is written to the till.
//
// Anything else (the link off, no match, no open shift, the till not answering) says so in words, and the float
// is entered by hand as before.
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import { formatMoney } from "../lib/money";
import { cents } from "../till/rules";
import type { Shift } from "../till/types";
import { MESSAGES, type TillDeps } from "./till-link";
import { clock, COMPANY, isSetUp, readShifts } from "./till-close";
import * as tillSessions from "./till-sessions";

export type OpenLookState = "ready" | "off" | "not_configured" | "unreachable" | "refused" | "bad_answer" | "no_store" | "not_found" | "cannot";

export interface TillOpenFigures {
  shiftId: string;
  register: string;
  openedAt: string;
  floatCents: number;
  /** The float the app expects for the vape till, in cents: a different till float needs a note. */
  expectedCents: number;
}

export interface OpenLook {
  state: OpenLookState;
  message: string;
  figures: TillOpenFigures | null;
}

const say = (state: OpenLookState, message: string, figures: TillOpenFigures | null = null): OpenLook => ({ state, message, figures });
const HAND = " Enter the float by hand.";

/** Toronto's date today, "YYYY-MM-DD". */
function torontoDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

interface Found {
  look: OpenLook;
  shift: Shift | null;
}

async function find(db: Db, staffId: string, deps: TillDeps): Promise<Found> {
  const none = (look: OpenLook): Found => ({ look, shift: null });
  if (!deps.config.boolean("till_enabled")) return none(say("off", MESSAGES.off));
  if (!isSetUp(deps)) return none(say("not_configured", MESSAGES.not_configured));
  const store = await db.maybeOne<{ till_store_id: string }>("select till_store_id::text as till_store_id from ops.till_stores where ended_at is null order by matched_at, match_id limit 1");
  if (store === null) return none(say("no_store", "The till's store is not matched to this store yet (Staff, Till logins)." + HAND));
  const link = await db.maybeOne<{ till_staff_id: string }>(
    "select till_staff_id::text as till_staff_id from ops.till_staff_links where staff_id = $1 and till_store_id = $2 and ended_at is null",
    [staffId, store.till_store_id],
  );
  if (link === null) return none(say("cannot", "You are not matched to a till login yet (Staff, Till logins)." + HAND));
  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  const day = torontoDay(deps.now);
  const read = await readShifts(deps, store.till_store_id, day, "open");
  if (!read.ok) return none({ ...read.look, figures: null } as OpenLook);
  const used = new Set(
    (await db.query<{ till_shift_id: string }>(
      `select till_shift_id::text as till_shift_id from ops.till_close_snapshots
       union select (("after")::jsonb -> 'fromTill' ->> 'shiftId') from ops.audit_log
        where action = 'till.open' and "timestamp" >= $1::timestamptz - interval '2 days' and "after" like '%"fromTill"%'`,
      [deps.now],
    )).map((r) => r.till_shift_id),
  );
  const open = read.shifts
    .filter((s) => s.opened_by.staff_id === link.till_staff_id && s.status === "open" && !used.has(s.shift_id))
    .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at) || a.shift_id.localeCompare(b.shift_id));
  const shift = open[0];
  if (!shift) return none(say("not_found", "The till has no open shift for you today. Open your shift on the till and enter the float there, then tap again." + HAND));
  const fl = cents(shift.opening_float);
  if (fl === null || fl < 0) return { look: say("cannot", "The till sent a float that is not a number." + HAND), shift };
  if (typeof shift.register !== "string" || shift.register.trim() === "") return { look: say("cannot", "The till's shift names no register." + HAND), shift };
  const openedAt = Date.parse(shift.opened_at);
  if (!Number.isFinite(openedAt)) return { look: say("cannot", "The till's open time is not a time." + HAND), shift };
  if (openedAt > now.getTime()) return { look: say("cannot", "The till's open time is in the future." + HAND), shift };
  if (torontoDay(new Date(openedAt)) !== day) return { look: say("cannot", "The till's shift was opened on another day." + HAND), shift };
  const expectedCents = Math.round(tillSessions.getExpectedFloat(deps.config, COMPANY) * 100);
  const figures: TillOpenFigures = { shiftId: shift.shift_id, register: shift.register, openedAt: new Date(openedAt).toISOString(), floatCents: fl, expectedCents };
  return { look: say("ready", `Opened on the till at ${clock(shift.opened_at)} with a float of ${formatMoney(fl / 100)}.`, figures), shift };
}

/** What the open sheet shows: the person's open till shift today, or why there is none. Nothing is written. */
export async function look(db: Db, staffId: string, deps: TillDeps): Promise<OpenLook> {
  return (await find(db, staffId, deps)).look;
}

export interface OpenFromTillInput {
  staffId: string;
  actorId: string;
  /** The till shift the person saw: the open is refused if the till's answer now names another. */
  shiftId: unknown;
  /** Needed, as for a typed float, when the till's float is not the expected one. */
  openingNote?: unknown;
}

/** Open the vape till from the person's open till shift: the till is read again now, and must name the shift the person saw. */
export async function open(db: Tx, input: OpenFromTillInput, deps: TillDeps): Promise<{ result: tillSessions.TillSessionRecord | null; figures: TillOpenFigures }> {
  if (typeof input.shiftId !== "string" || input.shiftId === "") throw new Error("shiftId required");
  const found = await find(db, input.staffId, deps);
  if (found.look.state !== "ready" || found.look.figures === null) throw new Error(found.look.message);
  const f = found.look.figures;
  if (f.shiftId !== input.shiftId) throw new Error("The till's shift changed since it was shown. Look at it again before opening.");
  const result = await tillSessions.open(
    db,
    {
      staffId: input.staffId,
      company: COMPANY,
      openingCount: f.floatCents / 100,
      openingNote: typeof input.openingNote === "string" ? input.openingNote.trim() : "",
      actorId: input.actorId,
      fromTill: { shiftId: f.shiftId, openedAt: new Date(f.openedAt) },
    },
    { config: deps.config, now: deps.now },
  );
  return { result, figures: f };
}
