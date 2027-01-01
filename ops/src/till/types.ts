// What the till's API answers, written by hand from ops/contracts/till-api.v1.yaml (1.1.0).
//
// A hand copy can drift, so test/till-client.test.ts checks every answer of the fake till (whose
// data is typed with these) against the contract itself. A field the contract adds later arrives
// in the data (the client hands over what the till sent) but is not typed until it is added here.
//
// Money is a JSON number rounded to the cent, as the till sends it: `12.5` is 12.50. Refunds are
// negative. Before HST unless the name says `total` or `hst`. A later card that adds money up does it
// in whole cents (`Math.round(x * 100)`), never by adding the numbers.
// Moments are UTC ISO 8601 strings; days are `YYYY-MM-DD` (America/Toronto). Nothing is a Date here:
// the answers are plain JSON.

export type Uuid = string;
/** `YYYY-MM-DD`. */
export type Day = string;
/** ISO 8601, UTC, e.g. `2026-11-25T23:04:11Z`. */
export type Moment = string;
/** A JSON number, to the cent. */
export type Money = number;

/** The till's "no one recorded" person. Never linked to anyone. */
export const NIL_STAFF_ID = "00000000-0000-0000-0000-000000000000";

export interface Store {
  store_id: Uuid;
  code: string;
  name: string;
  active: boolean;
  company_id: Uuid;
  /** Map this to Operations' own company (e.g. `vape`). */
  company_code: string;
}

export interface Person {
  staff_id: Uuid;
  name: string;
}

export type StaffRole = "owner" | "area_manager" | "store_manager" | "cashier";

export interface StaffMember {
  staff_id: Uuid;
  display_name: string;
  role: StaffRole;
  active: boolean;
  all_stores: boolean;
  /** Empty when `all_stores`. */
  store_ids: Uuid[];
  has_pin: boolean;
}

export interface MethodTakings {
  sales_total: Money;
  /** Zero or negative. */
  refunds_total: Money;
  net_total: Money;
}

export interface Takings {
  cash: MethodTakings;
  credit: MethodTakings;
  debit: MethodTakings;
  etransfer: MethodTakings;
  other: MethodTakings;
}

export interface SalesSummary {
  count: number;
  refund_count: number;
  subtotal: Money;
  discount: Money;
  /** After discounts, before HST: subtotal - discount. */
  net: Money;
  surcharge: Money;
  rounding: Money;
  hst: Money;
  /** net + surcharge + hst + rounding. */
  total: Money;
}

export type ShiftStatus = "open" | "closed" | "auto_closed";

export interface Shift {
  shift_id: Uuid;
  /** Null while open (and on some auto-closed shifts). */
  z_number: number | null;
  register: string;
  device_name: string;
  /** The Toronto day it was opened. */
  business_day: Day;
  opened_at: Moment;
  /** The nil uuid and "Not known" when the till recorded no one. */
  opened_by: Person;
  closed_at: Moment | null;
  closed_by: Person | null;
  status: ShiftStatus;
  opening_float: Money;
  /** The till's own figure plus door cash. Null while open, and on an auto-closed shift it may be. */
  expected: Money | null;
  /** Null means NOT COUNTED, never zero (ADR-0004). */
  counted: Money | null;
  /** counted - expected; null when either is. */
  variance: Money | null;
  close_note: string | null;
  cash_moves: { paid_in: Money; paid_out: Money; no_sale_count: number };
  door_cash: { orders: number; total: Money };
  takings: Takings;
  sales_summary: SalesSummary;
  staff_takings: Array<{ staff_id: Uuid; name: string; count: number; net: Money }>;
  /** The newest void or method fix of a sale in this shift. */
  last_corrected_at: Moment | null;
}

export type Channel = "till" | "online" | "delivery";

export interface DailyRow {
  business_day: Day;
  channel: Channel;
  sales_summary: SalesSummary;
  takings: Takings;
  /** The `delivery` channel only. */
  delivery?: { orders: number; fees: Money };
}

export interface ProductSupplierLink {
  vendor: string;
  their_code: string | null;
  their_name: string | null;
  pieces: number;
  preferred: boolean;
}

export interface Product {
  sku: string;
  name: string;
  product: string;
  barcode: string | null;
  barcode_aliases: string[];
  active: boolean;
  /** A placeholder code (`TMP-…`) for a flavour not yet given its `YV-` code. */
  sku_pending: boolean;
  suppliers: ProductSupplierLink[];
}

export interface Supplier {
  vendor: string;
  name: string;
  active: boolean;
}

export interface PurchaseOrder {
  order: string;
  vendor: string;
  status: "sent" | "arrived";
  created_at: Moment;
  sent_at: Moment | null;
  arrived_at: Moment | null;
  lines: Array<{ sku: string; name: string; cartons: number; pieces: number; ordered_pieces: number; their_code: string | null }>;
}

// The 200 answers, one per call.
export interface StoresAnswer {
  stores: Store[];
}
export interface StaffAnswer {
  store_id: Uuid;
  staff: StaffMember[];
}
export interface ShiftsAnswer {
  store_id: Uuid;
  business_day: Day;
  shifts: Shift[];
}
export interface DailySalesAnswer {
  store_id: Uuid;
  from: Day;
  to: Day;
  days: DailyRow[];
}
export interface ProductsAnswer {
  store_id: Uuid;
  products: Product[];
}
export interface SuppliersAnswer {
  store_id: Uuid;
  suppliers: Supplier[];
}
export interface OrdersAnswer {
  store_id: Uuid;
  orders: PurchaseOrder[];
}

