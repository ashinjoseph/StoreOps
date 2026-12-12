// The Shopping Helper (docs/plans/2026-12-shopping-helper.md, cards SH-2 to SH-5; docs/adr/0049-a-product-groups-supplier-items.md;
// docs/components/shopping-helper.md). Is a shelf price a good buy against the last price the store paid?
//
//   PRODUCTS  goods the store buys, per business (the two are separate companies: their costs are never in one
//             list, ADR-0030), with other names to search by and an optional barcode.
//   LINKS     a supplier item (a supplier's own line, receipts/costs.ts) read as a product, with how many of the
//             product's units one of the item's units holds (a 24-pack priced per pack: 24). Never changed: a new
//             link replaces the old one, which is kept, marked unlinked. A link on an item covers every receipt
//             of that line, before and after.
//   PROPOSALS an assistant may only propose a link; an admin or a manager approves or rejects it.
//   BENCHMARK the costs of a product's linked items, per unit, newest first: the last price paid (it decides the
//             verdict), the median of the last three, the best of the last six months, and how old the last is.
//   VERDICT   a shelf price per unit against the last price paid: GOOD BUY at the setting buy_verdict_percent
//             (default 5) or more below it, SKIP more than that above it, NEUTRAL between; worked in integers
//             (ten-thousandths of a dollar), never in floating point. Every check is kept, with what was decided.
//
// Nothing here changes a receipt, a cost or a till. Admin and manager only (the plan's default).
import { can } from "../auth/abilities";
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import type { Config } from "../lib/config";
import { formatDate } from "../lib/dates";
import { type Business, isBusiness, normalise } from "../receipts/businesses";
import { centsText, parseMoney, parseQuantity, parseUnitPrice, unitPriceText } from "../receipts/drafts";

/** Card B2: the tick the Shopping Helper needs (held on day one by admin and manager). */
export const ABILITY = "prices";
export const UNITS = ["can", "bottle", "pack", "piece", "box", "bag", "litre", "kg"] as const;
export type Unit = (typeof UNITS)[number];
export const VERDICTS = ["good_buy", "neutral", "skip", "no_history"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const HISTORY_MAX = 200;
export const LIST_MAX = 50;
export const BEST_DAYS = 183;
export const MEDIAN_OF = 3;
/** Units per pack: up to three decimals, above zero, at most 100,000. */
export const UNITS_MAX_THOUSANDTHS = 100_000_000;

export interface Actor {
  staffId: string;
  role: string;
  /** The person's ticks (card B2); absent: their role's day-one ticks. */
  abilities?: readonly string[];
}
export interface KeyActor {
  keyId: string;
  staffId: string;
}

const PRODUCT_ID = /^pd[0-9a-f]{20}$/;
const ITEM_ID = /^it[0-9a-f]{20}$/;
const ALIAS_ID = /^pa[0-9a-f]{20}$/;
const PROPOSAL_ID = /^pp[0-9a-f]{20}$/;
const LOOKUP_ID = /^lk[0-9a-f]{20}$/;
const BARCODE = /^[0-9]{6,14}$/;
const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const newId = (prefix: "pd" | "pa" | "pl" | "pp" | "lk"): string => prefix + hex(crypto.getRandomValues(new Uint8Array(10)));

const refuse = (message: string): Error => new Error(message);
export function mayUse(actor: { role: string; abilities?: readonly string[] }): void {
  if (!can(actor, ABILITY)) throw refuse("Only an admin or a manager can use the Shopping Helper.");
}
function businessOf(v: unknown): Business {
  if (!isBusiness(v)) throw refuse("Choose the store: cstore or vape.");
  return v;
}
function idOf(v: unknown, re: RegExp, what: string): string {
  if (typeof v !== "string" || !re.test(v)) throw refuse(`No ${what} with that id.`);
  return v;
}
function nameOf(v: unknown, what = "The product's name"): { name: string; key: string } {
  const name = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2 || name.length > 120) throw refuse(`${what} must be 2 to 120 characters.`);
  const key = normalise(name);
  if (key === "") throw refuse(`${what} needs letters or digits.`);
  return { name, key };
}
function unitOf(v: unknown): Unit {
  if (typeof v !== "string" || !(UNITS as readonly string[]).includes(v)) throw refuse(`The unit must be one of ${UNITS.join(", ")}.`);
  return v as Unit;
}
function barcodeOf(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  const s = typeof v === "string" ? v.replace(/\s+/g, "") : typeof v === "number" ? String(v) : "";
  if (!BARCODE.test(s)) throw refuse("A barcode is 6 to 14 digits, as printed under the bars.");
  return s;
}
function notesOf(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > 300) throw refuse("Notes are at most 300 characters.");
  return s === "" ? null : s;
}
function reasonOf(v: unknown, required: boolean): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (s === "" && !required) return null;
  if (s.length < 3 || s.length > 300) throw refuse("Say why, in 3 to 300 characters.");
  return s;
}
/** Units per pack as thousandths: above zero, at most 100,000, up to three decimals. */
export function unitsOf(v: unknown): number {
  const t = parseQuantity(v);
  if (t === null || t <= 0 || t > UNITS_MAX_THOUSANDTHS) throw refuse("Units per pack must be a number above 0 (up to three decimals), such as 24 or 0.5.");
  return t;
}
const thousandthsText = (t: number): string => {
  const whole = Math.floor(t / 1000);
  const frac = String(t % 1000).padStart(3, "0").replace(/0+$/, "");
  return frac === "" ? String(whole) : `${whole}.${frac}`;
};

// ── The pure parts (integers only) ─────────────────────────

