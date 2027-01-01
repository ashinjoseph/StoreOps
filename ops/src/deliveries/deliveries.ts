// Deliveries (card P5-07; docs/components/deliveries.md; docs/adr/0056-deliveries-are-read-and-marked-not-planned.md).
//
// Operations reads a store's deliveries from the till (GET /deliveries, 1.4.0: the customer's name and phone, the
// address, what is in the bag and its bill, what to collect, the time it is expected at the door; no location) and
// sends the driver's marks to the till (POST /deliveries/{order}/mark: out, delivered, could not deliver), as the
// person who pressed the button, under the till's own rules; the till emails the customer. At the door, part of an
// order can be left with the driver (POST /deliveries/{order}/change, previewed first; the till prices it). An arrival time goes to
// the till as a plan of one stop (plans.ts). Nothing here sends a delivery's details to a third party, a log or an
// audit row (an audit row names the order code only), and the customer is never messaged from Operations. ADR-0057.
//
// The customer's name, phone, address, note, contents and bill are wiped 7 days after the delivery ended (wipeOld,
// from the nightly job); the order code, postal code and outcome stay.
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
import type { Delivery, DeliveryBill, DeliveryFailedReason, DeliveryLine, DeliveryMarkRequest, Planning, TillError } from "../till/types";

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
  /** The till's `planning` (1.3.0), as just read: never remembered. Null when it gave none (a 1.2.0 till) or was not read. */
  planning: Planning | null;
}

function setUp(deps: TillDeps): boolean {
  return tillBaseUrl(deps.config.value("till_api_url")) !== null && maybeSecret(deps.env, "till_api_key") !== null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown, max = 500): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null);
const STATES = ["waiting", "accepted", "out", "delivered", "failed", "cancelled"];
/** The till's order code (1.2.0): R, six digits, a dash, four letters or digits. */
export const ORDER_CODE = /^R[0-9]{6}-[A-Z0-9]{4}$/;
/** The four reasons the till takes for "could not deliver". */
export const FAILED_REASONS = ["nobody_home", "no_id", "name_mismatch", "other"] as const;

/** A delivery as the till sent it, checked; null when it is not usable (it is left out, and counted). */
function usable(d: unknown): Delivery | null {
  if (typeof d !== "object" || d === null) return null;
  const x = d as Delivery;
  const day =
    typeof x.business_day === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(x.business_day) &&
    !Number.isNaN(Date.parse(x.business_day + "T12:00:00Z")) &&
    new Date(x.business_day + "T12:00:00Z").toISOString().slice(0, 10) === x.business_day;
  const moment = (v: unknown): boolean => typeof v === "string" && !Number.isNaN(Date.parse(v));
  const etaOk = x.eta === null || x.eta === undefined || moment(x.eta);
  if (typeof x.order !== "string" || !ORDER_CODE.test(x.order) || !STATES.includes(x.state) || !day || !moment(x.placed_at) || !etaOk) return null;
  if (x.to_collect !== null && x.to_collect !== undefined) {
    if (typeof x.to_collect !== "object" || num(x.to_collect.amount) === null || !["cash", "card"].includes(x.to_collect.method)) return null;
  }
  return x;
}

/**
 * Read the till's deliveries for yesterday to a week ahead and write them in, matched on the order code. The
 * customer's details of a wiped delivery are never written back. A delivery we hold for one of those days that the
 * till no longer lists is "gone" (the shop changed it to a pickup): not an error, and it comes back if listed again.
 */
