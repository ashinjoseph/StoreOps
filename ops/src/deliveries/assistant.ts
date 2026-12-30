// AI route planning in Operations (contract 1.3.0, the till side's note of Dec 29; ADR-0057).
//
// An assistant, with a key made for delivery planning only, reads today's stops (deliveriesToPlan) and proposes the
// order and arrival times (proposePlan). Nothing it proposes reaches the till: the driver uses the plan or dismisses
// it on the Deliveries screen (decidePlan), and only then is it sent (plans.sendPlan).
//
// The gate: the till's `planning.ai_planning`, read with the deliveries on every call and never remembered. While it
// is false both tools refuse with the till's reason, and no delivery detail reaches an assistant.
//
// What an assistant is given, and nothing else: the order code, state, street, unit, city, postal code, the note,
// the arrival time, when it was placed, whether it is paid, what to collect, the number of items and each line's
// name, flavour and quantity. Never the customer's name or phone, a price, the bill or a line's code; and any email
// or phone number typed into the address or the note is blanked first (the contract's two patterns, in its order).
import { can } from "../auth/abilities";
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import type { TillDeps } from "../modules/till-link";
import { torontoDay } from "../till/days";
import type { DeliveryPlanResult, Planning } from "../till/types";
import { type Actor, ORDER_CODE, refresh } from "./deliveries";
import { PLAN_COLUMNS, type PlanRow, type PlanView, planById, plansOn, sendPlan } from "./plans";

const MANAGES = "deliveries";
const EMAIL = /[^\s@]+@[^\s@]+/g;
const PHONE = /(\+?1[ .-]?)?\(?[0-9]{3}\)?[ .-]?[0-9]{3}[ .-]?[0-9]{4}/g;

/** The contract's blanking, in its order: an email first, then a phone number. */
export function blank(text: string | null): string | null {
  if (text === null) return null;
  return text.replace(EMAIL, "(email removed)").replace(PHONE, "(phone removed)");
}

const STREET_TYPES = "street|str|st|avenue|ave|av|road|rd|drive|dr|boulevard|blvd|crescent|cres|cr|court|crt|ct|lane|ln|place|pl|way|terrace|terr|trail|trl|circle|cir|square|sq|parkway|pkwy|gate|grove|gardens|gdns|heights|hts|highway|hwy";
const DIRECTIONS = "north|south|east|west|n|s|e|w";
const escapeRe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * An address taken out of an assistant's words, however it is said: whole, without its number, with its type
 * abbreviated or left off, in any letter case. The street's own name is what is looked for.
 */