/** a / b rounded half up, for a >= 0 and b > 0. */
const divHalfUp = (a: bigint, b: bigint): bigint => (a * 2n + b) / (b * 2n);
/** A shelf price (cents) for `unitsThousandths` units, per unit in ten-thousandths of a dollar, rounded half up. */
export const shelfPerUnit = (cents: number, unitsThousandths: number): bigint => divHalfUp(BigInt(cents) * 100n * 1000n, BigInt(unitsThousandths));
/** Ten-thousandths as money text with at least two decimals ("1.10", "0.3333"). */
export const ttText = (tt: bigint): string => unitPriceText(`${tt / 10000n}.${String(tt % 10000n).padStart(4, "0")}`);
/** The percent `a` is from `b`, in tenths, rounded half up (always positive). */
export const percentTenths = (a: bigint, b: bigint): bigint => divHalfUp((a > b ? a - b : b - a) * 1000n, b);
const tenthsText = (t: bigint): string => `${t / 10n}.${t % 10n}`;
/** Whole percent for words, rounded half up from tenths. */
const wholePercent = (t: bigint): bigint => (t + 5n) / 10n;

/**
 * The verdict of a shelf price per unit against the benchmark per unit, with N in hundredths of a percent:
 * GOOD BUY when it is N percent or more below, SKIP when it is more than N percent above, else NEUTRAL.
 * Exact: (b − s) × 10000 ≥ b × N is "N percent or more below"; (s − b) × 10000 > b × N is "more than N above".
 */
export function verdictOf(shelf: bigint, bench: bigint, hundredths: number): Exclude<Verdict, "no_history"> {
  const n = BigInt(hundredths);
  if (shelf <= bench && (bench - shelf) * 10000n >= bench * n) return "good_buy";
  if (shelf > bench && (shelf - bench) * 10000n > bench * n) return "skip";
  return "neutral";
}

/** The setting buy_verdict_percent in hundredths of a percent: 0.1 to 100, at most two decimals; else 5. */
export function verdictHundredths(config: Config): number {
  const t = parseQuantity(config.value("buy_verdict_percent", ""));
  if (t === null || t % 10 !== 0) return 500;
  const h = t / 10;
  return h >= 10 && h <= 10000 ? h : 500;
}
function daysSetting(config: Config, key: "buy_stale_days" | "buy_old_days", fallback: number): number {
  const v = config.value(key, "").trim();
  return /^[0-9]{1,4}$/.test(v) && Number(v) >= 1 ? Number(v) : fallback;
}
export const staleDays = (config: Config): number => daysSetting(config, "buy_stale_days", 60);
export const oldDays = (config: Config): number => daysSetting(config, "buy_old_days", 120);
const dayNumber = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

// ── Reading ────────────────────────────────────────────────

export interface ProductView {
  id: string;
  business: Business;
  name: string;
  unit: Unit;
  barcode: string | null;
  notes: string | null;
  active: boolean;
  aliases: Array<{ id: string; alias: string }>;
  /** The items linked now. */
  items: number;
  /** The last price paid per unit, or null when nothing is linked with a cost. */
  last: { perUnit: string; date: string; supplier: string } | null;
}

export interface PurchaseView {
  costId: string;
  receiptId: string;
  date: string;
  supplier: string;
  supplierId: string;
  itemId: string;
  line: string;
  code: string | null;
  /** The cost of one of the item's units as printed (or worked out), and how. */
  packPrice: string;
  how: string;
  unitsPerPack: string;
  perUnit: string;
  quantity: string | null;
}

export interface Benchmark {
  /** How many counted purchases the figures rest on. */
  purchases: number;
  last: { perUnit: string; date: string; supplier: string; packPrice: string; unitsPerPack: string; receiptId: string };
  /** The median of the last three (two: their average; one: that one). */
  median: { perUnit: string; of: number };
  /** The lowest of the last six months, or null when none is that recent. */
  best: { perUnit: string; date: string; supplier: string } | null;
  ageDays: number;
  freshness: "fresh" | "getting_stale" | "stale";
  /** A sentence when the figures are thin or old. */
  caution: string | null;
}

interface CostRow {
  cost_id: string;
  receipt_id: string;
  date: string;
  supplier: string;
  supplier_id: string;
  item_id: string;
  line: string;
  code: string | null;
  pack_price: string;
  how: string;
  units: string;
  per_unit: string;
  quantity: string | null;
}

/** Every counted cost of the items linked to a product now, newest first (by receipt date, then confirmation). */
async function costsOf(db: Db, productId: string, limit: number): Promise<CostRow[]> {
  return db.query<CostRow>(
    `select ic.cost_id, ic.receipt_id, ic.receipt_date::text as date, s.display_name as supplier, ic.supplier_id, ip.item_id,
            ic.line_description as line, ic.line_code as code, ic.unit_cost::text as pack_price, ic.how, ip.units_per_pack::text as units,
            round(ic.unit_cost / ip.units_per_pack, 4)::text as per_unit, ic.quantity::text as quantity
       from ops.item_products ip
       join ops.supplier_items si on coalesce(si.joined_into, si.item_id) = ip.item_id
       join ops.item_costs ic on ic.item_id = si.item_id and ic.counted
       join ops.suppliers s on s.supplier_id = ic.supplier_id
      where ip.product_id = $1 and ip.unlinked_at is null
      order by ic.receipt_date desc, ic.receipt_confirmed_at desc, ic.receipt_id desc, ic.line_no desc
      limit ${limit}`,
    [productId],
  );
}

const tt = (text: string): bigint => BigInt(parseUnitPrice(text) as number);

