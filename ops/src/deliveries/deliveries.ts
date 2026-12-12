// Deliveries and the driver's run (card P5-07; docs/components/deliveries.md;
// docs/adr/0052-deliveries-are-copied-planned-by-an-assistant-and-approved.md).
//
// The owner's flow (Dec 12):
//   1. the website's delivery orders, with the customer's details and the items, are copied in (refresh);
//   2. an assistant reads them through the MCP door (deliveries_to_plan) when asked in its own app;
//   3. it proposes a run: a driver and the stops in order (delivery_plan_propose);
//   4. a manager, an admin or the run's own driver approves it (or rejects it);
// then the driver records an ETA (the customer is messaged when a template is set), the ID check and
// "delivered" or "could not deliver" on each stop.
//
// The customer's details are wiped 7 days after the delivery is done (wipeOld, from the nightly job); the order,
// postal code and outcome stay. Nothing is written to the website yet (its "mark delivered" call is a later
// request): the website's state is shown beside ours.
import { can } from "../auth/abilities";
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import type { Config } from "../lib/config";
import { maybeSecret } from "../lib/config";
import { BUDGET_MS, CLIENT_MAX_WAIT_MS, CLIENT_TIMEOUT_MS, MESSAGES, explain, type TillDeps } from "../modules/till-link";
import * as notifier from "../modules/notifier";
import { tillBaseUrl } from "../till/address";
import { addDays, torontoDay } from "../till/days";
import { tillClientFor } from "../till/index";
import type { Delivery } from "../till/types";

/** How long a done delivery keeps its customer's details (the owner, Dec 12). */
export const KEEP_DETAILS_DAYS = 7;
/** A run holds at most this many stops. */
export const MAX_STOPS = 25;
const DEADLINE_SLACK_MS = 20;
/** Card B2: planning deliveries and acting on any run (admin and manager on day one). */
const MANAGES = "deliveries";
/** A run's id: "dr" and 20 hex digits. */
const newRunId = (): string => "dr" + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, "0")).join("");

export interface Actor {
  staffId: string;
  role: string;
  /** The actor's ticks (card B2); absent: their role's day-one ticks. */
  abilities?: readonly string[];
}

// ── Refresh: the website's deliveries copied in ───────────────

export interface RefreshResult {
  state: "ok" | "off" | "not_configured" | "no_store" | "unreachable" | "refused" | "bad_answer";
  message: string;
  /** How many deliveries the website gave for the days read. */
  read: number;
  from: string | null;
  to: string | null;
}

function setUp(deps: TillDeps): boolean {
  return tillBaseUrl(deps.config.value("till_api_url")) !== null && maybeSecret(deps.env, "till_api_key") !== null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown, max = 500): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null);

/** A delivery as the website sent it, checked; null when it is not usable (it is left out, and counted). */
function usable(d: unknown): Delivery | null {
  if (typeof d !== "object" || d === null) return null;
  const x = d as Delivery;
  const okState = ["waiting", "out", "delivered", "failed", "cancelled"].includes(x.state);
  const okId = typeof x.delivery_id === "string" && /^[0-9a-f-]{36}$/i.test(x.delivery_id);
  const day = typeof x.business_day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.business_day) && !Number.isNaN(Date.parse(x.business_day + "T12:00:00Z")) && new Date(x.business_day + "T12:00:00Z").toISOString().slice(0, 10) === x.business_day;
  const moment = (v: unknown): boolean => typeof v === "string" && !Number.isNaN(Date.parse(v));
  const windowOk = x.window === null || x.window === undefined || (typeof x.window === "object" && moment(x.window.from) && moment(x.window.to));
  if (!okId || !okState || !text(x.order_number) || !day || !moment(x.placed_at) || !windowOk || !Array.isArray(x.items)) return null;
  if (num(x.order_total) === null || typeof x.to_collect !== "object" || num(x.to_collect?.amount) === null || typeof x.customer !== "object" || x.customer === null) return null;
  return x;
}