// ── Deliveries: GET /deliveries (1.2.0); contents, bill, planning, the plan and the marks (1.3.0) ──

export type DeliveryState = "waiting" | "accepted" | "out" | "delivered" | "failed" | "cancelled";
export type DeliveryFailedReason = "nobody_home" | "no_id" | "name_mismatch" | "other";

/**
 * A website delivery order (contract 1.2.0, `Delivery`). `order` is its id: unique in the company, never changed,
 * never used again. The personal fields are given while the delivery is to do and for 7 days after it ended, then null.
 */
export interface Delivery {
  order: string;
  state: DeliveryState;
  /** The Toronto day of `eta`, or of `placed_at` while there is no `eta`. */
  business_day: Day;
  /** When it is now expected at the door (also the time the customer was told); null until the shop accepts it. */
  eta: Moment | null;
  placed_at: Moment;
  out_at: Moment | null;
  delivered_at: Moment | null;
  failed_at: Moment | null;
  failed_reason: DeliveryFailedReason | null;
  cancelled_at: Moment | null;
  customer_name: string | null;
  customer_phone: string | null;
  street: string | null;
  unit: string | null;
  city: string | null;
  postal_code: string | null;
  note: string | null;
  /** Paid already (online, or at the door once delivered). */
  paid: boolean;
  /** What the driver takes at the door, HST included; null when nothing is to be collected. */
  to_collect: { amount: Money; method: "cash" | "card" } | null;
  /** Units in the bag. */
  items: number;
  /** What is in the bag, with what the customer was charged (1.3.0); null 7 days after it ended. Absent from a 1.2.0 till. */
  contents?: DeliveryLine[] | null;
  /** The order's bill (1.3.0): the till's numbers, never worked out again. Never given to an assistant. */
  bill?: DeliveryBill | null;
}

/** One line of a delivery (1.3.0). Prices before HST. */
export interface DeliveryLine {
  line: number;
  sku: string;
  name: string;
  flavour?: string;
  qty: number;
  unit_price: Money;
  line_total: Money;
}

export interface DeliveryBill {
  subtotal: Money;
  discount: Money;
  delivery_fee: Money;
  hst: Money;
  total: Money;
  payment: "interac" | "card_door" | "cash_door";
  paid: boolean;
}

/** Whether an assistant may plan the store's run now, and where a run starts (1.3.0). Read every time; never remembered. */
export interface Planning {
  ai_planning: boolean;
  reason: string | null;
  start: { name: string; address: string | null };
  /** Toronto HH:MM, or null. */
  deliveries_from: string | null;
  same_day_by: string | null;
}

/** POST /delivery-plans (1.3.0): a plan a person approved. */
export interface DeliveryPlanRequest {
  store_id: Uuid;
  day: Day;
  idempotency_key: string;
  approved_by: { staff_id: Uuid };
  made_by: { kind: "assistant" | "person"; label?: string };
  stops: Array<{ order: string; eta: Moment }>;
}
export interface DeliveryPlanResult {
  plan_id: Uuid;
  set: number;
  unchanged: number;
  skipped: Array<{ order: string; why: string }>;
}

/** POST /deliveries/{order}/mark (1.3.0). */
export type DeliveryMark = "out" | "delivered" | "not_delivered";
export interface DeliveryMarkRequest {
  store_id: Uuid;
  by: { staff_id: Uuid };
  mark: DeliveryMark;
  paid_method?: "cash" | "card";
  reason?: DeliveryFailedReason;
}
export interface DeliveryMarkResult {
  order: string;
  mark: DeliveryMark;
  /** The delivery as GET /deliveries now gives it; null when it is no delivery any more (an unpaid door order became a pickup). */
  delivery: Delivery | null;
}

/** POST /deliveries/{order}/change (1.4.0): `qty` is the quantity to KEEP (0 removes the line); a line not named stays. */
export interface DeliveryChangeRequest {
  store_id: Uuid;
  by: { staff_id: Uuid };
  /** True: nothing changes, and the answer is the delivery as it would be. */
  preview?: boolean;
  lines: Array<{ line: number; qty: number }>;
}
export interface DeliveryChangeResult {
  order: string;
  preview: boolean;
  /** False: the order was already as asked, and nothing was changed. */
  changed: boolean;
  delivery: Delivery;
}

export interface DeliveriesAnswer {
  store_id: Uuid;
  from: Day;
  to: Day;
  /** 1.3.0; absent while the till still answers 1.2.0 (then no assistant may plan). */
  planning?: Planning;
  deliveries: Delivery[];
}

/** The till's own error codes (the contract's `Error.error.code` enum). */
export const TILL_ERROR_CODES = ["bad_request", "unauthorized", "forbidden_store", "not_found", "conflict", "rejected", "rate_limited", "server_error", "unavailable"] as const;
export type TillErrorCode = (typeof TILL_ERROR_CODES)[number];

/** Why a call did not give data. See the component page `docs/components/till-link.md`. */
export type TillErrorKind =
  | "not_configured"
  | "bad_address"
  | "bad_input"
  | "timeout"
  | "network"
  | "rate_limited"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "server"
  | "bad_answer"
  | "rejected";

export interface TillError {
  kind: TillErrorKind;
  /** The HTTP status, when the till answered. */
  status?: number;
  /** The till's own error code, when it sent one of the contract's. */
  code?: TillErrorCode;
  /** For a person to read. Never holds the key, and never a value from the till's answer except its own error message. */
  message: string;
  /** `rate_limited`: how long the till asked us to wait, in seconds. */
  retryAfterSeconds?: number;
}

export type TillResult<T> = { ok: true; data: T } | { ok: false; error: TillError };
