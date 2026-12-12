// Per-person access (card B3; docs/plans/2026-12-access-per-person.md; the owner's answers, Dec 12): read who
// holds which ticks, change a person's ticks, change a person's label, and add or change a label.
//
// The rails, each refused in words and nothing written:
//   - you give or take away only abilities you hold;
//   - you change a person only if they hold nothing you lack (the "whom you act on" rule, answer 4);
//   - you never take away your own Access;
//   - at least one active person always holds Access, Settings and Staff (rates, PINs, roles);
//   - a reason (3 to 300 characters) with every change.
// A tick is taken away by marking its row, never by deleting it; every change is one audit row. A person never
// ticked (no tick row: put straight into the database) holds their role's day-one ticks; the first change writes
// those down (from the system) before it changes anything, so the history reads straight.
import { ABILITIES, ABILITY_IDS, abilitiesFrom } from "../auth/abilities";
import type { Role } from "../auth/types";
import { actAs } from "../db/actor";
import type { Db } from "../db/client";
import * as audit from "../lib/audit";

/** At least one active person must always hold each of these. */
export const KEPT_BY_SOMEONE: readonly string[] = Object.freeze(["access", "settings", "staff.admin"]);

export interface Actor {
  staffId: string;
  role: Role;
  abilities?: readonly string[];
}

interface PersonRow {
  staff_id: string;
  name: string;
  active: boolean;
  role: Role;
  access_label: string | null;
  abilities: string[] | null;
  tick_rows: number;
}

export interface Person {
  staffId: string;
  name: string;
  active: boolean;
  label: string | null;
  abilities: string[];
  /** Whether the person has tick rows of their own (false: never ticked, so their role's day-one ticks). */
  ticked: boolean;
}

export interface Label {
  labelId: string;
  name: string;
  builtIn: boolean;
  abilities: string[];
}

const PEOPLE_SQL = `select s.staff_id, s.name, s.active, s.role, s.access_label,
       (select array_agg(a.ability order by a.ability) filter (where a.revoked_at is null) from ops.staff_access a where a.staff_id = s.staff_id) as abilities,
       (select count(*)::int from ops.staff_access a where a.staff_id = s.staff_id) as tick_rows
  from ops.staff s`;

const personOf = (r: PersonRow): Person => ({
  staffId: r.staff_id.trim(),
  name: r.name.trim(),
  active: r.active === true,
  label: r.access_label,
  abilities: [...abilitiesFrom(r.role, r.abilities, r.tick_rows)],
  ticked: r.tick_rows > 0,
});

async function people(db: Db): Promise<Person[]> {
  return (await db.query<PersonRow>(`${PEOPLE_SQL} order by s.name, s.staff_id`)).map(personOf);
}

async function person(db: Db, staffId: unknown): Promise<Person & { role: Role }> {
  if (typeof staffId !== "string" || staffId.trim() === "") throw new Error("Choose a person.");
  const r = await db.maybeOne<PersonRow>(`${PEOPLE_SQL} where s.staff_id = $1`, [staffId.trim()]);
  if (r === null) throw new Error("No such person: " + staffId);
  return { ...personOf(r), role: r.role };
}

async function labels(db: Db): Promise<Label[]> {
  return (await db.query<{ label_id: string; name: string; built_in: boolean; abilities: string[] }>(
    "select label_id, name, built_in, abilities from ops.access_labels order by built_in desc, name",
  )).map((l) => ({ labelId: l.label_id, name: l.name, builtIn: l.built_in, abilities: [...l.abilities].sort() }));
}

const held = (actor: Actor): readonly string[] => actor.abilities ?? abilitiesFrom(actor.role, null, 0);
const nameOf = (id: string): string => ABILITIES.find((a) => a.id === id)?.label ?? id;

function reasonOf(v: unknown): string {
  const r = typeof v === "string" ? v.trim() : "";
  if (r.length < 3 || r.length > 300) throw new Error("Say why: 3 to 300 characters.");
  return r;
}

function abilityList(v: unknown): string[] {
  if (!Array.isArray(v)) throw new Error("abilities must be a list.");
  const out = [...new Set(v.map((x) => (typeof x === "string" ? x.trim() : "")))];
  const unknown = out.filter((x) => !ABILITY_IDS.includes(x));
  if (unknown.length) throw new Error("Unknown ability: " + unknown.join(", "));
  return out.sort();
}

/** The "whom you act on" rule: the person holds nothing the actor lacks. */
function mayActOn(actor: Actor, target: { abilities: readonly string[] }): string[] {
  const mine = held(actor);
  return target.abilities.filter((a) => !mine.includes(a));
}