/** Read the website's deliveries for yesterday to a week ahead and write them in. The customer's details of a wiped delivery are never written back. */
export async function refresh(db: Tx, deps: TillDeps): Promise<RefreshResult> {
  const out = (state: RefreshResult["state"], message: string, read = 0, from: string | null = null, to: string | null = null): RefreshResult => ({ state, message, read, from, to });
  if (!deps.config.boolean("till_enabled")) return out("off", MESSAGES.off);
  if (!setUp(deps)) return out("not_configured", MESSAGES.not_configured);
  const store = await db.maybeOne<{ till_store_id: string }>("select till_store_id::text as till_store_id from ops.till_stores where ended_at is null order by matched_at, match_id limit 1");
  if (store === null) return out("no_store", "The website's store is not matched to this store yet (Staff, Till logins).");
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
      if (deps.elapsedMs() >= BUDGET_MS - DEADLINE_SLACK_MS) return out("unreachable", "The website did not answer in time (8 seconds). What was read before is shown.");
      first = await work;
    }
    if (!first.ok) {
      const why = explain(first.error);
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
    const loc = d.location && num(d.location.lat) !== null && num(d.location.lng) !== null ? d.location : null;
    // Blank is not zero (hard rule 1): a quantity the website did not give is null, and the screen says so.
    const items = JSON.stringify(d.items.map((i) => ({ name: String(i?.name ?? "").slice(0, 200), quantity: Number.isInteger(i?.quantity) && (i?.quantity as number) > 0 ? i?.quantity : null, barcode: i?.barcode ?? null })));
    const collectMethod = ["none", "cash", "card"].includes(d.to_collect.method) ? d.to_collect.method : "none";
    await db.query(
      `insert into ops.deliveries (delivery_id, till_store_id, order_number, business_day, placed_at, window_from, window_to, website_state, items, order_total,
                                   collect_amount, collect_method, id_required, postal_code, lat, lng, first_seen_at, last_seen_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $17)
       on conflict (delivery_id) do update set
         website_state = excluded.website_state, items = excluded.items, order_total = excluded.order_total, collect_amount = excluded.collect_amount,
         collect_method = excluded.collect_method, id_required = excluded.id_required, postal_code = excluded.postal_code, lat = excluded.lat, lng = excluded.lng,
         window_from = excluded.window_from, window_to = excluded.window_to, business_day = excluded.business_day, last_seen_at = excluded.last_seen_at`,
      [
        d.delivery_id, store.till_store_id, text(d.order_number, 60), d.business_day, d.placed_at, d.window?.from ?? null, d.window?.to ?? null, d.state, items, d.order_total,
        Math.max(0, d.to_collect.amount), collectMethod, d.id_required !== false, text(d.customer.postal_code, 12) ?? "", loc ? loc.lat : null, loc ? loc.lng : null, now,
      ],
    );
    const c = d.customer;
    await db.query(
      `insert into ops.delivery_customers (delivery_id, name, phone, address_line, unit, city, note) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (delivery_id) do update set name = excluded.name, phone = excluded.phone, address_line = excluded.address_line, unit = excluded.unit, city = excluded.city, note = excluded.note
       where ops.delivery_customers.wiped_at is null`,
      [d.delivery_id, text(c.name, 120), text(c.phone, 40), text(c.address_line, 200), text(c.unit, 40), text(c.city, 80), text(c.note, 300)],
    );
  }
  return out(
    "ok",
    `The website gave ${read + skipped} deliver${read + skipped === 1 ? "y" : "ies"} for ${from} to ${to}.` + (skipped ? ` ${skipped} could not be read (a date or a field missing) and ${skipped === 1 ? "was" : "were"} left out.` : ""),
    read,
    from,
    to,
  );
}

// ── Reading ─────────────────────────────────────────────────

