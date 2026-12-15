// Deliveries (card P5-07; docs/components/deliveries.md; docs/adr/0056-deliveries-are-read-and-marked-not-planned.md).
//
// Operations reads a store's deliveries from the till (GET /deliveries, 1.2.0: the address, what to collect, how
// many items, the time it is expected at the door; no customer name, phone or location) and marks a delivery's
// progress: the arrival time, out for delivery, delivered with what was collected, could not deliver. The till
// side and the owner decided (Dec 15): nothing here plans a route or sends a delivery's details to an AI service
// or anyone else; route planning is the Office's. The marks are kept here (with an audit row each); they are sent
// to the till once its next minor version offers them.
//
// The address and note are wiped 7 days after the delivery is done (wipeOld, from the nightly job); the order code,
// postal code and outcome stay.
import { can } from "../auth/abilities";
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import { maybeSecret } from "../lib/config";
import { roundMoney } from "../lib/money";
import { BUDGET_MS, CLIENT_MAX_WAIT_MS, CLIENT_TIMEOUT_MS, MESSAGES, explain, type TillDeps } from "../modules/till-link";
import { tillBaseUrl } from "../till/address";
import { addDays, torontoDay } from "../till/days";
import { tillClientFor } from "../till/index";
import type { Delivery } from "../till/types";

/** How long a done delivery keeps its address (the owner, Dec 12). */
export const KEEP_DETAILS_DAYS = 7;
const DEADLINE_SLACK_MS = 20;
/** Card B2: reading the deliveries and marking them (admin and manager on day one; a driver given the tick). */
const MANAGES = "deliveries";

export interface Actor {
  staffId: string;
  role: string;
  /** The actor's ticks (card B2); absent: their role's day-one ticks. */
  abilities?: readonly string[];
}

// ── Refresh: the till's deliveries copied in ─────────────────

export interface RefreshResult {
  state: "ok" | "off" | "not_configured" | "no_store" | "unreachable" | "refused" | "bad_answer";
  message: string;
  /** How many deliveries the till gave for the days read (the usable ones). */
  read: number;
  from: string | null;
  to: string | null;
}

function setUp(deps: TillDeps): boolean {
  return tillBaseUrl(deps.config.value("till_api_url")) !== null && maybeSecret(deps.env, "till_api_key") !== null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown, max = 500): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null);

/** A delivery as the till sent it, checked; null when it is not usable (it is left out, and counted). */
function usable(d: unknown): Delivery | null {
  if (typeof d !== "object" || d === null) return null;
  const x = d as Delivery;
  const okState = ["waiting", "out", "delivered", "failed", "cancelled"].includes(x.state);
  const okId = typeof x.delivery_id === "string" && /^[0-9a-f-]{36}$/i.test(x.delivery_id);
  const day =
    typeof x.business_day === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(x.business_day) &&
    !Number.isNaN(Date.parse(x.business_day + "T12:00:00Z")) &&
    new Date(x.business_day + "T12:00:00Z").toISOString().slice(0, 10) === x.business_day;
  const moment = (v: unknown): boolean => typeof v === "string" && !Number.isNaN(Date.parse(v));
  const arrivalOk = x.arrival_at === null || x.arrival_at === undefined || moment(x.arrival_at);
  if (!okId || !okState || !text(x.order_code) || !day || !moment(x.placed_at) || !arrivalOk) return null;
  if (typeof x.to_collect !== "object" || x.to_collect === null || num(x.to_collect.amount) === null) return null;
  return x;
}