/** The benchmark of a product from its costs (newest first), or null when it has none. */
export function benchmarkOf(rows: readonly CostRow[], today: string, config: Config): Benchmark | null {
  const first = rows[0];
  if (first === undefined) return null;
  const recent = rows.slice(0, MEDIAN_OF).map((r) => tt(r.per_unit)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const median = recent.length === 3 ? (recent[1] as bigint) : recent.length === 2 ? divHalfUp((recent[0] as bigint) + (recent[1] as bigint), 2n) : (recent[0] as bigint);
  const since = dayNumber(today) - BEST_DAYS;
  let best: CostRow | null = null;
  for (const r of rows) if (dayNumber(r.date) >= since && (best === null || tt(r.per_unit) < tt(best.per_unit))) best = r;
  const ageDays = Math.max(0, Math.round(dayNumber(today) - dayNumber(first.date)));
  const freshness = ageDays >= oldDays(config) ? "stale" : ageDays >= staleDays(config) ? "getting_stale" : "fresh";
  const cautions: string[] = [];
  if (rows.length === 1) cautions.push("only one purchase on record: treat the verdict with care");
  if (freshness === "stale") cautions.push(`the last purchase is ${ageDays} days old: prices may have moved, treat the verdict as low confidence`);
  else if (freshness === "getting_stale") cautions.push(`the last purchase is ${ageDays} days old`);
  return {
    purchases: rows.length,
    last: { perUnit: ttText(tt(first.per_unit)), date: first.date, supplier: first.supplier, packPrice: unitPriceText(first.pack_price), unitsPerPack: first.units.replace(/\.?0+$/, ""), receiptId: first.receipt_id },
    median: { perUnit: ttText(median), of: recent.length },
    best: best === null ? null : { perUnit: ttText(tt(best.per_unit)), date: best.date, supplier: best.supplier },
    ageDays,
    freshness,
    caution: cautions.length === 0 ? null : cautions.join("; "),
  };
}

const purchaseOf = (r: CostRow): PurchaseView => ({
  costId: r.cost_id,
  receiptId: r.receipt_id,
  date: r.date,
  supplier: r.supplier,
  supplierId: r.supplier_id,
  itemId: r.item_id,
  line: r.line,
  code: r.code,
  packPrice: unitPriceText(r.pack_price),
  how: r.how,
  unitsPerPack: r.units.replace(/\.?0+$/, ""),
  perUnit: ttText(tt(r.per_unit)),
  quantity: r.quantity,
});

interface ProductRow {
  product_id: string;
  business: Business;
  name: string;
  unit: Unit;
  barcode: string | null;
  notes: string | null;
  active: boolean;
}
async function views(db: Db, rows: readonly ProductRow[]): Promise<ProductView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.product_id);
  const aliases = await db.query<{ product_id: string; alias_id: string; alias: string }>(
    "select product_id, alias_id, alias from ops.product_aliases where product_id = any($1::text[]) and removed_at is null order by lower(alias), alias_id",
    [ids],
  );
  const items = await db.query<{ product_id: string; n: number }>("select product_id, count(*)::int as n from ops.item_products where product_id = any($1::text[]) and unlinked_at is null group by product_id", [ids]);
  const last = await db.query<{ product_id: string; per_unit: string; date: string; supplier: string }>(
    `select distinct on (ip.product_id) ip.product_id, round(ic.unit_cost / ip.units_per_pack, 4)::text as per_unit, ic.receipt_date::text as date, s.display_name as supplier
       from ops.item_products ip
       join ops.supplier_items si on coalesce(si.joined_into, si.item_id) = ip.item_id
       join ops.item_costs ic on ic.item_id = si.item_id and ic.counted
       join ops.suppliers s on s.supplier_id = ic.supplier_id
      where ip.product_id = any($1::text[]) and ip.unlinked_at is null
      order by ip.product_id, ic.receipt_date desc, ic.receipt_confirmed_at desc, ic.receipt_id desc, ic.line_no desc`,
    [ids],
  );
  return rows.map((r) => {
    const l = last.find((x) => x.product_id === r.product_id);
    return {
      id: r.product_id,
      business: r.business,
      name: r.name,
      unit: r.unit,
      barcode: r.barcode,
      notes: r.notes,
      active: r.active,
      aliases: aliases.filter((a) => a.product_id === r.product_id).map((a) => ({ id: a.alias_id, alias: a.alias })),
      items: items.find((x) => x.product_id === r.product_id)?.n ?? 0,
      last: l === undefined ? null : { perUnit: ttText(tt(l.per_unit)), date: l.date, supplier: l.supplier },
    };
  });
}

const PRODUCT_COLUMNS = "product_id, business, name, unit, barcode, notes, active";

/** Find products of one store by name, other name or barcode (empty: the first ones by name). At most 50. */
export async function searchProducts(db: Db, input: { business?: unknown; q?: unknown; limit?: unknown }, actor: { role: string }): Promise<{ business: Business; products: ProductView[] }> {
  mayUse(actor);
  const business = businessOf(input.business);
  const raw = typeof input.q === "string" ? input.q.trim().slice(0, 120) : "";
  const q = normalise(raw);
  const like = "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
  const digits = raw.replace(/\s+/g, "");
  const limit = typeof input.limit === "number" && Number.isInteger(input.limit) ? Math.min(Math.max(input.limit, 1), LIST_MAX) : 20;
  const rows = await db.query<ProductRow>(
    `select ${PRODUCT_COLUMNS} from ops.products p
      where p.business = $1 and p.active
        and ($2::text = '' or p.name_key like $3 escape '\\' or p.barcode = $4
             or exists (select 1 from ops.product_aliases a where a.product_id = p.product_id and a.removed_at is null and a.alias_key like $3 escape '\\'))
      order by (p.barcode is not distinct from $4) desc, lower(p.name), p.product_id
      limit $5`,
    [business, q, like, digits, limit],
  );
  return { business, products: await views(db, rows) };
}

async function productRow(db: Db, productId: string): Promise<ProductRow> {
  const r = await db.maybeOne<ProductRow>(`select ${PRODUCT_COLUMNS} from ops.products where product_id = $1`, [productId]);
  if (r === null) throw refuse("No product with that id.");
  return r;
}