export interface DeliveryView {
  id: string;
  orderNumber: string;
  day: string;
  placedAt: string;
  window: { from: string; to: string } | null;
  websiteState: string;
  items: Array<{ name: string; quantity: number | null; barcode: string | null }>;
  orderTotal: number;
  collect: { amount: number; method: string };
  idRequired: boolean;
  postalCode: string;
  location: { lat: number; lng: number } | null;
  /** Null once wiped. */
  customer: { name: string | null; phone: string | null; address: string | null; unit: string | null; city: string | null; note: string | null } | null;
  eta: { at: string; by: string; message: string | null } | null;
  idChecked: { at: string; by: string } | null;
  outcome: { kind: "delivered" | "failed"; at: string; by: string; reason: string | null } | null;
  /** The approved run it is in, if any. */
  runId: string | null;
}

interface Row {
  delivery_id: string; order_number: string; day: string; placed_at: Date; window_from: Date | null; window_to: Date | null; website_state: string; items: unknown;
  order_total: string; collect_amount: string; collect_method: string; id_required: boolean; postal_code: string; lat: string | null; lng: string | null;
  eta_at: Date | null; eta_set_by: string | null; eta_message: string | null; id_checked_at: Date | null; id_checked_by: string | null;
  outcome: string | null; outcome_at: Date | null; outcome_by: string | null; failed_reason: string | null;
  name: string | null; phone: string | null; address_line: string | null; unit: string | null; city: string | null; note: string | null; wiped_at: Date | null; run_id: string | null;
}

const SELECT = `select d.delivery_id::text, d.order_number, d.business_day::text as day, d.placed_at, d.window_from, d.window_to, d.website_state, d.items, d.order_total::text, d.collect_amount::text,
         d.collect_method, d.id_required, d.postal_code, d.lat::text, d.lng::text, d.eta_at, d.eta_set_by, d.eta_message, d.id_checked_at, d.id_checked_by, d.outcome, d.outcome_at, d.outcome_by, d.failed_reason,
         c.name, c.phone, c.address_line, c.unit, c.city, c.note, c.wiped_at,
         (select r.run_id from ops.delivery_run_stops s join ops.delivery_runs r on r.run_id = s.run_id where s.delivery_id = d.delivery_id and r.status = 'approved' order by r.decided_at desc limit 1) as run_id
    from ops.deliveries d left join ops.delivery_customers c on c.delivery_id = d.delivery_id`;

function view(r: Row): DeliveryView {
  const items = (typeof r.items === "string" ? JSON.parse(r.items) : r.items) as DeliveryView["items"];
  return {
    id: r.delivery_id,
    orderNumber: r.order_number,
    day: r.day,
    placedAt: r.placed_at.toISOString(),
    window: r.window_from && r.window_to ? { from: r.window_from.toISOString(), to: r.window_to.toISOString() } : null,
    websiteState: r.website_state,
    items,
    orderTotal: Number(r.order_total),
    collect: { amount: Number(r.collect_amount), method: r.collect_method },
    idRequired: r.id_required,
    postalCode: r.postal_code,
    location: r.lat !== null && r.lng !== null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
    customer: r.wiped_at !== null ? null : { name: r.name, phone: r.phone, address: r.address_line, unit: r.unit, city: r.city, note: r.note },
    eta: r.eta_at && r.eta_set_by ? { at: r.eta_at.toISOString(), by: r.eta_set_by, message: r.eta_message } : null,
    idChecked: r.id_checked_at && r.id_checked_by ? { at: r.id_checked_at.toISOString(), by: r.id_checked_by } : null,
    outcome: r.outcome && r.outcome_at && r.outcome_by ? { kind: r.outcome as "delivered" | "failed", at: r.outcome_at.toISOString(), by: r.outcome_by, reason: r.failed_reason } : null,
    runId: r.run_id,
  };
}

export async function deliveriesOn(db: Db, day: string): Promise<DeliveryView[]> {
  return (await db.query<Row>(`${SELECT} where d.business_day = $1 order by d.window_from nulls last, d.placed_at, d.delivery_id`, [day])).map(view);
}

async function deliveryById(db: Db, id: string): Promise<DeliveryView | null> {
  const r = await db.maybeOne<Row>(`${SELECT} where d.delivery_id = $1`, [id]);
  return r === null ? null : view(r);
}

