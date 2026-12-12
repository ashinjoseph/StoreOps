-- Per-person access (card A2; docs/plans/2026-12-access-per-person.md; the owner, Dec 12): what a person may do
-- becomes a set of ticks an admin chooses per person, and the role becomes a label. The owner's answer 7: each
-- person has a label from a drop-down, the four of today or one the admin adds ("Shift lead", "Driver"); a label
-- is a name and a set of preset ticks.
--
-- Three things, all filled from today's role so that day one is today (nothing reads them yet: the router
-- switches over in card B1):
--   ops.access_labels  the labels, each with its preset ticks; the four built-ins carry their role's day-one
--                      ticks (ops/src/auth/abilities.ts DAY_ONE; test/staff-access-migration.test.ts checks).
--   ops.staff_access   one row per tick given: who gave it, when, why; taken away by marking it, never deleted,
--                      so the table is its own history. One standing tick per person and ability.
--   ops.staff.access_label  appended (rule 2): the person's label, their role on day one. ops.staff.role is left
--                      as it is (the old app's data and the router still read it).
--
-- The app may add a tick or a label; it may not change or delete either yet (no UPDATE granted, and roles.sql
-- grants no DELETE). The card that changes ticks (B3) grants exactly the columns it needs.
--
-- Idempotent: create if not exists, add if not exists, insert only what is missing. A person who already has any
-- tick row (standing or taken away) is never given the day-one ticks again, so a tick an admin took away stays
-- away. Valid on Postgres 16 and 17, needs no superuser.

create table if not exists ops.access_labels (
  label_id    text primary key check (label_id ~ '^[a-z][a-z0-9_]{1,39}$'),
  name        text not null unique check (char_length(name) between 2 and 40),
  built_in    boolean not null default false,
  abilities   text[] not null default '{}',
  created_by  text not null,
  created_at  timestamptz not null
);

create table if not exists ops.staff_access (
  access_id      bigint generated always as identity primary key,
  staff_id       text not null references ops.staff (staff_id),
  ability        text not null check (ability ~ '^[a-z]+(\.[a-z_]+)?$'),
  granted_by     text not null,
  granted_at     timestamptz not null,
  grant_reason   text check (grant_reason is null or char_length(grant_reason) between 3 and 300),
  revoked_by     text,
  revoked_at     timestamptz,
  revoke_reason  text check (revoke_reason is null or char_length(revoke_reason) between 3 and 300),
  constraint staff_access_revoked check ((revoked_at is null) = (revoked_by is null) and (revoke_reason is null or revoked_at is not null))
);
create unique index if not exists staff_access_standing_idx on ops.staff_access (staff_id, ability) where revoked_at is null;
create index if not exists staff_access_staff_idx on ops.staff_access (staff_id);

alter table ops.staff add column if not exists access_label text references ops.access_labels (label_id);

comment on table ops.access_labels is 'Labels a person can carry (the role, for display), each with preset ticks. The four built-ins are today''s roles.';
comment on table ops.staff_access is 'One tick given to one person: who, when, why; taken away by marking it, never deleted.';
comment on column ops.staff.access_label is 'The person''s label (ops.access_labels), for display; their role on day one. The ticks decide.';

-- ── Day one: the four built-in labels, with their role's ticks (ops/src/auth/abilities.ts DAY_ONE) ──
insert into ops.access_labels (label_id, name, built_in, abilities, created_by, created_at) values
  ('admin', 'Admin', true, array['sales.view','reconcile','tills.others','schedule.manage','hours.edit_times','cash.everyone','pay','bonus.create','commissions','receipts.view','receipts.change','businesses','prices','deliveries','staff.manage','staff.admin','access','settings','assistants','audit'], 'SYSTEM', now()),
  ('manager', 'Manager', true, array['sales.view','reconcile','tills.others','schedule.manage','receipts.view','receipts.change','prices','deliveries','staff.manage'], 'SYSTEM', now()),
  ('payroll_admin', 'Payroll admin', true, array['sales.view','reconcile','pay','commissions','receipts.view'], 'SYSTEM', now()),
  ('employee', 'Employee', true, array[]::text[], 'SYSTEM', now())
on conflict (label_id) do nothing;

-- ── Day one: each person's label is their role ──
update ops.staff set access_label = role where access_label is null;

-- ── Day one: each person's ticks are their role's; never twice, never back after one was taken away ──
insert into ops.staff_access (staff_id, ability, granted_by, granted_at, grant_reason)
select s.staff_id, a.ability, 'SYSTEM', now(), 'Day one: the ticks of their role'
from ops.staff s
join ops.access_labels l on l.label_id = s.role
cross join lateral unnest(l.abilities) as a(ability)
where not exists (select 1 from ops.staff_access x where x.staff_id = s.staff_id);

-- ── Grants: the exceptions to roles.sql's defaults ───────────
revoke update on ops.access_labels from ops_app;
revoke update on ops.staff_access from ops_app;