export interface ProductDetail extends ProductView {
  links: Array<{ linkId: string; itemId: string; supplier: string; line: string; code: string | null; unitsPerPack: string; source: string; linkedBy: string; linkedAt: string }>;
  benchmark: Benchmark | null;
  history: PurchaseView[];
}

/** One product: its names, the items linked to it, its benchmark and its purchases, newest first. */
export async function getProduct(db: Db, input: { productId?: unknown }, actor: { role: string }, config: Config, now: Date): Promise<ProductDetail> {
  mayUse(actor);
  const row = await productRow(db, idOf(input.productId, PRODUCT_ID, "product"));
  const [view] = await views(db, [row]);
  const links = await db.query<{ link_id: string; item_id: string; supplier: string; line: string; code: string | null; units: string; source: string; linked_by: string; linked_at: Date }>(
    `select ip.link_id, ip.item_id, s.display_name as supplier, si.item_name as line, si.item_code as code, ip.units_per_pack::text as units, ip.source,
            coalesce(st.name, ip.linked_by) as linked_by, ip.linked_at
       from ops.item_products ip
       join ops.supplier_items si on si.item_id = ip.item_id
       join ops.suppliers s on s.supplier_id = si.supplier_id
       left join ops.staff st on st.staff_id = ip.linked_by
      where ip.product_id = $1 and ip.unlinked_at is null
      order by lower(s.display_name), si.item_name`,
    [row.product_id],
  );
  const costs = await costsOf(db, row.product_id, HISTORY_MAX);
  return {
    ...(view as ProductView),
    links: links.map((l) => ({ linkId: l.link_id, itemId: l.item_id, supplier: l.supplier, line: l.line, code: l.code, unitsPerPack: l.units.replace(/\.?0+$/, ""), source: l.source, linkedBy: l.linked_by.trim(), linkedAt: l.linked_at.toISOString() })),
    benchmark: benchmarkOf(costs, formatDate(now), config),
    history: costs.map(purchaseOf),
  };
}

export interface ItemView {
  itemId: string;
  business: Business;
  supplier: string;
  line: string;
  code: string | null;
  lastCost: string;
  lastDate: string;
  costs: number;
  link: { productId: string; product: string; unitsPerPack: string } | null;
  proposal: { id: string; product: string; isNew: boolean; unitsPerPack: string; note: string | null } | null;
}

/**
 * Items of one store with a cost: those not linked to a product yet (`linked: false`, the default), newest
 * cost first, each with an assistant's pending proposal when there is one. `q`: part of the line or code.
 */
export async function listItems(db: Db, input: { business?: unknown; q?: unknown; linked?: unknown; limit?: unknown }, actor: { role: string }): Promise<{ business: Business; items: ItemView[] }> {
  mayUse(actor);
  const business = businessOf(input.business);
  const q = typeof input.q === "string" ? normalise(input.q.slice(0, 120)) : "";
  const like = "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
  const linked = input.linked === true;
  const limit = typeof input.limit === "number" && Number.isInteger(input.limit) ? Math.min(Math.max(input.limit, 1), LIST_MAX) : 20;
  const rows = await db.query<{
    item_id: string;
    supplier: string;
    line: string;
    code: string | null;
    last_cost: string;
    last_date: string;
    costs: number;
    product_id: string | null;
    product: string | null;
    units: string | null;
    proposal_id: string | null;
    proposed_product: string | null;
    new_name: string | null;
    proposed_units: string | null;
    proposal_note: string | null;
  }>(
    `select si.item_id, s.display_name as supplier, si.item_name as line, si.item_code as code,
            c.last_cost, c.last_date, c.n as costs,
            ip.product_id, p.name as product, ip.units_per_pack::text as units,
            pp.proposal_id, pr.name as proposed_product, pp.new_name, pp.units_per_pack::text as proposed_units, pp.note as proposal_note
       from ops.supplier_items si
       join ops.suppliers s on s.supplier_id = si.supplier_id
       join lateral (
         select count(*)::int as n,
                (array_agg(ic.unit_cost::text order by ic.receipt_date desc, ic.receipt_confirmed_at desc, ic.line_no desc))[1] as last_cost,
                (array_agg(ic.receipt_date::text order by ic.receipt_date desc, ic.receipt_confirmed_at desc, ic.line_no desc))[1] as last_date
           from ops.supplier_items j join ops.item_costs ic on ic.item_id = j.item_id and ic.counted
          where coalesce(j.joined_into, j.item_id) = si.item_id
       ) c on c.n > 0
       left join ops.item_products ip on ip.item_id = si.item_id and ip.unlinked_at is null
       left join ops.products p on p.product_id = ip.product_id
       left join ops.product_link_proposals pp on pp.item_id = si.item_id and pp.status = 'pending'
       left join ops.products pr on pr.product_id = pp.product_id
      where si.business = $1 and si.joined_into is null
        and (ip.link_id is not null) = $2
        and ($3::text = '' or replace(lower(si.item_name), ' ', '') like $4 escape '\\' or replace(lower(coalesce(si.item_code, '')), ' ', '') like $4 escape '\\')
      order by (pp.proposal_id is not null) desc, c.last_date desc, si.item_id
      limit $5`,
    [business, linked, q, like, limit],
  );
  return {
    business,
    items: rows.map((r) => ({
      itemId: r.item_id,
      business,
      supplier: r.supplier,
      line: r.line,
      code: r.code,
      lastCost: unitPriceText(r.last_cost),
      lastDate: r.last_date,
      costs: r.costs,
      link: r.product_id === null ? null : { productId: r.product_id, product: r.product as string, unitsPerPack: (r.units as string).replace(/\.?0+$/, "") },
      proposal: r.proposal_id === null ? null : { id: r.proposal_id, product: (r.proposed_product ?? r.new_name) as string, isNew: r.new_name !== null, unitsPerPack: (r.proposed_units as string).replace(/\.?0+$/, ""), note: r.proposal_note },
    })),
  };
}