/** Still to be delivered: the website says waiting or out, and the driver has not recorded an outcome. */
export const isOpen = (d: DeliveryView): boolean => (d.websiteState === "waiting" || d.websiteState === "out") && d.outcome === null;

export interface RunView {
  id: string;
  day: string;
  status: string;
  driver: { staffId: string; name: string };
  proposedBy: { staffId: string; byAssistant: boolean };
  proposedAt: string;
  note: string | null;
  decided: { by: string; at: string; reason: string | null } | null;
  stops: Array<{ position: number; plannedEta: string | null; delivery: DeliveryView }>;
}

export async function runsOn(db: Db, day: string, only?: { driverStaffId?: string; statuses?: string[] }): Promise<RunView[]> {
  const runs = await db.query<{ run_id: string; day: string; status: string; driver_staff_id: string; driver_name: string | null; proposed_by: string; proposed_by_key: string | null; proposed_at: Date; note: string | null; decided_by: string | null; decided_at: Date | null; decided_reason: string | null }>(
    `select r.run_id, r.business_day::text as day, r.status, r.driver_staff_id, s.name as driver_name, r.proposed_by, r.proposed_by_key, r.proposed_at, r.note, r.decided_by, r.decided_at, r.decided_reason
       from ops.delivery_runs r left join ops.staff s on s.staff_id = r.driver_staff_id
      where r.business_day = $1 and ($2::text is null or r.driver_staff_id = $2) and ($3::text[] is null or r.status = any($3))
      order by r.proposed_at desc, r.run_id`,
    [day, only?.driverStaffId ?? null, only?.statuses ?? null],
  );
  const out: RunView[] = [];
  for (const r of runs) {
    const stops = await db.query<Row & { position: number; planned_eta: Date | null }>(`${SELECT.replace("from ops.deliveries d", "from ops.delivery_run_stops st join ops.deliveries d on d.delivery_id = st.delivery_id").replace("select d.delivery_id", "select st.position, st.planned_eta, d.delivery_id")} where st.run_id = $1 order by st.position`, [r.run_id]);
    out.push({
      id: r.run_id,
      day: r.day,
      status: r.status,
      driver: { staffId: r.driver_staff_id, name: r.driver_name ?? r.driver_staff_id },
      proposedBy: { staffId: r.proposed_by, byAssistant: r.proposed_by_key !== null },
      proposedAt: r.proposed_at.toISOString(),
      note: r.note,
      decided: r.decided_by && r.decided_at ? { by: r.decided_by, at: r.decided_at.toISOString(), reason: r.decided_reason } : null,
      stops: stops.map((s) => ({ position: s.position, plannedEta: s.planned_eta ? s.planned_eta.toISOString() : null, delivery: view(s) })),
    });
  }
  return out;
}

// ── A proposed run ───────────────────────────────────────────

