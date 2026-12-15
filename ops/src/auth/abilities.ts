// Per-person access (docs/plans/2026-12-access-per-person.md, card A1): what a person may do, as abilities an
// admin ticks per person; the role (admin, manager, payroll admin, employee) becomes a label.
//
// This card only states the list, who holds each ability on day one, and (in ops/contracts/rpc-access.json) which
// ability each call needs. Nothing reads it to decide anything yet: test/abilities.test.ts proves that on day one
// the map gives exactly the answers the role lists give today, so the router can switch over (card B1) with no
// change for anyone. Everything a person does for themselves (their own shift, the schedule, My Pay, their own
// cash, sending a receipt, My deliveries) needs no ability, as it needs no role today.
import { FORBIDDEN_PREFIX, NOT_LOGGED_IN, type Role, type Session } from "./types";

export interface Ability {
  /** Stable id, stored per person: never renamed or reused (like a column). */
  readonly id: string;
  /** The heading it sits under on the Access screen. */
  readonly group: string;
  /** What the tick lets a person do, in the owner's words. */
  readonly label: string;
  /** The roles that hold it on day one: today's answer. */
  readonly dayOne: readonly Role[];
}

const A = (id: string, group: string, label: string, dayOne: readonly Role[]): Ability => Object.freeze({ id, group, label, dayOne: Object.freeze([...dayOne]) });
const AMP: readonly Role[] = ["admin", "manager", "payroll_admin"];
const AM: readonly Role[] = ["admin", "manager"];
const AP: readonly Role[] = ["admin", "payroll_admin"];
const ADMIN: readonly Role[] = ["admin"];

export const ABILITIES: readonly Ability[] = Object.freeze([
  A("sales.view", "Sales and reconcile", "See sales and download the files", AMP),
  A("reconcile", "Sales and reconcile", "Reconcile days, and check WhatsApp", AMP),
  A("tills.others", "Tills and hours", "Close or correct someone else's till", AM),
  A("schedule.manage", "Tills and hours", "Change the schedule, correct days, enter a missed shift", AM),
  A("hours.edit_times", "Tills and hours", "Edit clock times", ADMIN),
  A("cash.everyone", "Tills and hours", "See everyone's cash", ADMIN),
  A("pay", "Pay", "See and pay everyone's wages and bonuses, undo a payment", AP),
  A("bonus.create", "Pay", "Create a bonus by hand", ADMIN),
  A("commissions", "Pay", "Commission rules and runs, recalculate a week", AP),
  A("receipts.view", "Purchases", "See receipts, purchases and costs", AMP),
  A("receipts.change", "Purchases", "Add, confirm, correct and void receipts and purchases", AM),
  A("businesses", "Purchases", "Edit the businesses, their signs, and earlier costs", ADMIN),
  A("prices", "Purchases", "Check a price and link supplier items to products", AM),
  A("deliveries", "Deliveries", "See the day's deliveries and mark them", AM),
  A("staff.manage", "People", "Staff list, add an employee, allow sign-in", AM),
  A("staff.admin", "People", "Rates, PINs and roles; the staff change log", ADMIN),
  A("access", "People", "Access: tick what each person may do", ADMIN),
  A("settings", "Settings", "Settings, the till link, the report link, backups", ADMIN),
  A("assistants", "Settings", "Assistant keys", ADMIN),
  A("audit", "Settings", "Audit log", ADMIN),
]);

export const ABILITY_IDS: readonly string[] = Object.freeze(ABILITIES.map((a) => a.id));

const BY_ID: ReadonlyMap<string, Ability> = new Map(ABILITIES.map((a) => [a.id, a] as const));

/** The roles that hold `id` on day one (empty for an unknown id). */
export function holdersOf(id: string): readonly Role[] {
  return BY_ID.get(id)?.dayOne ?? [];
}

/** Each role's abilities on day one: what the migration gives each person from their role. */
export const DAY_ONE: Readonly<Record<Role, readonly string[]>> = Object.freeze({
  admin: ABILITY_IDS.filter((id) => holdersOf(id).includes("admin")),
  manager: ABILITY_IDS.filter((id) => holdersOf(id).includes("manager")),
  payroll_admin: ABILITY_IDS.filter((id) => holdersOf(id).includes("payroll_admin")),
  employee: ABILITY_IDS.filter((id) => holdersOf(id).includes("employee")),
});

/**
 * Abilities no call needs at the router: they are checked inside the code, where.
 */
export const INSIDE_ONLY: Readonly<Record<string, string>> = Object.freeze({
  "cash.everyone": "rpc/handlers/cash-handling.ts: everyone's cash goes to an admin or the person named in cash_manager_staff_id (that setting becomes this tick)",
});

/**
 * Calls whose code allows fewer roles than their contract lists: the map follows the code (what a person
 * gets today), and says why.
 */
export const NARROWED_IN_CODE: Readonly<Record<string, { roles: readonly Role[]; reason: string }>> = Object.freeze({
  rpcGetCommissionRuns: { roles: AP, reason: "card R5: the handler refuses a manager (commissions hidden from a manager), though the old contract lists one" },
  rpcGetCommissionRules: { roles: AP, reason: "card R5: the handler refuses a manager (commissions hidden from a manager), though the old contract lists one" },
});

/**
 * Whether the person may do what `ability` covers: their standing ticks, or (a session built without them) their
 * role's day-one ticks. The one question every check asks (cards B1, B2).
 */
export function can(session: { readonly role: string; readonly abilities?: readonly string[] | undefined }, ability: string): boolean {
  const held = session.abilities ?? DAY_ONE[session.role as Role] ?? [];
  return held.includes(ability);
}

/** A person's ticks from their tick rows: the standing ones, or their role's day-one ticks when they have no tick row at all. */
export function abilitiesFrom(role: Role, standing: readonly string[] | null, tickRows: number): readonly string[] {
  if (tickRows > 0) return [...(standing ?? [])].sort();
  return [...(DAY_ONE[role] ?? [])].sort();
}

/** The words of an ability, as the Access screen shows them. */
export const abilityLabel = (id: string): string => BY_ID.get(id)?.label ?? id;

/**
 * Refuse unless the person holds `ability` (card B2: the one check inside the code). When their role never held
 * it on day one, today's words ("FORBIDDEN: requires admin or manager, got employee"), so the old app's answers
 * do not change; when it did and the tick was taken away, words that name the tick.
 */
export function requireAbility(session: Session | null | undefined, ability: string): Session {
  if (!session) throw new Error(NOT_LOGGED_IN);
  if (can(session, ability)) return session;
  const holders = holdersOf(ability);
  if (!holders.includes(session.role)) throw new Error(`${FORBIDDEN_PREFIX}: requires ${holders.join(" or ")}, got ${session.role}`);
  throw new Error(`${FORBIDDEN_PREFIX}: ${session.name} does not hold "${abilityLabel(ability)}" (an admin gives it on the Access screen).`);
}

/** "Whom you act on" (the owner's answer 4): the person acted on holds nothing the actor lacks. Answers what they hold that the actor does not. */
export function holdsMoreThan(actor: { readonly role: string; readonly abilities?: readonly string[] | undefined }, target: readonly string[]): string[] {
  return target.filter((a) => !can(actor, a));
}