// ── Writing: products and their names ──────────────────────

async function sameName(db: Db, business: Business, key: string, besides: string | null): Promise<string | null> {
  const r = await db.maybeOne<{ name: string }>("select name from ops.products where business = $1 and name_key = $2 and active and product_id is distinct from $3", [business, key, besides]);
  return r?.name ?? null;
}
async function sameBarcode(db: Db, business: Business, barcode: string | null, besides: string | null): Promise<string | null> {
  if (barcode === null) return null;
  const r = await db.maybeOne<{ name: string }>("select name from ops.products where business = $1 and barcode = $2 and active and product_id is distinct from $3", [business, barcode, besides]);
  return r?.name ?? null;
}

/** A new product of one store. Refused, naming the other, when an active product already has the name or the barcode. */
export async function createProduct(tx: Tx, input: { business?: unknown; name?: unknown; unit?: unknown; barcode?: unknown; notes?: unknown }, actor: Actor, now: Date): Promise<ProductView> {
  mayUse(actor);
  const business = businessOf(input.business);
  const { name, key } = nameOf(input.name);
  const unit = unitOf(input.unit);
  const barcode = barcodeOf(input.barcode);
  const notes = notesOf(input.notes);
  const taken = await sameName(tx, business, key, null);
  if (taken !== null) throw refuse(`${taken} is already on the list: use it, or give this one another name.`);
  const coded = await sameBarcode(tx, business, barcode, null);
  if (coded !== null) throw refuse(`That barcode is ${coded}'s already.`);
  const id = newId("pd");
  await tx.query("insert into ops.products (product_id, business, name, name_key, unit, barcode, notes, created_by, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
    id,
    business,
    name,
    key,
    unit,
    barcode,
    notes,
    actor.staffId,
    now,
  ]);
  await audit.write(tx, { actorId: actor.staffId, action: "product.create", targetType: "products", targetId: id, after: { business, name, unit, barcode } }, { now });
  const [view] = await views(tx, [await productRow(tx, id)]);
  return view as ProductView;
}

/** Change a product's name, unit, barcode, notes, or make it inactive (never deleted). */
export async function updateProduct(tx: Tx, input: { productId?: unknown; name?: unknown; unit?: unknown; barcode?: unknown; notes?: unknown; active?: unknown }, actor: Actor, now: Date): Promise<ProductView> {
  mayUse(actor);
  const before = await productRow(tx, idOf(input.productId, PRODUCT_ID, "product"));
  const named = input.name === undefined ? { name: before.name, key: normalise(before.name) } : nameOf(input.name);
  const unit = input.unit === undefined ? before.unit : unitOf(input.unit);
  const barcode = input.barcode === undefined ? before.barcode : barcodeOf(input.barcode);
  const notes = input.notes === undefined ? before.notes : notesOf(input.notes);
  const active = input.active === undefined ? before.active : input.active === true;
  if (active) {
    const taken = await sameName(tx, before.business, named.key, before.product_id);
    if (taken !== null) throw refuse(`${taken} is already on the list with that name.`);
    const coded = await sameBarcode(tx, before.business, barcode, before.product_id);
    if (coded !== null) throw refuse(`That barcode is ${coded}'s already.`);
  }
  await tx.query("update ops.products set name = $2, name_key = $3, unit = $4, barcode = $5, notes = $6, active = $7, updated_by = $8, updated_at = $9 where product_id = $1", [
    before.product_id,
    named.name,
    named.key,
    unit,
    barcode,
    notes,
    active,
    actor.staffId,
    now,
  ]);
  await audit.write(
    tx,
    { actorId: actor.staffId, action: "product.update", targetType: "products", targetId: before.product_id, before: { name: before.name, unit: before.unit, barcode: before.barcode, active: before.active }, after: { name: named.name, unit, barcode, active } },
    { now },
  );
  const [view] = await views(tx, [await productRow(tx, before.product_id)]);
  return view as ProductView;
}

/** Another name to find a product by. Refused when it is already a name of another active product of the store. */
export async function addAlias(tx: Tx, input: { productId?: unknown; alias?: unknown }, actor: Actor, now: Date): Promise<ProductView> {
  mayUse(actor);
  const p = await productRow(tx, idOf(input.productId, PRODUCT_ID, "product"));
  const { name: alias, key } = nameOf(input.alias, "Another name");
  if (key === normalise(p.name)) throw refuse("That is the product's own name.");
  const other = await tx.maybeOne<{ name: string; product_id: string }>(
    `select p.name, p.product_id from ops.products p where p.business = $1 and p.active and (p.name_key = $2
       or exists (select 1 from ops.product_aliases a where a.product_id = p.product_id and a.removed_at is null and a.alias_key = $2))`,
    [p.business, key],
  );
  if (other !== null && other.product_id !== p.product_id) throw refuse(`"${alias}" already finds ${other.name}.`);
  if (other === null) {
    const id = newId("pa");
    await tx.query("insert into ops.product_aliases (alias_id, product_id, alias, alias_key, added_by, added_at) values ($1, $2, $3, $4, $5, $6)", [id, p.product_id, alias, key, actor.staffId, now]);
    await audit.write(tx, { actorId: actor.staffId, action: "product.alias_add", targetType: "products", targetId: p.product_id, after: { alias } }, { now });
  }
  const [view] = await views(tx, [p]);
  return view as ProductView;
}