export interface ProposeInput {
  day: unknown;
  driverStaffId: unknown;
  stops: unknown;
  note?: unknown;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Keep a proposed run: a driver and the stops in order. A newer proposal for the same day and driver replaces an older one still waiting. */
export async function propose(db: Tx, input: ProposeInput, by: { staffId: string; keyId: string | null }, now: Date): Promise<{ runId: string; replaced: string[] }> {
  if (typeof input.day !== "string" || !DAY.test(input.day)) throw new Error("day must be written YYYY-MM-DD.");
  const day = input.day;
  if (typeof input.driverStaffId !== "string" || input.driverStaffId === "") throw new Error("driver_staff_id is required.");
  const driver = await db.maybeOne<{ staff_id: string; active: boolean }>("select staff_id, active from ops.staff where staff_id = $1", [input.driverStaffId]);
  if (driver === null || driver.active !== true) throw new Error("No active person with that staff id: ask for the drivers in deliveries_to_plan.");
  if (!Array.isArray(input.stops) || input.stops.length === 0) throw new Error("A run needs at least one stop.");
  if (input.stops.length > MAX_STOPS) throw new Error(`A run holds at most ${MAX_STOPS} stops.`);
  const note = input.note === undefined || input.note === null || input.note === "" ? null : String(input.note).trim().slice(0, 500);
  const seen = new Set<string>();
  const stops: Array<{ id: string; eta: Date | null }> = [];
  for (const s of input.stops as unknown[]) {
    const o = (typeof s === "object" && s !== null ? s : {}) as Record<string, unknown>;
    const id = typeof o["delivery_id"] === "string" ? (o["delivery_id"] as string) : typeof s === "string" ? s : "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Each stop is a delivery_id from deliveries_to_plan.");
    if (seen.has(id)) throw new Error(`Delivery ${id} is in the run twice.`);
    seen.add(id);
    const d = await deliveryById(db, id);
    if (d === null) throw new Error(`No delivery ${id}: ask deliveries_to_plan again.`);
    if (d.day !== day) throw new Error(`Delivery ${d.orderNumber} is for ${d.day}, not ${day}.`);
    if (!isOpen(d)) throw new Error(`Delivery ${d.orderNumber} is not waiting to go out (the website says ${d.websiteState}${d.outcome ? `; recorded ${d.outcome.kind}` : ""}).`);
    if (d.runId !== null) throw new Error(`Delivery ${d.orderNumber} is already in an approved run.`);
    let eta: Date | null = null;
    if (o["eta"] !== undefined && o["eta"] !== null && o["eta"] !== "") {
      eta = new Date(String(o["eta"]));
      if (Number.isNaN(eta.getTime())) throw new Error(`The ETA for ${d.orderNumber} is not a time (write it as an ISO time, e.g. 2026-12-12T19:40:00-05:00).`);
    }
    stops.push({ id, eta });
  }
  const replaced = (
    await db.query<{ run_id: string }>(
      "update ops.delivery_runs set status = 'replaced', decided_by = $3, decided_at = $4, decided_reason = 'A newer proposal replaced it.' where business_day = $1 and driver_staff_id = $2 and status = 'proposed' returning run_id",
      [day, input.driverStaffId, by.staffId, now],
    )
  ).map((r) => r.run_id);
  const runId = newRunId();
  await db.query(
    "insert into ops.delivery_runs (run_id, business_day, driver_staff_id, status, proposed_by, proposed_by_key, proposed_at, note) values ($1, $2, $3, 'proposed', $4, $5, $6, $7)",
    [runId, day, input.driverStaffId, by.staffId, by.keyId, now, note],
  );
  for (const [i, s] of stops.entries()) {
    await db.query("insert into ops.delivery_run_stops (run_id, position, delivery_id, planned_eta) values ($1, $2, $3, $4)", [runId, i + 1, s.id, s.eta]);
  }
  await audit.write(db, { actorId: by.staffId, action: "delivery.run_proposed", targetType: "delivery_runs", targetId: runId, after: { day, driver: input.driverStaffId, stops: stops.map((s) => s.id), byAssistant: by.keyId !== null, replaced } }, { now });
  return { runId, replaced };
}

// ── Approve or reject ───────────────────────────────────────