/** Read the till's deliveries for yesterday to a week ahead and write them in. The address of a wiped delivery is never written back. */
export async function refresh(db: Tx, deps: TillDeps): Promise<RefreshResult> {
  const out = (state: RefreshResult["state"], message: string, read = 0, from: string | null = null, to: string | null = null): RefreshResult => ({ state, message, read, from, to });
  if (!deps.config.boolean("till_enabled")) return out("off", MESSAGES.off);
  if (!setUp(deps)) return out("not_configured", MESSAGES.not_configured);
  const store = await db.maybeOne<{ till_store_id: string }>("select till_store_id::text as till_store_id from ops.till_stores where ended_at is null order by matched_at, match_id limit 1");
  if (store === null) return out("no_store", "The till's store is not matched to this store yet (Staff, Till logins).");
  const today = torontoDay(deps.now);
  const from = addDays(today, -1);
  const to = addDays(today, 7);

  const client = tillClientFor(deps.env, deps.config, { fetch: deps.fetch, sleep: deps.sleep, now: () => new Date(deps.now.getTime() + deps.elapsedMs()), timeoutMs: CLIENT_TIMEOUT_MS, maxWaitMs: CLIENT_MAX_WAIT_MS });
  const stop = new AbortController();
  let rows: unknown[];
  try {
    const work = client.listDeliveries({ storeId: store.till_store_id, from, to });
    work.catch(() => undefined);
    const budget = deps.sleep(BUDGET_MS, stop.signal).then(
      () => "budget" as const,
      () => "budget" as const,
    );
    let first: Awaited<typeof work> | "budget" = await Promise.race([work, budget]);
    while (first === "budget") {
      if (deps.elapsedMs() >= BUDGET_MS - DEADLINE_SLACK_MS) return out("unreachable", "The till did not answer in time (8 seconds). What was read before is shown.");
      first = await work;
    }
    if (!first.ok) {
      const why = explain(first.error);
      // The till answering "no such endpoint": it does not offer its deliveries yet (1.2.0).
      if (first.error.code === "not_found" || first.error.status === 404) return out("refused", "The till does not offer its deliveries yet. Deliveries start once it does.");
      return out(why.state, why.message);
    }
    rows = first.data.deliveries;
  } catch {
    return out("bad_answer", MESSAGES.badAnswer);
  } finally {
    stop.abort();
  }

  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  let read = 0;
  let skipped = 0;
  for (const raw of rows) {
    const d = usable(raw);
    if (d === null) {
      skipped++;
      continue;
    }
    read++;
    const collectMethod = ["none", "cash", "card"].includes(d.to_collect.method) ? d.to_collect.method : "none";
    // Blank is not zero (hard rule 1): a count or a "paid" the till did not give is null, and the screen says so.
    const itemCount = typeof d.item_count === "number" && Number.isInteger(d.item_count) && d.item_count >= 0 ? d.item_count : null;
    const paid = typeof d.paid === "boolean" ? d.paid : null;
    await db.query(
      `insert into ops.deliveries (delivery_id, till_store_id, order_number, business_day, placed_at, website_state, collect_amount, collect_method, postal_code,
                                   arrival_at, item_count, paid, first_seen_at, last_seen_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13)
       on conflict (delivery_id) do update set
         website_state = excluded.website_state, collect_amount = excluded.collect_amount, collect_method = excluded.collect_method, postal_code = excluded.postal_code,
         business_day = excluded.business_day, arrival_at = excluded.arrival_at, item_count = excluded.item_count, paid = excluded.paid, last_seen_at = excluded.last_seen_at`,
      [
        d.delivery_id,
        store.till_store_id,
        text(d.order_code, 60),
        d.business_day,
        d.placed_at,
        d.state,
        roundMoney(Math.max(0, d.to_collect.amount)),
        collectMethod,
        text(d.postal_code, 12) ?? "",
        d.arrival_at ?? null,
        itemCount,
        paid,
        now,
      ],
    );
    await db.query(
      `insert into ops.delivery_customers (delivery_id, address_line, unit, city, note) values ($1, $2, $3, $4, $5)
       on conflict (delivery_id) do update set address_line = excluded.address_line, unit = excluded.unit, city = excluded.city, note = excluded.note
       where ops.delivery_customers.wiped_at is null`,
      [d.delivery_id, text(d.street, 200), text(d.unit, 40), text(d.city, 80), text(d.note, 300)],
    );
  }
  return out(
    "ok",
    `The till gave ${read + skipped} deliver${read + skipped === 1 ? "y" : "ies"} for ${from} to ${to}.` +
      (skipped ? ` ${skipped} could not be read (a date or a field missing) and ${skipped === 1 ? "was" : "were"} left out.` : ""),
    read,
    from,
    to,
  );
}

// ── Reading ─────────────────────────────────────────────────

export interface DeliveryView {
  id: string;
  orderCode: string;
  day: string;
  placedAt: string;
  /** The till's expected time at the door, as last read. */
  arrivalAt: string | null;
  websiteState: string;
  itemCount: number | null;
  paid: boolean | null;
  collect: { amount: number; method: string };
  postalCode: string;
  /** Null once wiped. */
  address: { street: string | null; unit: string | null; city: string | null; note: string | null } | null;
  /** The marks made here. */
  eta: { at: string; by: string } | null;
  out: { at: string; by: string } | null;
  outcome: { kind: "delivered" | "failed"; at: string; by: string; reason: string | null; collected: { amount: number; method: string } | null } | null;
  /** Whether the marks reached the till: not yet, its next minor version offers them. */
  sentToTill: false;
}