/** Take a name off a product (kept, marked removed). */
export async function removeAlias(tx: Tx, input: { aliasId?: unknown }, actor: Actor, now: Date): Promise<ProductView> {
  mayUse(actor);
  const id = idOf(input.aliasId, ALIAS_ID, "name");
  const a = await tx.maybeOne<{ product_id: string; alias: string }>("select product_id, alias from ops.product_aliases where alias_id = $1 and removed_at is null", [id]);
  if (a === null) throw refuse("No such name on a product.");
  await tx.query("update ops.product_aliases set removed_by = $2, removed_at = $3 where alias_id = $1", [id, actor.staffId, now]);
  await audit.write(tx, { actorId: actor.staffId, action: "product.alias_remove", targetType: "products", targetId: a.product_id, before: { alias: a.alias } }, { now });
  const [view] = await views(tx, [await productRow(tx, a.product_id)]);
  return view as ProductView;
}

// ── Writing: links ─────────────────────────────────────────

interface ItemRow {
  item_id: string;
  business: Business;
  joined_into: string | null;
  item_name: string;
}
async function itemRow(db: Db, itemId: string): Promise<ItemRow> {
  const r = await db.maybeOne<ItemRow>("select item_id, business, joined_into, item_name from ops.supplier_items where item_id = $1", [itemId]);
  if (r === null) throw refuse("No item with that id.");
  if (r.joined_into !== null) throw refuse("That item was joined into another: link the item it was joined into.");
  return r;
}

async function link(tx: Tx, item: ItemRow, product: ProductRow, units: number, actor: { staffId: string }, now: Date, via: { source: "person" | "assistant"; proposalId: string | null }): Promise<{ changed: boolean }> {
  if (!product.active) throw refuse(`${product.name} is no longer active.`);
  if (product.business !== item.business) throw refuse("That product belongs to the other store.");
  const live = await tx.maybeOne<{ link_id: string; product_id: string; units: string }>(
    "select link_id, product_id, units_per_pack::text as units from ops.item_products where item_id = $1 and unlinked_at is null for update",
    [item.item_id],
  );
  if (live !== null && live.product_id === product.product_id && parseQuantity(live.units) === units) return { changed: false };
  if (live !== null) await tx.query("update ops.item_products set unlinked_by = $2, unlinked_at = $3, unlink_reason = $4 where link_id = $1", [live.link_id, actor.staffId, now, "replaced by a new link"]);
  const id = newId("pl");
  await tx.query("insert into ops.item_products (link_id, item_id, product_id, units_per_pack, source, proposal_id, linked_by, linked_at) values ($1, $2, $3, $4::numeric, $5, $6, $7, $8)", [
    id,
    item.item_id,
    product.product_id,
    thousandthsText(units),
    via.source,
    via.proposalId,
    actor.staffId,
    now,
  ]);
  // A person's link settles the item: an assistant's proposal still waiting for it is replaced.
  if (via.source === "person") {
    await tx.query("update ops.product_link_proposals set status = 'replaced', decided_by = $2, decided_at = $3, decided_reason = $4 where item_id = $1 and status = 'pending'", [
      item.item_id,
      actor.staffId,
      now,
      "linked by a person",
    ]);
  }
  await audit.write(
    tx,
    {
      actorId: actor.staffId,
      action: "product.link",
      targetType: "supplier_items",
      targetId: item.item_id,
      before: live === null ? null : { productId: live.product_id, unitsPerPack: live.units },
      after: { productId: product.product_id, unitsPerPack: thousandthsText(units), source: via.source, proposalId: via.proposalId },
    },
    { now },
  );
  return { changed: true };
}

/** Admin or manager: read an item as a product, with the units one of the item's units holds. A new link replaces the old. */
export async function linkItem(tx: Tx, input: { itemId?: unknown; productId?: unknown; unitsPerPack?: unknown }, actor: Actor, now: Date): Promise<{ changed: boolean; item: ItemView | null }> {
  mayUse(actor);
  const item = await itemRow(tx, idOf(input.itemId, ITEM_ID, "item"));
  const product = await productRow(tx, idOf(input.productId, PRODUCT_ID, "product"));
  const r = await link(tx, item, product, unitsOf(input.unitsPerPack), actor, now, { source: "person", proposalId: null });
  return { changed: r.changed, item: await itemView(tx, item.item_id, actor) };
}

/** Admin or manager: an item is no longer read as a product (kept, marked), with a reason. */
export async function unlinkItem(tx: Tx, input: { itemId?: unknown; reason?: unknown }, actor: Actor, now: Date): Promise<{ item: ItemView | null }> {
  mayUse(actor);
  const item = await itemRow(tx, idOf(input.itemId, ITEM_ID, "item"));
  const reason = reasonOf(input.reason, true) as string;
  const live = await tx.maybeOne<{ link_id: string; product_id: string }>("select link_id, product_id from ops.item_products where item_id = $1 and unlinked_at is null for update", [item.item_id]);
  if (live === null) throw refuse("That item is not linked to a product.");
  await tx.query("update ops.item_products set unlinked_by = $2, unlinked_at = $3, unlink_reason = $4 where link_id = $1", [live.link_id, actor.staffId, now, reason]);
  await audit.write(tx, { actorId: actor.staffId, action: "product.unlink", targetType: "supplier_items", targetId: item.item_id, before: { productId: live.product_id }, after: { reason } }, { now });
  return { item: await itemView(tx, item.item_id, actor) };
}

async function itemView(db: Db, itemId: string, actor: { role: string }): Promise<ItemView | null> {
  const r = await db.one<{ business: Business; linked: boolean }>(
    "select si.business, exists (select 1 from ops.item_products ip where ip.item_id = si.item_id and ip.unlinked_at is null) as linked from ops.supplier_items si where si.item_id = $1",
    [itemId],
  );
  const list = await listItems(db, { business: r.business, linked: r.linked, limit: LIST_MAX }, actor);
  return list.items.find((i) => i.itemId === itemId) ?? null;
}