export async function refresh(db: Tx, deps: TillDeps): Promise<RefreshResult> {
  const out = (state: RefreshResult["state"], message: string, read = 0, from: string | null = null, to: string | null = null, planning: Planning | null = null): RefreshResult => ({
    state,
    message,
    read,
    from,
    to,
    planning,
  });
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
  let planning: Planning | null = null;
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
    planning = usablePlanning(first.data.planning);
  } catch {
    return out("bad_answer", MESSAGES.badAnswer);
  } finally {
    stop.abort();
  }

  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  let read = 0;
  let skipped = 0;
  const seen: string[] = [];
  for (const raw of rows) {
    const d = usable(raw);
    if (d === null) {
      skipped++;
      continue;
    }
    read++;
    seen.push(d.order);
    await writeDelivery(db, store.till_store_id, d, now);
  }
  // Only when every row was read: a row we could not read is not "gone".
  const gone =
    skipped === 0
      ? await db.query<{ delivery_id: string }>(
          `update ops.deliveries set website_state = 'gone', last_seen_at = $4
            where till_store_id = $1 and business_day between $2::date and $3::date and website_state <> 'gone' and outcome is null
              and not (order_number = any($5::text[]))
            returning delivery_id::text`,
          [store.till_store_id, from, to, now, seen],
        )
      : [];
  return out(
    "ok",
    `The till gave ${read + skipped} deliver${read + skipped === 1 ? "y" : "ies"} for ${from} to ${to}.` +
      (skipped ? ` ${skipped} could not be read (a date or a field missing) and ${skipped === 1 ? "was" : "were"} left out.` : "") +
      (gone.length ? ` ${gone.length} no longer ${gone.length === 1 ? "is a delivery" : "are deliveries"} (changed to a pickup).` : ""),
    read,
    from,
    to,
    planning,
  );
}

/** The till's `planning`, checked; null when it is not usable (then no assistant may plan). */
function usablePlanning(p: unknown): Planning | null {
  if (typeof p !== "object" || p === null) return null;
  const x = p as Planning;
  if (typeof x.ai_planning !== "boolean" || typeof x.start !== "object" || x.start === null) return null;
  const hhmm = (v: unknown): string | null => (typeof v === "string" && /^[0-2][0-9]:[0-5][0-9]$/.test(v) ? v : null);
  return {
    ai_planning: x.ai_planning,
    reason: text(x.reason, 300),
    start: { name: text(x.start.name, 120) ?? "", address: text(x.start.address, 200) },
    deliveries_from: hhmm(x.deliveries_from),
    same_day_by: hhmm(x.same_day_by),
  };
}

/** A line as kept: what the screen shows. No sku: nothing here needs it. */
function keptLines(v: unknown): Array<Omit<DeliveryLine, "sku">> | null {
  if (!Array.isArray(v)) return null;
  const out: Array<Omit<DeliveryLine, "sku">> = [];
  for (const l of v) {
    if (typeof l !== "object" || l === null) return null;
    const x = l as DeliveryLine;
    if (!Number.isInteger(x.line) || !Number.isInteger(x.qty) || num(x.unit_price) === null || num(x.line_total) === null || text(x.name, 200) === null) return null;
    out.push({ line: x.line, name: text(x.name, 200)!, ...(text(x.flavour, 120) ? { flavour: text(x.flavour, 120)! } : {}), qty: x.qty, unit_price: x.unit_price, line_total: x.line_total });
  }
  return out;
}

function keptBill(v: unknown): DeliveryBill | null {
  if (typeof v !== "object" || v === null) return null;
  const x = v as DeliveryBill;
  const nums = [x.subtotal, x.discount, x.delivery_fee, x.hst, x.total];
  if (nums.some((n) => num(n) === null) || !["interac", "card_door", "cash_door"].includes(x.payment) || typeof x.paid !== "boolean") return null;
  return { subtotal: x.subtotal, discount: x.discount, delivery_fee: x.delivery_fee, hst: x.hst, total: x.total, payment: x.payment, paid: x.paid };
}