export function blankStreet(words: string, address: string | null): string {
  const whole = (address ?? "").trim();
  if (whole.length < 3) return words;
  let out = words.replace(new RegExp(escapeRe(whole), "gi"), "(address removed)");
  const name = whole
    .replace(/^[#\d][\w-]*\s+/, "")
    .replace(new RegExp(`(\\s+(${DIRECTIONS})\\.?)?$`, "i"), "")
    .replace(new RegExp(`\\s+(${STREET_TYPES})\\.?$`, "i"), "")
    .trim();
  if (name.length >= 3 && /[a-z]/i.test(name)) {
    out = out.replace(new RegExp(`(\\b\\d+[a-z]?\\s+)?\\b${escapeRe(name)}\\b(\\s+(${STREET_TYPES})\\b\\.?)?(\\s+(${DIRECTIONS})\\b\\.?)?`, "gi"), "(address removed)");
  }
  return out;
}

/** HH:MM, 24-hour, Toronto time. */
export function torontoClock(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${v("hour")}:${v("minute")}`;
}

/** Today's HH:MM (Toronto) as a moment; null when not a time. */
function atToday(hhmm: string, now: Date): Date | null {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(hhmm);
  if (!m) return null;
  // Toronto is UTC-5 or UTC-4: try both and keep the one that reads back as the same day and clock.
  const day = torontoDay(now);
  for (const off of [5, 4]) {
    const at = new Date(`${day}T${m[1]}:${m[2]}:00Z`);
    at.setUTCHours(at.getUTCHours() + off);
    if (torontoDay(at) === day && torontoClock(at) === hhmm) return at;
  }
  return null;
}

export interface PlannableStop {
  order: string;
  state: "accepted" | "out";
  street: string | null;
  unit?: string;
  city: string | null;
  postal_code: string;
  note?: string;
  eta?: string;
  placed_at: string;
  paid: boolean | null;
  items: number | null;
  contents: Array<{ name: string; flavour?: string; qty: number }>;
  collect?: { amount: number; by: string };
}

interface StopRow {
  delivery_id: string;
  order_number: string;
  website_state: "accepted" | "out";
  arrival_at: Date | null;
  placed_at: Date;
  paid: boolean | null;
  item_count: number | null;
  collect_amount: string;
  collect_method: string;
  postal_code: string;
  address_line: string | null;
  unit: string | null;
  city: string | null;
  note: string | null;
  contents: Array<{ name: string; flavour?: string; qty: number }> | null;
}

/** Today's stops of the store: accepted or out, not closed here, ordered by arrival time, then when placed. */
async function stopsToday(db: Db, day: string): Promise<StopRow[]> {
  return db.query<StopRow>(
    `select d.delivery_id::text, d.order_number, d.website_state, d.arrival_at, d.placed_at, d.paid, d.item_count, d.collect_amount::text, d.collect_method, d.postal_code,
            c.address_line, c.unit, c.city, c.note, c.contents
       from ops.deliveries d left join ops.delivery_customers c on c.delivery_id = d.delivery_id
      where d.business_day = $1 and d.website_state in ('accepted', 'out') and d.outcome is null
      order by d.arrival_at nulls last, d.placed_at, d.order_number`,
    [day],
  );
}

function asStop(r: StopRow): PlannableStop {
  const note = blank(r.note);
  const unit = blank(r.unit);
  return {
    order: r.order_number,
    state: r.website_state,
    street: blank(r.address_line),
    ...(unit ? { unit } : {}),
    city: blank(r.city),
    postal_code: r.postal_code,
    ...(note ? { note } : {}),
    ...(r.arrival_at ? { eta: torontoClock(r.arrival_at) } : {}),
    placed_at: r.placed_at.toISOString().replace(/\.\d{3}Z$/, "Z"),
    paid: r.paid,
    items: r.item_count,
    // Name, flavour and quantity only: never a price, a line total, a code or the bill.
    contents: (r.contents ?? []).map((l) => ({ name: l.name, ...(l.flavour ? { flavour: l.flavour } : {}), qty: l.qty })),
    ...(r.collect_method !== "none" && r.paid !== true ? { collect: { amount: Number(r.collect_amount), by: r.collect_method } } : {}),
  };
}

const NOTES =
  "Each stop is one of today's website deliveries that the shop has accepted (or that is out with the driver), in the order of its arrival time. " +
  "Customers' names and phone numbers are never given, and any phone number or email typed into an address or a note is removed. " +
  "Times are Toronto time, 24-hour HH:MM; placed_at is UTC. " +
  "A plan changes nothing until the driver approves it on the Deliveries screen. Each changed arrival time emails its customer once, so propose a plan once it is settled. " +
  "Accepting a waiting order, going out, delivered and could not deliver are done by people, not by a plan.";

export type ToolRefusal = { refused: string };

/** The gate: read the till now (never remember a `true`), and refuse with its reason unless an assistant may plan. */
async function gate(db: Tx, deps: TillDeps): Promise<{ planning: Planning; day: string } | ToolRefusal> {
  const r = await refresh(db, deps);
  if (r.state !== "ok") return { refused: r.message };
  if (r.planning === null) return { refused: "The till does not say whether an assistant may plan deliveries, so none may." };
  if (!r.planning.ai_planning) return { refused: r.planning.reason ?? "The owner has not switched AI route planning on in the Office." };
  return { planning: r.planning, day: torontoDay(deps.now) };
}

export interface PlanKey {
  keyId: string;
  label: string;
  staffId: string;
  role: string;
  abilities: readonly string[];
}

/** deliveries_to_plan: today's stops for an assistant, blanked; the gate first. */
export async function deliveriesToPlan(db: Tx, deps: TillDeps, key: PlanKey) {
  if (!can(key, MANAGES)) return { refused: "This key's person may not see deliveries." };
  const g = await gate(db, deps);
  if ("refused" in g) return g;
  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  const stops = (await stopsToday(db, g.day)).map(asStop);
  const waiting = await db.one<{ n: number }>("select count(*)::int as n from ops.deliveries where business_day = $1 and website_state = 'waiting'", [g.day]);
  const newest = await db.maybeOne<{ state: string; made_at: Date; stops: number; decided_note: string | null; day: string }>(
    `select p.state, p.made_at, (select count(*)::int from ops.delivery_plan_stops s where s.plan_id = p.plan_id) as stops, p.decided_note, p.business_day::text as day
       from ops.delivery_plans p where p.made_by_key = $1 and p.business_day = $2 order by p.made_at desc limit 1`,
    [key.keyId, g.day],
  );
  return {
    day: g.day,
    now: torontoClock(now),
    start: { name: g.planning.start.name, address: g.planning.start.address },
    timing: { deliveries_from: g.planning.deliveries_from, same_day_by: g.planning.same_day_by },
    stops,
    waiting_to_accept: waiting.n,
    plan: newest
      ? { state: newest.state === "approved" ? "approved" : newest.state === "waiting" ? "waiting" : newest.state === "declined" || newest.state === "refused" ? "declined" : "expired", made_at: torontoClock(newest.made_at), stops: newest.stops, note: newest.decided_note }
      : null,
    notes: NOTES,
  };
}

/** delivery_plan_propose: the stops in route order with their times, and one line why. Stored without an address. */
export async function proposePlan(db: Tx, deps: TillDeps, key: PlanKey, input: { stops: Array<{ order: string; eta: string }>; why: string }) {
  if (!can(key, MANAGES)) return { refused: "This key's person may not see deliveries." };
  const g = await gate(db, deps);
  if ("refused" in g) return g;
  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  const why = String(input.why ?? "").trim();
  if (why.length < 3 || why.length > 300) return { refused: "why: say in 3 to 300 characters why this order." };
  if (!Array.isArray(input.stops) || input.stops.length < 1 || input.stops.length > 50) return { refused: "stops: give 1 to 50 stops, in the order the driver goes." };
  const rows = await stopsToday(db, g.day);
  const byOrder = new Map(rows.map((r) => [r.order_number, r]));
  const seen = new Set<string>();
  const planned: Array<{ row: StopRow; at: Date }> = [];
  for (const st of input.stops) {
    const code = String(st.order ?? "");
    if (seen.has(code)) return { refused: `${code} is in the plan twice: give each order once.` };
    seen.add(code);
    const row = ORDER_CODE.test(code) ? byOrder.get(code) : undefined;
    if (row === undefined) return { refused: `${code} is not a delivery that can be planned now (deliveries_to_plan lists them)` };
    const at = atToday(String(st.eta ?? ""), now);
    if (at === null || at.getTime() <= now.getTime()) return { refused: `${code}: give its arrival time as HH:MM, today, later than now` };
    planned.push({ row, at });
  }
  // Nothing of an address is kept: the line why is blanked of emails, phones and today's streets.
  let kept = blank(why) ?? "";
  for (const r of rows) kept = blankStreet(blankStreet(kept, r.address_line), r.unit);
  // A waiting plan from the same key is closed first.
  await db.query(
    "update ops.delivery_plans set state = 'replaced', decided_by = $2, decided_at = $3, decided_note = 'Replaced by a newer plan' where made_by_key = $1 and business_day = $4 and state = 'waiting'",
    [key.keyId, key.staffId, now, g.day],
  );
  const store = await db.one<{ till_store_id: string }>("select till_store_id::text from ops.deliveries where delivery_id = $1", [planned[0]!.row.delivery_id]);
  const plan = await db.one<{ plan_id: string }>(
    `insert into ops.delivery_plans (till_store_id, business_day, made_by_kind, made_by_key, made_by_label, made_by, why, state, made_at)
     values ($1, $2, 'assistant', $3, $4, $5, $6, 'waiting', $7) returning plan_id::text`,
    [store.till_store_id, g.day, key.keyId, key.label.slice(0, 80), key.staffId, kept.slice(0, 300), now],
  );
  for (const [i, p] of planned.entries()) {
    await db.query("insert into ops.delivery_plan_stops (plan_id, seq, order_number, new_eta, old_eta, postal_prefix) values ($1, $2, $3, $4, $5, $6)", [
      plan.plan_id,
      i,
      p.row.order_number,
      p.at,
      p.row.arrival_at,
      p.row.postal_code ? p.row.postal_code.slice(0, 3) : null,
    ]);
  }
  await audit.write(db, { actorId: key.staffId, action: "delivery.plan_proposed", targetType: "delivery_plans", targetId: plan.plan_id, after: { key: key.keyId, stops: planned.length } }, { now });
  const first = torontoClock(planned[0]!.at);
  const last = torontoClock(planned[planned.length - 1]!.at);
  return {
    id: plan.plan_id,
    summary: `Delivery plan: ${planned.length} stop${planned.length === 1 ? "" : "s"}, first ${first}, last ${last}`,
    state: "waiting" as const,
    message: "The driver approves it on the Deliveries screen; nothing has changed yet.",
  };
}

/**
 * The driver's decision: use the plan (sent to the till, which sets the times and emails the customers) or dismiss it
 * (nothing is sent). Only a person with the Deliveries tick, signed in as themselves; never automatic.
 */
export async function decidePlan(
  db: Tx,
  input: { planId: unknown; use: unknown },
  actor: Actor,
  deps: TillDeps,
): Promise<{ plan: PlanView; result: DeliveryPlanResult | null; refused: string | null }> {
  if (!can(actor, MANAGES)) throw new Error("FORBIDDEN: deciding a delivery plan needs the Deliveries tick");
  if (typeof input.planId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.planId)) throw new Error("planId required");
  if (typeof input.use !== "boolean") throw new Error("use must be true (use this plan) or false (dismiss it)");
  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  const plan = await db.maybeOne<PlanRow>(`select ${PLAN_COLUMNS} from ops.delivery_plans where plan_id = $1 for update`, [input.planId]);
  if (plan === null) throw new Error("No such plan.");
  if (plan.state !== "waiting") throw new Error(`This plan is already ${plan.state}.`);
  if (plan.day !== torontoDay(now)) throw new Error("This plan was for another day and has expired: ask for a new plan.");
  if (!input.use) {
    await db.query("update ops.delivery_plans set state = 'declined', decided_by = $2, decided_at = $3 where plan_id = $1", [plan.plan_id, actor.staffId, now]);
    await audit.write(db, { actorId: actor.staffId, action: "delivery.plan_declined", targetType: "delivery_plans", targetId: plan.plan_id }, { now });
    return { plan: (await planById(db, plan.plan_id, now)) as PlanView, result: null, refused: null };
  }
  const stops = await db.query<{ order_number: string; new_eta: Date }>("select order_number, new_eta from ops.delivery_plan_stops where plan_id = $1 order by seq", [plan.plan_id]);
  const sent = await sendPlan(db, plan, stops.map((s) => ({ order: s.order_number, eta: s.new_eta })), actor, deps);
  // After sending, the till's times are the truth: read them again.
  await refresh(db, deps);
  const view = (await planById(db, plan.plan_id, now)) as PlanView;
  return "refused" in sent ? { plan: view, result: null, refused: sent.refused } : { plan: view, result: sent, refused: null };
}

export { plansOn };