// ── An assistant's proposals ───────────────────────────────

export interface ProposalInput {
  itemId?: unknown;
  productId?: unknown;
  newProduct?: unknown;
  unitsPerPack?: unknown;
  note?: unknown;
}

/** An assistant proposes a link for an item not linked yet: to a product on the list, or to a new one by name. Replaces its earlier pending one. */
export async function proposeLink(tx: Tx, input: ProposalInput, key: KeyActor, now: Date): Promise<{ proposalId: string; replaced: string | null }> {
  const item = await itemRow(tx, idOf(input.itemId, ITEM_ID, "item"));
  const linked = await tx.maybeOne<{ link_id: string }>("select link_id from ops.item_products where item_id = $1 and unlinked_at is null", [item.item_id]);
  if (linked !== null) throw refuse("That item is linked to a product already: a person changes a link.");
  const units = unitsOf(input.unitsPerPack);
  const note = notesOf(input.note);
  let productId: string | null = null;
  let newName: string | null = null;
  let newUnit: Unit | null = null;
  const np = typeof input.newProduct === "object" && input.newProduct !== null ? (input.newProduct as Record<string, unknown>) : null;
  if ((input.productId !== undefined && input.productId !== null) === (np !== null)) throw refuse("Give either product_id (a product on the list) or new_product (a name and a unit), not both.");
  if (np === null) {
    const p = await productRow(tx, idOf(input.productId, PRODUCT_ID, "product"));
    if (!p.active) throw refuse(`${p.name} is no longer active.`);
    if (p.business !== item.business) throw refuse("That product belongs to the other store.");
    productId = p.product_id;
  } else {
    const named = nameOf(np["name"]);
    newUnit = unitOf(np["unit"]);
    const taken = await tx.maybeOne<{ product_id: string; name: string }>("select product_id, name from ops.products where business = $1 and name_key = $2 and active", [item.business, named.key]);
    if (taken !== null) throw refuse(`${taken.name} is on the list already: propose it by its product_id (${taken.product_id}).`);
    newName = named.name;
  }
  const old = await tx.maybeOne<{ proposal_id: string }>("select proposal_id from ops.product_link_proposals where item_id = $1 and status = 'pending' for update", [item.item_id]);
  if (old !== null) {
    await tx.query("update ops.product_link_proposals set status = 'replaced', decided_by = $2, decided_at = $3, decided_reason = $4 where proposal_id = $1", [
      old.proposal_id,
      key.staffId,
      now,
      "replaced by a newer proposal",
    ]);
  }
  const id = newId("pp");
  await tx.query(
    "insert into ops.product_link_proposals (proposal_id, item_id, product_id, new_name, new_unit, units_per_pack, note, key_id, staff_id, proposed_at) values ($1, $2, $3, $4, $5, $6::numeric, $7, $8, $9, $10)",
    [id, item.item_id, productId, newName, newUnit, thousandthsText(units), note, key.keyId, key.staffId, now],
  );
  return { proposalId: id, replaced: old?.proposal_id ?? null };
}

/** Admin or manager: approve an assistant's proposal (the units may be corrected) or reject it. Approving a new product makes it. */
export async function decideProposal(tx: Tx, input: { proposalId?: unknown; approve?: unknown; unitsPerPack?: unknown; reason?: unknown }, actor: Actor, now: Date): Promise<{ status: "approved" | "rejected"; item: ItemView | null; productId: string | null }> {
  mayUse(actor);
  const id = idOf(input.proposalId, PROPOSAL_ID, "proposal");
  const p = await tx.maybeOne<{ item_id: string; product_id: string | null; new_name: string | null; new_unit: Unit | null; units: string; status: string }>(
    "select item_id, product_id, new_name, new_unit, units_per_pack::text as units, status from ops.product_link_proposals where proposal_id = $1 for update",
    [id],
  );
  if (p === null) throw refuse("No such proposal.");
  if (p.status !== "pending") throw refuse(`That proposal was ${p.status} already.`);
  const reason = reasonOf(input.reason, false);
  if (input.approve !== true) {
    await tx.query("update ops.product_link_proposals set status = 'rejected', decided_by = $2, decided_at = $3, decided_reason = $4 where proposal_id = $1", [id, actor.staffId, now, reason]);
    await audit.write(tx, { actorId: actor.staffId, action: "product.proposal_reject", targetType: "product_link_proposals", targetId: id, after: { reason } }, { now });
    return { status: "rejected", item: await itemView(tx, p.item_id, actor), productId: null };
  }
  const item = await itemRow(tx, p.item_id);
  const units = input.unitsPerPack === undefined || input.unitsPerPack === null || input.unitsPerPack === "" ? (parseQuantity(p.units) as number) : unitsOf(input.unitsPerPack);
  let product: ProductRow;
  if (p.product_id !== null) product = await productRow(tx, p.product_id);
  else {
    const named = nameOf(p.new_name);
    const existing = await tx.maybeOne<{ product_id: string }>("select product_id from ops.products where business = $1 and name_key = $2 and active", [item.business, named.key]);
    product = existing !== null ? await productRow(tx, existing.product_id) : await productRow(tx, (await createProduct(tx, { business: item.business, name: named.name, unit: p.new_unit }, actor, now)).id);
  }
  await link(tx, item, product, units, actor, now, { source: "assistant", proposalId: id });
  await tx.query("update ops.product_link_proposals set status = 'approved', decided_by = $2, decided_at = $3, decided_reason = $4 where proposal_id = $1", [id, actor.staffId, now, reason]);
  await audit.write(tx, { actorId: actor.staffId, action: "product.proposal_approve", targetType: "product_link_proposals", targetId: id, after: { productId: product.product_id, unitsPerPack: thousandthsText(units) } }, { now });
  return { status: "approved", item: await itemView(tx, item.item_id, actor), productId: product.product_id };
}