/** One delivery as the till gave it, written in (matched on the order code). A wiped customer row is never written back. Returns our id. */
export async function writeDelivery(db: Tx, tillStoreId: string, d: Delivery, now: Date): Promise<string> {
  // Blank is not zero (hard rule 1): a count the till did not give is null, and the screen says so.
  const itemCount = typeof d.items === "number" && Number.isInteger(d.items) && d.items >= 0 ? d.items : null;
  const paid = typeof d.paid === "boolean" ? d.paid : null;
  const collect = d.to_collect ? { amount: roundMoney(Math.max(0, d.to_collect.amount)), method: d.to_collect.method } : { amount: 0, method: "none" };
  const row = await db.one<{ delivery_id: string }>(
    `insert into ops.deliveries (till_store_id, order_number, business_day, placed_at, website_state, collect_amount, collect_method, postal_code,
                                 arrival_at, item_count, paid, first_seen_at, last_seen_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)
     on conflict (order_number) do update set
       website_state = excluded.website_state, collect_amount = excluded.collect_amount, collect_method = excluded.collect_method, postal_code = excluded.postal_code,
       business_day = excluded.business_day, arrival_at = excluded.arrival_at, item_count = excluded.item_count, paid = excluded.paid, last_seen_at = excluded.last_seen_at
     returning delivery_id::text`,
    [tillStoreId, d.order, d.business_day, d.placed_at, d.state, collect.amount, collect.method, text(d.postal_code, 12) ?? "", d.eta ?? null, itemCount, paid, now],
  );
  const lines = keptLines(d.contents);
  const bill = keptBill(d.bill);
  await db.query(
    `insert into ops.delivery_customers (delivery_id, name, phone, address_line, unit, city, note, contents, bill) values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
     on conflict (delivery_id) do update set name = excluded.name, phone = excluded.phone, address_line = excluded.address_line, unit = excluded.unit,
       city = excluded.city, note = excluded.note, contents = excluded.contents, bill = excluded.bill
     where ops.delivery_customers.wiped_at is null`,
    [row.delivery_id, text(d.customer_name, 120), text(d.customer_phone, 40), text(d.street, 200), text(d.unit, 40), text(d.city, 80), text(d.note, 300), lines === null ? null : JSON.stringify(lines), bill === null ? null : JSON.stringify(bill)],
  );
  return row.delivery_id;
}

// ── Reading ─────────────────────────────────────────────────

export interface DeliveryView {
  id: string;
  orderCode: string;
  day: string;
  placedAt: string;
  /** The till's expected time at the door, as last read (also the time the customer was told). */
  arrivalAt: string | null;
  /** The till's state as last read; `gone` when it is no longer a delivery (changed to a pickup). */
  websiteState: string;
  itemCount: number | null;
  paid: boolean | null;
  collect: { amount: number; method: string };
  postalCode: string;
  /** Null once wiped: the customer's name and phone (for the driver to check who receives it, and to call), the address and note. */
  customer: { name: string | null; phone: string | null } | null;
  /** What is in the bag, as the till gave it (1.3.0); null when it gave none, or once wiped. */
  contents: Array<{ line: number; name: string; flavour: string | null; qty: number; unitPrice: number; lineTotal: number }> | null;
  /** The till's bill, shown as given and never worked out again; null when none, or once wiped. */
  bill: DeliveryBill | null;
  address: { street: string | null; unit: string | null; city: string | null; note: string | null } | null;
  /** The marks made here. */
  eta: { at: string; by: string } | null;
  out: { at: string; by: string } | null;
  outcome: { kind: "delivered" | "failed"; at: string; by: string; reason: string | null; note: string | null; collected: { amount: number; method: string } | null } | null;
  /** The marks are sent to the till (1.3.0); kept here too, with who and when. */
  sentToTill: true;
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
  failed_note: string | null;
  collected_amount: string | null;
  collected_method: string | null;
  name: string | null;
  phone: string | null;
  contents: Array<Omit<DeliveryLine, "sku">> | null;
  bill: DeliveryBill | null;
  address_line: string | null;
  unit: string | null;
  city: string | null;
  note: string | null;
  wiped_at: Date | null;
}