export async function decide(db: Tx, input: { runId: unknown; approve: unknown; reason?: unknown }, actor: Actor, now: Date): Promise<RunView> {
  if (typeof input.runId !== "string") throw new Error("runId required");
  const run = await db.maybeOne<{ run_id: string; business_day: string; driver_staff_id: string; status: string }>(
    "select run_id, business_day::text, driver_staff_id, status from ops.delivery_runs where run_id = $1 for update",
    [input.runId],
  );
  if (run === null) throw new Error("No such run.");
  if (actor.staffId !== run.driver_staff_id && !can(actor, MANAGES)) throw new Error("FORBIDDEN: only the run's driver, a manager or an admin can decide on it");
  if (run.status !== "proposed") throw new Error(`This run is already ${run.status}.`);
  const approve = input.approve === true;
  const reason = input.reason === undefined || input.reason === null ? "" : String(input.reason).trim();
  if (!approve && (reason.length < 3 || reason.length > 300)) throw new Error("Say why it is rejected: 3 to 300 characters.");
  if (approve) {
    // Lock the stops' deliveries first, so two runs holding one delivery can't both be approved at once.
    await db.query("select 1 from ops.deliveries where delivery_id in (select delivery_id from ops.delivery_run_stops where run_id = $1) order by delivery_id for update", [run.run_id]);
    // Every stop must still be waiting and in no other approved run.
    const runs = await runsOn(db, run.business_day, {});
    const mine = runs.find((r) => r.id === run.run_id);
    for (const s of mine?.stops ?? []) {
      if (!isOpen(s.delivery)) throw new Error(`Delivery ${s.delivery.orderNumber} is no longer waiting (the website says ${s.delivery.websiteState}). Ask for a new plan.`);
      if (s.delivery.runId !== null) throw new Error(`Delivery ${s.delivery.orderNumber} is already in an approved run.`);
    }
  }
  await db.query("update ops.delivery_runs set status = $2, decided_by = $3, decided_at = $4, decided_reason = $5 where run_id = $1", [run.run_id, approve ? "approved" : "rejected", actor.staffId, now, reason || null]);
  await audit.write(db, { actorId: actor.staffId, action: approve ? "delivery.run_approved" : "delivery.run_rejected", targetType: "delivery_runs", targetId: run.run_id, after: { day: run.business_day, driver: run.driver_staff_id }, ...(reason ? { details: reason } : {}) }, { now });
  return (await runsOn(db, run.business_day)).find((r) => r.id === run.run_id) as RunView;
}

// ── The driver's actions ────────────────────────────────────

/** The delivery, for a driver of an approved run that holds it, or a manager or admin. */
async function forDriver(db: Tx, deliveryId: unknown, actor: Actor, action: "eta" | "id" | "delivered" | "failed"): Promise<DeliveryView> {
  if (typeof deliveryId !== "string" || !/^[0-9a-f-]{36}$/i.test(deliveryId)) throw new Error("deliveryId required");
  await db.query("select 1 from ops.deliveries where delivery_id = $1 for update", [deliveryId]);
  const d = await deliveryById(db, deliveryId);
  if (d === null) throw new Error("No such delivery.");
  if (!can(actor, MANAGES)) {
    const driver = d.runId === null ? null : await db.maybeOne<{ driver_staff_id: string }>("select driver_staff_id from ops.delivery_runs where run_id = $1", [d.runId]);
    if (driver === null || driver.driver_staff_id !== actor.staffId) throw new Error("FORBIDDEN: only the driver of the approved run, a manager or an admin");
  }
  // The website's own state, as last read: a cancelled order is not delivered or messaged; an ETA is not sent for one it already delivered.
  if (d.websiteState === "cancelled" && action !== "failed") throw new Error(`The website says order ${d.orderNumber} was cancelled. Check with the shop before going.`);
  if (d.websiteState === "delivered" && action === "eta") throw new Error(`The website says order ${d.orderNumber} is already delivered.`);
  return d;
}

export interface EtaDeps {
  config: Config;
  env: Readonly<Record<string, unknown>>;
  fetch: typeof fetch;
}