// ── Checking a price ───────────────────────────────────────

export interface CheckResult {
  lookupId: string;
  product: { id: string; name: string; unit: Unit; business: Business };
  shelf: { price: string; units: string; perUnit: string };
  verdict: Verdict;
  /** Per unit, the shelf against the last price paid: how much and which way, and the percent (one decimal). */
  difference: { perUnit: string; percent: string; direction: "below" | "above" | "same" } | null;
  /** The same difference for the whole pack on the shelf, in money. */
  perPack: string | null;
  benchmark: Benchmark | null;
  thresholdPercent: string;
  words: string;
}

const VERDICT_WORDS: Readonly<Record<Verdict, string>> = { good_buy: "GOOD BUY", neutral: "NEUTRAL", skip: "SKIP", no_history: "NO PRICE ON RECORD" };

/** Per unit words: "10¢ a can" under a dollar, "$1.25 a can" above. */
function amountWords(perUnit: bigint, unit: Unit): string {
  const cents = divHalfUp(perUnit, 100n);
  return perUnit < 10000n ? `${cents}¢ a ${unit}` : `$${ttText(perUnit)} a ${unit}`;
}

/**
 * A shelf price checked against the product's last price paid, per unit, and kept with its verdict. `price`
 * is the shelf price of the pack on the shelf, `units` how many of the product's units it holds (default 1).
 */
export async function checkPrice(
  tx: Tx,
  input: { productId?: unknown; price?: unknown; units?: unknown },
  who: { staffId: string; role: string; abilities?: readonly string[]; via: "app" | "assistant"; keyId: string | null },
  config: Config,
  now: Date,
): Promise<CheckResult> {
  mayUse(who);
  const p = await productRow(tx, idOf(input.productId, PRODUCT_ID, "product"));
  if (!p.active) throw refuse(`${p.name} is no longer active.`);
  const cents = parseMoney(input.price);
  if (cents === null || cents <= 0) throw refuse("Type the shelf price, such as 30.00.");
  const units = input.units === undefined || input.units === null || input.units === "" ? 1000 : unitsOf(input.units);
  const shelf = shelfPerUnit(cents, units);
  if (shelf <= 0n) throw refuse("That price is too small for that many units.");
  const costs = await costsOf(tx, p.product_id, HISTORY_MAX);
  const bench = benchmarkOf(costs, formatDate(now), config);
  const hundredths = verdictHundredths(config);
  const frac = String(hundredths % 100).padStart(2, "0").replace(/0+$/, "");
  const thresholdPercent = `${Math.floor(hundredths / 100)}${frac === "" ? "" : `.${frac}`}`;
  let verdict: Verdict = "no_history";
  let difference: CheckResult["difference"] = null;
  let perPack: string | null = null;
  let words = `${VERDICT_WORDS.no_history}: ${p.name} has no purchase linked to it yet, so there is nothing to compare with.`;
  if (bench !== null) {
    const b = tt(bench.last.perUnit);
    verdict = verdictOf(shelf, b, hundredths);
    const diff = shelf > b ? shelf - b : b - shelf;
    const direction = shelf === b ? "same" : shelf < b ? "below" : "above";
    const pct = percentTenths(shelf, b);
    difference = { perUnit: ttText(diff), percent: tenthsText(pct), direction };
    perPack = ttText(divHalfUp(diff * BigInt(units), 1000n * 100n) * 100n);
    const how = direction === "same" ? "the same as the last price paid" : `${amountWords(diff, p.unit)} (${wholePercent(pct)}%) ${direction} the last price paid`;
    words = `${VERDICT_WORDS[verdict]}: ${how}, ${bench.last.date} from ${bench.last.supplier}.${bench.caution === null ? "" : ` Note: ${bench.caution}.`}`;
  }
  const lookupId = newId("lk");
  await tx.query(
    "insert into ops.price_lookups (lookup_id, product_id, staff_id, via, key_id, shelf_price, units, shelf_unit, benchmark_unit, verdict, looked_at) values ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10, $11)",
    [lookupId, p.product_id, who.staffId, who.via, who.keyId, centsText(cents), thousandthsText(units), ttText4(shelf), bench === null ? null : ttText4(tt(bench.last.perUnit)), verdict, now],
  );
  return {
    lookupId,
    product: { id: p.product_id, name: p.name, unit: p.unit, business: p.business },
    shelf: { price: centsText(cents), units: thousandthsText(units), perUnit: ttText(shelf) },
    verdict,
    difference,
    perPack,
    benchmark: bench,
    thresholdPercent,
    words,
  };
}
/** Ten-thousandths as a numeric(14,4) literal. */
const ttText4 = (v: bigint): string => `${v / 10000n}.${String(v % 10000n).padStart(4, "0")}`;

/** What was decided after a check: bought or skipped (once; a second answer replaces the first). */
export async function setOutcome(tx: Tx, input: { lookupId?: unknown; outcome?: unknown }, actor: Actor, now: Date): Promise<{ lookupId: string; outcome: "bought" | "skipped" }> {
  mayUse(actor);
  const id = idOf(input.lookupId, LOOKUP_ID, "price check");
  const outcome = input.outcome === "bought" || input.outcome === "skipped" ? input.outcome : null;
  if (outcome === null) throw refuse("The outcome is bought or skipped.");
  const r = await tx.maybeOne<{ staff_id: string }>("select staff_id from ops.price_lookups where lookup_id = $1", [id]);
  if (r === null) throw refuse("No such price check.");
  await tx.query("update ops.price_lookups set outcome = $2, outcome_at = $3 where lookup_id = $1", [id, outcome, now]);
  return { lookupId: id, outcome };
}