const SELECT = `select d.delivery_id::text, d.order_number, d.business_day::text as day, d.placed_at, d.arrival_at, d.website_state, d.item_count, d.paid, d.collect_amount::text,
         d.collect_method, d.postal_code, d.eta_at, d.eta_set_by, d.out_at, d.out_by, d.outcome, d.outcome_at, d.outcome_by, d.failed_reason, d.failed_note, d.collected_amount::text, d.collected_method,
         c.name, c.phone, c.contents, c.bill, c.address_line, c.unit, c.city, c.note, c.wiped_at
    from ops.deliveries d left join ops.delivery_customers c on c.delivery_id = d.delivery_id`;

/** The kept lines as the screen reads them. */
function linesView(lines: Array<Omit<DeliveryLine, "sku">> | null): DeliveryView["contents"] {
  return lines === null ? null : lines.map((l) => ({ line: l.line, name: l.name, flavour: l.flavour ?? null, qty: l.qty, unitPrice: Number(l.unit_price), lineTotal: Number(l.line_total) }));
}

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
    customer: r.wiped_at !== null ? null : { name: r.name, phone: r.phone },
    contents: r.wiped_at !== null || !Array.isArray(r.contents) ? null : linesView(r.contents),
    bill: r.wiped_at !== null || r.bill === null ? null : r.bill,
    address: r.wiped_at !== null ? null : { street: r.address_line, unit: r.unit, city: r.city, note: r.note },
    eta: r.eta_at && r.eta_set_by ? { at: r.eta_at.toISOString(), by: r.eta_set_by } : null,
    out: r.out_at && r.out_by ? { at: r.out_at.toISOString(), by: r.out_by } : null,
    outcome: r.outcome && r.outcome_at && r.outcome_by ? { kind: r.outcome as "delivered" | "failed", at: r.outcome_at.toISOString(), by: r.outcome_by, reason: r.failed_reason, note: r.failed_note, collected } : null,
    sentToTill: true,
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

const STATE_WORDS: Record<string, string> = {
  waiting: "is waiting to be accepted in the Office",
  delivered: "is already recorded in the Office as delivered",
  failed: "is already recorded in the Office as could not deliver",
  cancelled: "was cancelled",
  gone: "is no longer a delivery (changed to a pickup)",
};

/**
 * The delivery to mark, locked; whoever holds the Deliveries tick. The till's own rules (its reply, Dec 15): every
 * mark is for a delivery the shop accepted or that is out; accepting a waiting order stays in the Office and the till.
 */
async function toMark(db: Tx, deliveryId: unknown, actor: Actor): Promise<DeliveryView> {
  if (!can(actor, MANAGES)) throw new Error("FORBIDDEN: marking a delivery needs the Deliveries tick");
  if (typeof deliveryId !== "string" || !/^[0-9a-f-]{36}$/i.test(deliveryId)) throw new Error("deliveryId required");
  await db.query("select 1 from ops.deliveries where delivery_id = $1 for update", [deliveryId]);
  const d = await deliveryById(db, deliveryId);
  if (d === null) throw new Error("No such delivery.");
  if (d.outcome !== null) throw new Error(`Order ${d.orderCode} is already recorded as ${d.outcome.kind === "delivered" ? "delivered" : "could not deliver"}.`);
  if (d.websiteState !== "accepted" && d.websiteState !== "out") throw new Error(`Order ${d.orderCode} ${STATE_WORDS[d.websiteState] ?? "cannot be marked"}. Check with the shop.`);
  return d;
}

/** Where a mark is sent: the till's store, and the actor's own till login there (the till records the step as them). */
async function tillPerson(db: Db, deliveryId: string, actor: Actor): Promise<{ tillStoreId: string; tillStaffId: string }> {
  const row = await db.one<{ till_store_id: string }>("select till_store_id::text as till_store_id from ops.deliveries where delivery_id = $1", [deliveryId]);
  const link = await db.maybeOne<{ till_staff_id: string }>(
    "select till_staff_id::text as till_staff_id from ops.till_staff_links where staff_id = $1 and till_store_id = $2::uuid and ended_at is null",
    [actor.staffId, row.till_store_id],
  );
  if (link === null) throw new Error("You are not matched to a till login, so the till cannot record this as you. Ask an admin: Setup, Staff, Till logins.");
  return { tillStoreId: row.till_store_id, tillStaffId: link.till_staff_id };
}