interface Row {
  delivery_id: string;
  order_number: string;
  day: string;
  placed_at: Date;
  arrival_at: Date | null;
  website_state: string;
  item_count: number | null;
  paid: boolean | null;
  collect_amount: string;
  collect_method: string;
  postal_code: string;
  eta_at: Date | null;
  eta_set_by: string | null;
  out_at: Date | null;
  out_by: string | null;
  outcome: string | null;
  outcome_at: Date | null;
  outcome_by: string | null;
  failed_reason: string | null;
  collected_amount: string | null;
  collected_method: string | null;
  address_line: string | null;
  unit: string | null;
  city: string | null;
  note: string | null;
  wiped_at: Date | null;
}

const SELECT = `select d.delivery_id::text, d.order_number, d.business_day::text as day, d.placed_at, d.arrival_at, d.website_state, d.item_count, d.paid, d.collect_amount::text,
         d.collect_method, d.postal_code, d.eta_at, d.eta_set_by, d.out_at, d.out_by, d.outcome, d.outcome_at, d.outcome_by, d.failed_reason, d.collected_amount::text, d.collected_method,
         c.address_line, c.unit, c.city, c.note, c.wiped_at
    from ops.deliveries d left join ops.delivery_customers c on c.delivery_id = d.delivery_id`;

function view(r: Row): DeliveryView {
  const collected = r.collected_method !== null && r.collected_amount !== null ? { amount: Number(r.collected_amount), method: r.collected_method } : null;
  return {
    id: r.delivery_id,
    orderCode: r.order_number,
    day: r.day,
    placedAt: r.placed_at.toISOString(),
    arrivalAt: r.arrival_at ? r.arrival_at.toISOString() : null,
    websiteState: r.website_state,
    itemCount: r.item_count,
    paid: r.paid,
    collect: { amount: Number(r.collect_amount), method: r.collect_method },
    postalCode: r.postal_code,
    address: r.wiped_at !== null ? null : { street: r.address_line, unit: r.unit, city: r.city, note: r.note },
    eta: r.eta_at && r.eta_set_by ? { at: r.eta_at.toISOString(), by: r.eta_set_by } : null,
    out: r.out_at && r.out_by ? { at: r.out_at.toISOString(), by: r.out_by } : null,
    outcome: r.outcome && r.outcome_at && r.outcome_by ? { kind: r.outcome as "delivered" | "failed", at: r.outcome_at.toISOString(), by: r.outcome_by, reason: r.failed_reason, collected } : null,
    sentToTill: false,
  };
}

export async function deliveriesOn(db: Db, day: string): Promise<DeliveryView[]> {
  return (await db.query<Row>(`${SELECT} where d.business_day = $1 order by d.arrival_at nulls last, d.placed_at, d.delivery_id`, [day])).map(view);
}

async function deliveryById(db: Db, id: string): Promise<DeliveryView | null> {
  const r = await db.maybeOne<Row>(`${SELECT} where d.delivery_id = $1`, [id]);
  return r === null ? null : view(r);
}

// ── The marks ───────────────────────────────────────────────

/** The delivery to mark, locked; whoever holds the Deliveries tick. A cancelled order takes only "could not deliver". */
async function toMark(db: Tx, deliveryId: unknown, actor: Actor, mark: "eta" | "out" | "delivered" | "failed"): Promise<DeliveryView> {
  if (!can(actor, MANAGES)) throw new Error("FORBIDDEN: marking a delivery needs the Deliveries tick");
  if (typeof deliveryId !== "string" || !/^[0-9a-f-]{36}$/i.test(deliveryId)) throw new Error("deliveryId required");
  await db.query("select 1 from ops.deliveries where delivery_id = $1 for update", [deliveryId]);
  const d = await deliveryById(db, deliveryId);
  if (d === null) throw new Error("No such delivery.");
  if (d.outcome !== null) throw new Error(`Order ${d.orderCode} is already recorded as ${d.outcome.kind === "delivered" ? "delivered" : "could not deliver"}.`);
  if (d.websiteState === "cancelled" && mark !== "failed") throw new Error(`The till says order ${d.orderCode} was cancelled. Check with the shop before going.`);
  return d;
}