/** Everything the Access screen shows: the abilities by group, the labels, everyone with their ticks, and what the viewer may change. */
export async function view(db: Db, actor: Actor): Promise<{ abilities: Array<{ id: string; group: string; label: string }>; labels: Label[]; people: Array<Person & { mayChange: boolean }>; mine: string[] }> {
  const all = await people(db);
  return {
    abilities: ABILITIES.map((a) => ({ id: a.id, group: a.group, label: a.label })),
    labels: await labels(db),
    people: all.map((p) => ({ ...p, mayChange: mayActOn(actor, p).length === 0 })),
    mine: [...held(actor)].sort(),
  };
}

/** Write a never-ticked person's day-one ticks down, from the system, so the change that follows reads straight. */
async function writeDayOne(db: Db, p: Person, now: Date): Promise<void> {
  if (p.ticked) return;
  for (const a of p.abilities) {
    await db.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at, grant_reason) values ($1, $2, 'SYSTEM', $3, 'Day one: the ticks of their role')", [p.staffId, a, now]);
  }
}

async function checkKept(db: Db): Promise<void> {
  const active = (await people(db)).filter((p) => p.active);
  const lost = KEPT_BY_SOMEONE.filter((a) => !active.some((p) => p.abilities.includes(a)));
  if (lost.length) throw new Error(`Nobody would hold ${lost.map(nameOf).join(", ")}: at least one active person must. Give it to someone else first.`);
}

/**
 * Set a person's ticks to exactly `abilities`. Answers the person as they now stand and what changed.
 */
export async function setTicks(
  db: Db,
  actor: Actor,
  input: { staffId: unknown; abilities: unknown; reason: unknown },
  now: Date,
): Promise<{ person: Person; added: string[]; removed: string[] }> {
  const p = await person(db, input.staffId);
  const wanted = abilityList(input.abilities);
  const reason = reasonOf(input.reason);
  const theirs = mayActOn(actor, p);
  if (theirs.length) throw new Error(`${p.name} holds what you do not (${theirs.map(nameOf).join(", ")}): only someone who holds it can change ${p.name}'s ticks.`);
  const added = wanted.filter((a) => !p.abilities.includes(a));
  const removed = p.abilities.filter((a) => !wanted.includes(a));
  const notMine = [...added, ...removed].filter((a) => !held(actor).includes(a));
  if (notMine.length) throw new Error(`You can give or take away only what you hold: ${notMine.map(nameOf).join(", ")}.`);
  if (p.staffId === actor.staffId && removed.includes("access")) throw new Error("You cannot take away your own Access: ask another person who holds it.");
  if (added.length === 0 && removed.length === 0) return { person: p, added, removed };

  await writeDayOne(db, p, now);
  for (const a of removed) {
    await db.query(
      "update ops.staff_access set revoked_by = $3, revoked_at = $4, revoke_reason = $5 where staff_id = $1 and ability = $2 and revoked_at is null",
      [p.staffId, a, actor.staffId, now, reason],
    );
  }
  for (const a of added) {
    await db.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at, grant_reason) values ($1, $2, $3, $4, $5)", [p.staffId, a, actor.staffId, now, reason]);
  }
  await checkKept(db);
  await audit.write(db, { actorId: actor.staffId, action: "access.change", targetType: "staff", targetId: p.staffId, before: { abilities: p.abilities }, after: { abilities: wanted }, details: JSON.stringify({ reason, added, removed }) }, { now });
  return { person: (await person(db, p.staffId)) as Person, added, removed };
}

/**
 * Give a person a label (the owner's answer 7). With `applyTicks`, their ticks become the label's (answer 5:
 * offered, never done silently), under the same rails.
 */
export async function setLabel(
  db: Db,
  actor: Actor,
  input: { staffId: unknown; labelId: unknown; applyTicks: unknown; reason: unknown },
  now: Date,
): Promise<{ person: Person; added: string[]; removed: string[] }> {
  const p = await person(db, input.staffId);
  const reason = reasonOf(input.reason);
  const label = (await labels(db)).find((l) => l.labelId === input.labelId);
  if (!label) throw new Error("No such label.");
  const theirs = mayActOn(actor, p);
  if (theirs.length) throw new Error(`${p.name} holds what you do not (${theirs.map(nameOf).join(", ")}): only someone who holds it can change ${p.name}'s label.`);
  let added: string[] = [];
  let removed: string[] = [];
  if (input.applyTicks === true) ({ added, removed } = await setTicks(db, actor, { staffId: p.staffId, abilities: label.abilities, reason }, now));
  if (p.label !== label.labelId) {
    await actAs(db, actor.staffId);
    await db.query("update ops.staff set access_label = $2 where staff_id = $1", [p.staffId, label.labelId]);
    await audit.write(db, { actorId: actor.staffId, action: "access.label", targetType: "staff", targetId: p.staffId, before: { label: p.label }, after: { label: label.labelId }, details: JSON.stringify({ reason, ticksApplied: input.applyTicks === true }) }, { now });
  }
  return { person: (await person(db, p.staffId)) as Person, added, removed };
}