/** The till's refusal, in the till's words where it gave them. */
export function tillRefusal(e: TillError): string {
  if (e.kind === "not_found") return /no such endpoint/i.test(e.message) ? "The till does not take this step from Operations yet: mark it in the Office." : e.message;
  if (e.kind === "rejected" || e.kind === "bad_input") return e.message;
  return explain(e).message;
}

export function tillClient(deps: TillDeps) {
  if (!deps.config.boolean("till_enabled") || !setUp(deps)) throw new Error("The till link is off or not set up: mark it in the Office.");
  return tillClientFor(deps.env, deps.config, { fetch: deps.fetch, sleep: deps.sleep, now: () => new Date(deps.now.getTime() + deps.elapsedMs()), timeoutMs: CLIENT_TIMEOUT_MS, maxWaitMs: CLIENT_MAX_WAIT_MS });
}

/** Send a mark to the till and write in what it answers. A mark the till already had is answered, not done twice. */
async function sendMark(db: Tx, d: DeliveryView, actor: Actor, deps: TillDeps, mark: DeliveryMarkRequest["mark"], extra: { paid_method?: "cash" | "card"; reason?: DeliveryFailedReason }) {
  const { tillStoreId, tillStaffId } = await tillPerson(db, d.id, actor);
  const r = await tillClient(deps).markDelivery(d.orderCode, { store_id: tillStoreId, by: { staff_id: tillStaffId }, mark, ...extra });
  if (!r.ok) throw new Error(tillRefusal(r.error));
  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  if (r.data.delivery !== null) await writeDelivery(db, tillStoreId, r.data.delivery, now);
  // An unpaid door order that could not be delivered became a pickup: it is no delivery any more.
  else await db.query("update ops.deliveries set website_state = 'gone', last_seen_at = $2 where delivery_id = $1", [d.id, now]);
  return { now, delivery: r.data.delivery };
}