/** The arrival time: when the driver expects to be at the door (Toronto, from now to 12 hours ahead). */
export async function setEta(db: Tx, input: { deliveryId: unknown; eta: unknown }, actor: Actor, now: Date): Promise<DeliveryView> {
  const d = await toMark(db, input.deliveryId, actor, "eta");
  const eta = new Date(String(input.eta ?? ""));
  if (Number.isNaN(eta.getTime())) throw new Error("The arrival time must be a time.");
  if (eta.getTime() < now.getTime() - 5 * 60_000 || eta.getTime() > now.getTime() + 12 * 3_600_000) throw new Error("The arrival time must be from now to 12 hours ahead.");
  await db.query("update ops.deliveries set eta_at = $2, eta_set_by = $3, eta_set_at = $4 where delivery_id = $1", [d.id, eta, actor.staffId, now]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.eta", targetType: "deliveries", targetId: d.id, after: { eta: eta.toISOString() } }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

export async function markOut(db: Tx, input: { deliveryId: unknown }, actor: Actor, now: Date): Promise<DeliveryView> {
  const d = await toMark(db, input.deliveryId, actor, "out");
  if (d.out !== null) throw new Error(`Order ${d.orderCode} is already out for delivery.`);
  await db.query("update ops.deliveries set out_by = $2, out_at = $3 where delivery_id = $1", [d.id, actor.staffId, now]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.out", targetType: "deliveries", targetId: d.id }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

/** Delivered, with what was collected at the door: the amount and cash or card ("none" when nothing was). Out for delivery comes first, as on the till. */
export async function markDelivered(db: Tx, input: { deliveryId: unknown; collectedAmount: unknown; collectedMethod: unknown }, actor: Actor, now: Date): Promise<DeliveryView> {
  const d = await toMark(db, input.deliveryId, actor, "delivered");
  if (d.out === null) throw new Error(`Mark order ${d.orderCode} out for delivery first.`);
  const method = input.collectedMethod;
  if (method !== "none" && method !== "cash" && method !== "card") throw new Error("Say how it was paid at the door: cash, card, or nothing collected.");
  const amount = method === "none" ? 0 : typeof input.collectedAmount === "number" && Number.isFinite(input.collectedAmount) ? roundMoney(input.collectedAmount) : Number.NaN;
  if (Number.isNaN(amount) || amount < 0 || amount > 10_000) throw new Error("Enter the amount collected at the door.");
  if (method !== "none" && amount === 0) throw new Error("Enter the amount collected at the door, or choose nothing collected.");
  await db.query("update ops.deliveries set outcome = 'delivered', outcome_by = $2, outcome_at = $3, collected_amount = $4, collected_method = $5 where delivery_id = $1", [
    d.id,
    actor.staffId,
    now,
    amount,
    method,
  ]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.delivered", targetType: "deliveries", targetId: d.id, after: { collected: { amount, method }, toCollect: d.collect } }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

export async function markFailed(db: Tx, input: { deliveryId: unknown; reason: unknown }, actor: Actor, now: Date): Promise<DeliveryView> {
  const d = await toMark(db, input.deliveryId, actor, "failed");
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 3 || reason.length > 300) throw new Error("Say why it could not be delivered: 3 to 300 characters.");
  await db.query("update ops.deliveries set outcome = 'failed', outcome_by = $2, outcome_at = $3, failed_reason = $4 where delivery_id = $1", [d.id, actor.staffId, now, reason]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.failed", targetType: "deliveries", targetId: d.id, details: reason }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

// ── The 7-day wipe ──────────────────────────────────────────

/**
 * Blank the address and note of every delivery done more than KEEP_DETAILS_DAYS ago (and the name and phone a row
 * read before migration 0034 may still hold): our outcome recorded that long
 * ago, or its delivery day that long past whatever its state (an order nobody closed here, last read as waiting, is not
 * kept for ever: refresh no longer reads its day). One audit row with how many.
 */
export async function wipeOld(db: Tx, now: Date, actorId = "SYSTEM"): Promise<number> {
  const cutoff = new Date(now.getTime() - KEEP_DETAILS_DAYS * 86_400_000);
  const cutoffDay = torontoDay(cutoff);
  const wiped = await db.query<{ delivery_id: string }>(
    `update ops.delivery_customers c set name = null, phone = null, address_line = null, unit = null, city = null, note = null, wiped_at = $1
       from ops.deliveries d
      where d.delivery_id = c.delivery_id and c.wiped_at is null
        and ((d.outcome_at is not null and d.outcome_at < $2) or d.business_day < $3::date)
      returning c.delivery_id::text`,
    [now, cutoff, cutoffDay],
  );
  if (wiped.length > 0) await audit.write(db, { actorId, action: "delivery.details_wiped", targetType: "delivery_customers", targetId: String(wiped.length), after: { count: wiped.length, keptDays: KEEP_DETAILS_DAYS } }, { now });
  return wiped.length;
}

export { torontoDay };
