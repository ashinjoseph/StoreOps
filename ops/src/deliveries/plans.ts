// Delivery plans (contract 1.3.0; docs/adr/0057-delivery-plans-and-marks-go-to-the-till.md).
//
// A plan is today's run: the stops in the order the driver goes, each with its arrival time. The till is the
// only place an arrival time is set (POST /delivery-plans): it sets each time and emails each customer whose time
// changed. Operations never keeps a second, private time; after a plan is sent the deliveries are read again.
//
// Two ways a plan is made:
//   - a person sets one arrival time by hand: a plan of one stop, made and approved by them in the same tap;
//   - an assistant proposes a plan (assistant.ts); the driver uses it or dismisses it on the Deliveries screen.
//
// What a plan keeps (the contract's rule): for each stop the order code, the new time, the time it had and the
// first three characters of the postal code. No street, no note, no contents. The idempotency key is set on the plan
// row before it is sent, so a repeated tap sends the same key and the till sets nothing twice.
import { can } from "../auth/abilities";
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import type { TillDeps } from "../modules/till-link";
import { torontoDay } from "../till/days";
import type { DeliveryPlanResult } from "../till/types";
import { type Actor, type DeliveryView, deliveryById, refresh, tillClient, tillRefusal, toMark } from "./deliveries";

const MANAGES = "deliveries";

export interface PlanStopView {
  order: string;
  /** The time the stop had when the plan was made (null: none yet). */
  had: string | null;
  /** The plan's time. */
  eta: string;
  postalPrefix: string | null;
}

export interface PlanView {
  id: string;
  day: string;
  state: "waiting" | "approved" | "declined" | "replaced" | "refused" | "expired";
  madeBy: { kind: "assistant" | "person"; label: string | null; staffId: string };
  why: string | null;
  madeAt: string;
  decided: { by: string; at: string; note: string | null } | null;
  result: DeliveryPlanResult | null;
  stops: PlanStopView[];
}

interface PlanRow {
  plan_id: string;
  day: string;
  state: PlanView["state"];
  made_by_kind: "assistant" | "person";
  made_by_label: string | null;
  made_by: string;
  why: string | null;
  made_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
  decided_note: string | null;
  result: DeliveryPlanResult | null;
  till_store_id: string;
  idempotency_key: string | null;
}

const PLAN_COLUMNS = `plan_id::text, business_day::text as day, state, made_by_kind, made_by_label, made_by, why, made_at, decided_by, decided_at, decided_note, result,
  till_store_id::text, idempotency_key`;

/** A plan, with its stops. A waiting plan of an earlier day reads as expired (a plan expires at the end of its day). */
export async function planById(db: Db, id: string, now: Date): Promise<PlanView | null> {
  const p = await db.maybeOne<PlanRow>(`select ${PLAN_COLUMNS} from ops.delivery_plans where plan_id = $1`, [id]);
  if (p === null) return null;
  const stops = await db.query<{ order_number: string; old_eta: Date | null; new_eta: Date; postal_prefix: string | null }>(
    "select order_number, old_eta, new_eta, postal_prefix from ops.delivery_plan_stops where plan_id = $1 order by seq",
    [id],
  );
  return {
    id: p.plan_id,
    day: p.day,
    state: p.state === "waiting" && p.day < torontoDay(now) ? "expired" : p.state,
    madeBy: { kind: p.made_by_kind, label: p.made_by_label, staffId: p.made_by },
    why: p.why,
    madeAt: p.made_at.toISOString(),
    decided: p.decided_by && p.decided_at ? { by: p.decided_by, at: p.decided_at.toISOString(), note: p.decided_note } : null,
    result: p.result,
    stops: stops.map((s) => ({ order: s.order_number, had: s.old_eta ? s.old_eta.toISOString() : null, eta: s.new_eta.toISOString(), postalPrefix: s.postal_prefix })),
  };
}

/** Today's plans, newest first: what the Deliveries screen shows above the run. */
export async function plansOn(db: Db, day: string, now: Date): Promise<PlanView[]> {
  // The waiting plan first (the one the driver decides on), then the others, newest first.
  const ids = await db.query<{ plan_id: string }>("select plan_id::text from ops.delivery_plans where business_day = $1 order by (state = 'waiting') desc, made_at desc, plan_id", [day]);
  const out: PlanView[] = [];
  for (const r of ids) out.push((await planById(db, r.plan_id, now)) as PlanView);
  return out;
}

/** The person's till login in the store (the till names the approver from it). */
async function tillLogin(db: Db, staffId: string, tillStoreId: string): Promise<string> {
  const link = await db.maybeOne<{ till_staff_id: string }>(
    "select till_staff_id::text as till_staff_id from ops.till_staff_links where staff_id = $1 and till_store_id = $2::uuid and ended_at is null",
    [staffId, tillStoreId],
  );
  if (link === null) throw new Error("You are not matched to a till login, so the till cannot record the plan as yours. Ask an admin: Setup, Staff, Till logins.");
  return link.till_staff_id;
}