/** Out for delivery: from accepted (the till's rule; an order to be paid by e-Transfer must be paid first, the till says so). */
export async function markOut(db: Tx, input: { deliveryId: unknown }, actor: Actor, deps: TillDeps): Promise<DeliveryView> {
  const d = await toMark(db, input.deliveryId, actor);
  if (d.out !== null || d.websiteState === "out") throw new Error(`Order ${d.orderCode} is already out for delivery.`);
  const { now } = await sendMark(db, d, actor, deps, "out", {});
  await db.query("update ops.deliveries set out_by = $2, out_at = $3 where delivery_id = $1 and out_at is null", [d.id, actor.staffId, now]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.out", targetType: "deliveries", targetId: d.id, after: { order: d.orderCode, sentToTill: true } }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

/**
 * Delivered: from accepted or out (the till's rule). It means "delivered, ID checked": the driver saw government photo
 * ID showing 19 or older and the name matched (the till's meaning; the owner kept it implied, no extra tick, Dec 15
 * and Dec 29). For an order paid at the door, cash or card, and the till records the order's total: no amount is sent.
 * Nothing is collected for one already paid.
 */
export async function markDelivered(db: Tx, input: { deliveryId: unknown; paidMethod?: unknown }, actor: Actor, deps: TillDeps): Promise<DeliveryView> {
  const d = await toMark(db, input.deliveryId, actor);
  const door = d.collect.method !== "none";
  const how = input.paidMethod;
  if (door && how !== "cash" && how !== "card") throw new Error("Say how it was paid at the door: cash or card.");
  if (!door && how !== undefined && how !== null && how !== "none") throw new Error(`Order ${d.orderCode} is paid already: nothing is collected at the door.`);
  const { now, delivery } = await sendMark(db, d, actor, deps, "delivered", door ? { paid_method: how as "cash" | "card" } : {});
  // The till records the order's total as it stands now: an order changed since our last read is kept at that, not at what we held.
  const amount = door ? (num(delivery?.bill?.total) ?? d.collect.amount) : 0;
  const method = door ? (how as string) : "none";
  await db.query(
    "update ops.deliveries set outcome = 'delivered', outcome_by = $2, outcome_at = $3, collected_amount = $4, collected_method = $5, id_checked_by = $2, id_checked_at = $3 where delivery_id = $1",
    [d.id, actor.staffId, now, amount, method],
  );
  await audit.write(db, { actorId: actor.staffId, action: "delivery.delivered", targetType: "deliveries", targetId: d.id, after: { order: d.orderCode, collected: { amount, method }, sentToTill: true } }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

/** Could not deliver: from accepted or out, with one of the till's four reasons; "other" needs a few words, kept here only. */
export async function markFailed(db: Tx, input: { deliveryId: unknown; reason: unknown; note?: unknown }, actor: Actor, deps: TillDeps): Promise<DeliveryView> {
  const d = await toMark(db, input.deliveryId, actor);
  const reason = input.reason;
  if (typeof reason !== "string" || !(FAILED_REASONS as readonly string[]).includes(reason)) throw new Error("Choose why it could not be delivered: nobody home, no ID, the name did not match, or other.");
  const note = typeof input.note === "string" && input.note.trim() !== "" ? input.note.trim() : null;
  if (note !== null && note.length > 300) throw new Error("Keep the note to 300 characters.");
  if (reason === "other" && (note === null || note.length < 3)) throw new Error("Say in a few words why it could not be delivered.");
  const { now } = await sendMark(db, d, actor, deps, "not_delivered", { reason: reason as DeliveryFailedReason });
  await db.query("update ops.deliveries set outcome = 'failed', outcome_by = $2, outcome_at = $3, failed_reason = $4, failed_note = $5 where delivery_id = $1", [d.id, actor.staffId, now, reason, note]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.failed", targetType: "deliveries", targetId: d.id, after: { order: d.orderCode, reason, sentToTill: true } }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

// ── A change at the door (contract 1.4.0) ───────────────────

export interface ChangeView {
  order: string;
  preview: boolean;
  /** False: the till's order was already as asked. */
  changed: boolean;
  /** The bag, the bill and what to collect, as the till gives them: as they would be (a preview), or as they now are. */
  contents: DeliveryView["contents"];
  bill: DeliveryBill | null;
  collect: { amount: number; method: string };
  /** The delivery as now kept; null for a preview, which changes nothing. */
  delivery: DeliveryView | null;
}

/** The lines a change names: each once, its number and the quantity to keep; null when not in that shape. */
function changeLines(v: unknown): Array<{ line: number; qty: number }> | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > 50) return null;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 999;
  const out: Array<{ line: number; qty: number }> = [];
  for (const l of v as Array<{ line?: unknown; qty?: unknown } | null>) {
    if (typeof l !== "object" || l === null || !whole(l.line) || !whole(l.qty) || out.some((o) => o.line === l.line)) return null;
    out.push({ line: l.line, qty: l.qty });
  }
  return out;
}

/**
 * The customer does not want part of the order (the owner, Dec 30): a quantity lowered or a line removed, never added
 * or swapped; only an order paid at the door, only while it is out; the delivery fee stays. The till prices it: a
 * discount can fall away, so a preview gives the new bill first and changes nothing. No email goes out for the change
 * (the till's Delivered email is the receipt). Nothing here works a price out.
 */
export async function changeAtTheDoor(db: Tx, input: { deliveryId: unknown; lines: unknown; preview?: unknown }, actor: Actor, deps: TillDeps): Promise<ChangeView> {
  const d = await toMark(db, input.deliveryId, actor);
  const lines = changeLines(input.lines);
  if (lines === null) throw new Error("Say which lines change, each once, with the quantity to keep.");
  if (d.collect.method === "none" || d.paid === true) throw new Error(`Order ${d.orderCode} is paid already, so it cannot be changed at the door. Deliver it whole, or mark it could not deliver.`);
  if (d.websiteState !== "out") throw new Error(`Order ${d.orderCode} is changed at the door only while it is out for delivery.`);
  const preview = input.preview === true;
  const { tillStoreId, tillStaffId } = await tillPerson(db, d.id, actor);
  const r = await tillClient(deps).changeDelivery(d.orderCode, { store_id: tillStoreId, by: { staff_id: tillStaffId }, ...(preview ? { preview } : {}), lines });
  if (!r.ok) {
    // No answer is not "no": the till may have made the change. Asking again is safe (an order already as asked is only answered).
    if (!preview && ["timeout", "network", "server", "bad_answer"].includes(r.error.kind) && r.error.status !== 503) {
      throw new Error("The till did not answer, so the change may or may not have been made. Tap Make the change again: it is never made twice.");
    }
    if (r.error.status === 503) throw new Error("The till could not work out the price just now. Nothing was changed: try again.");
    throw new Error(tillRefusal(r.error));
  }
  const t = r.data.delivery;
  const collect = t.to_collect ? { amount: t.to_collect.amount, method: t.to_collect.method } : { amount: 0, method: "none" };
  const shown = { order: d.orderCode, preview, changed: r.data.changed, contents: linesView(keptLines(t.contents)), bill: keptBill(t.bill), collect };
  if (preview) return { ...shown, delivery: null };
  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  await writeDelivery(db, tillStoreId, t, now);
  const after = (await deliveryById(db, d.id)) as DeliveryView;
  // What moved is read from what we held, not from `changed`: a change whose answer was lost is kept and audited on the next tap.
  const moved = (d.contents ?? []).map((l) => ({ line: l.line, from: l.qty, to: after.contents?.find((x) => x.line === l.line)?.qty ?? 0 })).filter((l) => l.from !== l.to);
  if (moved.length > 0) {
    await audit.write(
      db,
      { actorId: actor.staffId, action: "delivery.changed", targetType: "deliveries", targetId: d.id, before: { total: d.bill?.total ?? null }, after: { order: d.orderCode, total: after.bill?.total ?? null, lines: moved } },
      { now },
    );
  }
  return { ...shown, delivery: after };
}

export { deliveryById, toMark };

// ── The 7-day wipe ──────────────────────────────────────────

/**
 * Blank the customer's name, phone, address, note, contents and bill of every delivery that ended more than KEEP_DETAILS_DAYS ago:
 * our outcome recorded that long ago, or its delivery day that long past whatever its state (an order nobody closed
 * here, last read as waiting, is not kept for ever: refresh no longer reads its day). One audit row with how many.
 */
export async function wipeOld(db: Tx, now: Date, actorId = "SYSTEM"): Promise<number> {
  const cutoff = new Date(now.getTime() - KEEP_DETAILS_DAYS * 86_400_000);
  const cutoffDay = torontoDay(cutoff);
  const wiped = await db.query<{ delivery_id: string }>(
    `update ops.delivery_customers c set name = null, phone = null, address_line = null, unit = null, city = null, note = null, contents = null, bill = null, wiped_at = $1
       from ops.deliveries d
      where d.delivery_id = c.delivery_id and c.wiped_at is null
        and ((d.outcome_at is not null and d.outcome_at < $2) or d.business_day < $3::date)
      returning c.delivery_id::text`,
    [now, cutoff, cutoffDay],
  );
  // A plan keeps no address; its one line from the assistant (blanked already) goes after the same 7 days.
  await db.query("update ops.delivery_plans set why = null where why is not null and made_at < $1", [cutoff]);
  if (wiped.length > 0) await audit.write(db, { actorId, action: "delivery.details_wiped", targetType: "delivery_customers", targetId: String(wiped.length), after: { count: wiped.length, keptDays: KEEP_DETAILS_DAYS } }, { now });
  return wiped.length;
}

export { torontoDay };