const slug = (name: string): string => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

/**
 * Add a label (no `labelId`) or change one: its name (not a built-in's) and its preset ticks. Only ticks you
 * hold can be in a preset you write. Labels are never deleted.
 */
export async function saveLabel(
  db: Db,
  actor: Actor,
  input: { labelId?: unknown; name: unknown; abilities: unknown; reason: unknown },
  now: Date,
): Promise<Label> {
  const reason = reasonOf(input.reason);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 40) throw new Error("A label's name is 2 to 40 characters.");
  const abilities = abilityList(input.abilities);
  const all = await labels(db);
  const existing = input.labelId === undefined || input.labelId === null || input.labelId === "" ? null : all.find((l) => l.labelId === input.labelId);
  if (input.labelId && !existing) throw new Error("No such label.");
  const before = existing ? existing.abilities : [];
  const changedTicks = [...abilities.filter((a) => !before.includes(a)), ...before.filter((a) => !abilities.includes(a))];
  const notMine = changedTicks.filter((a) => !held(actor).includes(a));
  if (notMine.length) throw new Error(`A label can be given or lose only ticks you hold: ${notMine.map(nameOf).join(", ")}.`);
  if (all.some((l) => l.name.toLowerCase() === name.toLowerCase() && l.labelId !== existing?.labelId)) throw new Error(`There is already a label called ${name}.`);
  if (!existing) {
    let id = slug(name);
    if (!/^[a-z]/.test(id)) id = "l_" + id;
    if (id.length < 2) throw new Error("Choose a name with letters in it.");
    if (all.some((l) => l.labelId === id)) id = `${id.slice(0, 36)}_${all.length + 1}`;
    await db.query("insert into ops.access_labels (label_id, name, built_in, abilities, created_by, created_at) values ($1, $2, false, $3, $4, $5)", [id, name, abilities, actor.staffId, now]);
    await audit.write(db, { actorId: actor.staffId, action: "access.label_add", targetType: "access_label", targetId: id, after: { name, abilities }, details: JSON.stringify({ reason }) }, { now });
    return { labelId: id, name, builtIn: false, abilities };
  }
  if (existing.builtIn && name !== existing.name) throw new Error(`${existing.name} is one of the four built-in labels: its name stays. Its ticks can change.`);
  await db.query("update ops.access_labels set name = $2, abilities = $3 where label_id = $1", [existing.labelId, name, abilities]);
  await audit.write(db, { actorId: actor.staffId, action: "access.label_change", targetType: "access_label", targetId: existing.labelId, before: { name: existing.name, abilities: existing.abilities }, after: { name, abilities }, details: JSON.stringify({ reason }) }, { now });
  return { ...existing, name, abilities };
}

/**
 * A person just added (staff-admin create): their label is their role, and they get that label's ticks from the
 * person who added them. Called in the same transaction as the insert.
 */
export async function giveNewPerson(db: Db, staffId: string, role: Role, byStaffId: string, now: Date): Promise<void> {
  const label = await db.maybeOne<{ abilities: string[] }>("select abilities from ops.access_labels where label_id = $1", [role]);
  await actAs(db, byStaffId);
  await db.query("update ops.staff set access_label = $2 where staff_id = $1", [staffId, role]);
  for (const a of label?.abilities ?? []) {
    await db.query("insert into ops.staff_access (staff_id, ability, granted_by, granted_at, grant_reason) values ($1, $2, $3, $4, 'New person: the ticks of their label')", [staffId, a, byStaffId, now]);
  }
}

/** A role changed on the Staff screen: a label that was the old role becomes the new one (a label of the admin's own stays). */
export async function labelFollowsRole(db: Db, staffId: string, from: string, to: string, byStaffId: string): Promise<void> {
  await actAs(db, byStaffId);
  await db.query("update ops.staff set access_label = $3 where staff_id = $1 and access_label = $2", [staffId, from, to]);
}