/** Send a plan the actor approved, write the till's answer on it, and read the deliveries again (the till's times are the truth). */
async function send(db: Tx, plan: PlanRow, stops: Array<{ order: string; eta: Date }>, actor: Actor, deps: TillDeps): Promise<DeliveryPlanResult | { refused: string }> {
  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  const key = plan.idempotency_key ?? `ops-plan-${plan.plan_id}`;
  if (plan.idempotency_key === null) await db.query("update ops.delivery_plans set idempotency_key = $2 where plan_id = $1", [plan.plan_id, key]);
  const r = await tillClient(deps).sendDeliveryPlan({
    store_id: plan.till_store_id,
    day: plan.day,
    idempotency_key: key,
    approved_by: { staff_id: await tillLogin(db, actor.staffId, plan.till_store_id) },
    made_by: plan.made_by_kind === "assistant" ? { kind: "assistant", ...(plan.made_by_label ? { label: plan.made_by_label } : {}) } : { kind: "person" },
    stops: stops.map((s) => ({ order: s.order, eta: s.eta.toISOString().replace(/\.\d{3}Z$/, "Z") })),
  });
  if (!r.ok) {
    // A refusal changed nothing at the till; the plan is kept as refused, with the till's words, and a new one is made.
    const words = tillRefusal(r.error);
    if (r.error.kind === "rejected" || r.error.kind === "bad_input") {
      await db.query("update ops.delivery_plans set state = 'refused', decided_by = $2, decided_at = $3, decided_note = $4 where plan_id = $1", [plan.plan_id, actor.staffId, now, words.slice(0, 300)]);
      await audit.write(db, { actorId: actor.staffId, action: "delivery.plan_refused", targetType: "delivery_plans", targetId: plan.plan_id, after: { stops: stops.length } }, { now });
      return { refused: words };
    }
    throw new Error(words);
  }
  await db.query("update ops.delivery_plans set state = 'approved', decided_by = $2, decided_at = $3, till_plan_id = $4::uuid, result = $5::jsonb where plan_id = $1", [
    plan.plan_id,
    actor.staffId,
    now,
    r.data.plan_id,
    JSON.stringify({ set: r.data.set, unchanged: r.data.unchanged, skipped: r.data.skipped }),
  ]);
  await audit.write(
    db,
    { actorId: actor.staffId, action: "delivery.plan_approved", targetType: "delivery_plans", targetId: plan.plan_id, after: { madeBy: plan.made_by_kind, stops: stops.length, set: r.data.set, unchanged: r.data.unchanged, skipped: r.data.skipped.length } },
    { now },
  );
  return r.data;
}

/** The time a person typed is today's (Toronto), later than now: the till takes nothing else in a plan. */
function checkEta(eta: unknown, now: Date): Date {
  const at = new Date(String(eta ?? ""));
  if (Number.isNaN(at.getTime())) throw new Error("The arrival time must be a time.");
  if (at.getTime() <= now.getTime()) throw new Error("The arrival time must be later than now.");
  if (torontoDay(at) !== torontoDay(now)) throw new Error("Only today's arrival times are set from Operations; change a later day's in the Office.");
  return at;
}

const TAP = /^[A-Za-z0-9-]{8,60}$/;

/**
 * One arrival time set by hand: a plan of one stop, made and approved by the person in the same tap, sent to the
 * till, which emails the customer the new time. `tapKey` is made by the page once per sheet, so a repeated tap reuses
 * the plan and its idempotency key.
 */
export async function setArrivalTime(db: Tx, input: { deliveryId: unknown; eta: unknown; tapKey: unknown }, actor: Actor, deps: TillDeps): Promise<{ delivery: DeliveryView; result: DeliveryPlanResult }> {
  if (!can(actor, MANAGES)) throw new Error("FORBIDDEN: setting an arrival time needs the Deliveries tick");
  if (typeof input.tapKey !== "string" || !TAP.test(input.tapKey)) throw new Error("tapKey required");
  const key = `ops-eta-${input.tapKey}`;
  const now = new Date(deps.now.getTime() + deps.elapsedMs());
  const again = await db.maybeOne<PlanRow>(`select ${PLAN_COLUMNS} from ops.delivery_plans where idempotency_key = $1`, [key]);
  const d = await toMark(db, input.deliveryId, actor);
  if (again !== null && again.state === "approved" && again.result !== null) return { delivery: d, result: again.result };
  const at = checkEta(input.eta, now);
  const plan =
    again ??
    (await db.one<PlanRow>(
      `insert into ops.delivery_plans (till_store_id, business_day, made_by_kind, made_by, state, made_at, idempotency_key)
       select till_store_id, $2::date, 'person', $3, 'waiting', $4, $5 from ops.deliveries where delivery_id = $1
       returning ${PLAN_COLUMNS}`,
      [d.id, torontoDay(now), actor.staffId, now, key],
    ));
  if (again === null) {
    await db.query("insert into ops.delivery_plan_stops (plan_id, seq, order_number, new_eta, old_eta, postal_prefix) values ($1, 0, $2, $3, $4, $5)", [
      plan.plan_id,
      d.orderCode,
      at,
      d.arrivalAt,
      d.postalCode ? d.postalCode.slice(0, 3) : null,
    ]);
  }
  const result = await send(db, plan, [{ order: d.orderCode, eta: at }], actor, deps);
  // A one-stop plan the till refused is not kept: nothing changed, and the person is told the till's words.
  if ("refused" in result) throw new Error(result.refused);
  await db.query("update ops.deliveries set eta_at = $2, eta_set_by = $3, eta_set_at = $4 where delivery_id = $1", [d.id, at, actor.staffId, now]);
  await refresh(db, deps);
  return { delivery: (await deliveryById(db, d.id)) as DeliveryView, result };
}

export { send as sendPlan, type PlanRow, PLAN_COLUMNS, tillLogin, checkEta };