/** "7:40 p.m.", Toronto. */
const clock = (d: Date): string => d.toLocaleTimeString("en-CA", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit" });

export async function setEta(db: Tx, input: { deliveryId: unknown; eta: unknown }, actor: Actor, now: Date, deps: EtaDeps): Promise<DeliveryView> {
  const d = await forDriver(db, input.deliveryId, actor, "eta");
  if (d.outcome !== null) throw new Error("This delivery is already recorded as " + d.outcome.kind + ".");
  const eta = new Date(String(input.eta ?? ""));
  if (Number.isNaN(eta.getTime())) throw new Error("The ETA must be a time.");
  if (eta.getTime() < now.getTime() - 5 * 60_000 || eta.getTime() > now.getTime() + 12 * 3_600_000) throw new Error("The ETA must be from now to 12 hours ahead.");
  // The ETA is written first, so nothing can refuse it after the customer has been messaged.
  await db.query("update ops.deliveries set eta_at = $2, eta_set_by = $3, eta_set_at = $4, eta_message = $5 where delivery_id = $1", [d.id, eta, actor.staffId, now, "Message not sent yet."]);
  // The customer's message, when a template is set: never a reason to refuse the ETA; what became of it is kept and said.
  let message: string;
  const template = deps.config.value("whatsapp_template_delivery_eta", "");
  const phone = d.customer ? notifier.customerPhone(d.customer.phone) : null;
  if (!template) message = "Customer not messaged: no ETA message template is set (Settings, Deliveries).";
  else if (phone === null) message = "Customer not messaged: no usable phone number on the order.";
  else {
    const first = (d.customer?.name ?? "").replace(/\(fictional\)/i, "").trim().split(/\s+/)[0] || "there";
    const r = await notifier.sendTemplateTo({ config: deps.config, env: deps.env, fetch: deps.fetch, db, now }, phone, template, [first, d.orderNumber, clock(eta)]);
    if (r.sent) message = `Customer messaged: arriving about ${clock(eta)}${clock(eta).endsWith(".") ? "" : "."}`;
    else {
      const why = "reason" in r ? r.reason : (r.results.find((x) => !x.sent)?.reason ?? "not sent");
      message = `Customer NOT messaged (${why}). Call them if they need to know.`;
    }
  }
  await db.query("update ops.deliveries set eta_message = $2 where delivery_id = $1", [d.id, message]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.eta", targetType: "deliveries", targetId: d.id, after: { eta: eta.toISOString(), message } }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

export async function checkId(db: Tx, input: { deliveryId: unknown }, actor: Actor, now: Date): Promise<DeliveryView> {
  const d = await forDriver(db, input.deliveryId, actor, "id");
  if (d.outcome !== null) throw new Error("This delivery is already recorded as " + d.outcome.kind + ".");
  await db.query("update ops.deliveries set id_checked_by = $2, id_checked_at = $3 where delivery_id = $1", [d.id, actor.staffId, now]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.id_checked", targetType: "deliveries", targetId: d.id }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

export async function markDelivered(db: Tx, input: { deliveryId: unknown }, actor: Actor, now: Date): Promise<DeliveryView> {
  const d = await forDriver(db, input.deliveryId, actor, "delivered");
  if (d.outcome !== null) throw new Error("This delivery is already recorded as " + d.outcome.kind + ".");
  if (d.idRequired && d.idChecked === null) throw new Error("Check the customer's ID and tick it first: this order needs proof of age.");
  await db.query("update ops.deliveries set outcome = 'delivered', outcome_by = $2, outcome_at = $3 where delivery_id = $1", [d.id, actor.staffId, now]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.delivered", targetType: "deliveries", targetId: d.id, after: { collect: d.collect } }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

export async function markFailed(db: Tx, input: { deliveryId: unknown; reason: unknown }, actor: Actor, now: Date): Promise<DeliveryView> {
  const d = await forDriver(db, input.deliveryId, actor, "failed");
  if (d.outcome !== null) throw new Error("This delivery is already recorded as " + d.outcome.kind + ".");
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 3 || reason.length > 300) throw new Error("Say why it could not be delivered: 3 to 300 characters.");
  await db.query("update ops.deliveries set outcome = 'failed', outcome_by = $2, outcome_at = $3, failed_reason = $4 where delivery_id = $1", [d.id, actor.staffId, now, reason]);
  await audit.write(db, { actorId: actor.staffId, action: "delivery.failed", targetType: "deliveries", targetId: d.id, details: reason }, { now });
  return (await deliveryById(db, d.id)) as DeliveryView;
}

// ── The 7-day wipe ──────────────────────────────────────────

/**
 * Blank the customer's details of every delivery done more than KEEP_DETAILS_DAYS ago: our outcome recorded that long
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

/** The people who can drive a run: every active person, by name. */
export async function drivers(db: Db): Promise<Array<{ staffId: string; name: string }>> {
  return (await db.query<{ staff_id: string; name: string }>("select staff_id, name from ops.staff where active is true order by name, staff_id")).map((r) => ({ staffId: r.staff_id, name: r.name }));
}

export { torontoDay };
