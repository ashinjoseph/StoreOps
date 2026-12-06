-- R9: the database keeps its own record of every change to a person's role, pay rate, PIN, on/off switch and
-- tills (docs/adr/0039-the-app-role-may-update-only-the-columns-it-updates.md, "Changed (Dec 6, the owner)").
--
-- Migration 0022 could not lock ops.staff's role, hourly_rate, active and pin_hash: the Staff screen changes
-- them. So someone holding the app's database login (or the owner's) could make anyone an admin, change a
-- rate or set a PIN hash, and nothing recorded it: the audit log is written by the app's code. From here a
-- trigger writes one row of ops.staff_change_log for every INSERT of a staff row and every UPDATE that changes
-- role, hourly_rate, active, pin_hash or companies_authorized, whoever runs it. The row holds the database's
-- clock, what changed (old and new role, active, rate and tills; for the PIN only THAT it changed, never a
-- hash), the database role that did it, the transaction id, and who the app said was acting: the app sets
-- the transaction-local setting ops.actor (src/db/actor.ts) before it writes a staff row. A blank actor
-- therefore means "not the app's own code path", and the Audit log screen warns an admin about it.
--
-- Nobody can quietly undo the record: the trigger function is SECURITY DEFINER, owned by ops_owner, with its
-- search_path pinned; ops_app may SELECT the log and nothing else (no INSERT, UPDATE, DELETE or TRUNCATE, and
-- not the identity sequence), so a row exists only because the trigger wrote it. A trigger function cannot be
-- called directly, and firing it needs no EXECUTE right. ENABLE ALWAYS: it fires even under
-- session_replication_role = replica. Only the table's owner (ops_owner) or a superuser can disable it or
-- touch the log: the honest limit, stated in docs/architecture/security.md.
--
-- Idempotent: create if not exists / create or replace, revoke-then-grant. Valid on Postgres 16 and 17,
-- needs no superuser (ops_owner owns ops.staff and creates the function), and applied to a database that
-- already holds staff rows it writes nothing for them (the log starts when the trigger does).

create table if not exists ops.staff_change_log (
  change_id            bigint generated always as identity primary key,
  changed_at           timestamptz not null default clock_timestamp(),  -- the database's clock, never the app's
  staff_id             text not null,                                    -- no FK: the record outlives anything
  operation            text not null check (operation in ('insert', 'update')),
  fields               text[] not null,                                  -- of role, hourly_rate, active, companies_authorized, pin
  role_before          text,
  role_after           text,
  active_before        boolean,
  active_after         boolean,
  hourly_rate_before   numeric(10,4),
  hourly_rate_after    numeric(10,4),
  companies_before     text,
  companies_after      text,
  pin_changed          boolean not null,                                 -- THAT the PIN changed; never the hash
  db_session_user      text not null,                                    -- the login that connected
  db_current_user      text not null,                                    -- the role it acted as (SET ROLE), else the login
  txid                 bigint not null,
  actor                text                                              -- ops.actor as the app set it; NULL: nothing said
);
create index if not exists staff_change_log_staff_idx on ops.staff_change_log (staff_id, change_id);
create index if not exists staff_change_log_outside_idx on ops.staff_change_log (changed_at) where actor is null;

create or replace function ops.staff_change_log_write() returns trigger
  language plpgsql
  security definer
  set search_path = pg_catalog, pg_temp
as $fn$
declare
  changed text[] := '{}';
  pin_now boolean;
begin
  if tg_op = 'INSERT' then
    pin_now := new.pin_hash is not null and new.pin_hash <> '';
    changed := array['role', 'active']::text[];
    if new.hourly_rate is not null then changed := changed || 'hourly_rate'::text; end if;
    if new.companies_authorized is not null then changed := changed || 'companies_authorized'::text; end if;
    if pin_now then changed := changed || 'pin'::text; end if;
  else
    if new.role is distinct from old.role then changed := changed || 'role'::text; end if;
    if new.active is distinct from old.active then changed := changed || 'active'::text; end if;
    if new.hourly_rate is distinct from old.hourly_rate then changed := changed || 'hourly_rate'::text; end if;
    if new.companies_authorized is distinct from old.companies_authorized then changed := changed || 'companies_authorized'::text; end if;
    pin_now := new.pin_hash is distinct from old.pin_hash;
    if pin_now then changed := changed || 'pin'::text; end if;
    if cardinality(changed) = 0 then
      return null;  -- a name, a note, an email: not watched
    end if;
  end if;

  insert into ops.staff_change_log (
    changed_at, staff_id, operation, fields,
    role_before, role_after, active_before, active_after,
    hourly_rate_before, hourly_rate_after, companies_before, companies_after,
    pin_changed, db_session_user, db_current_user, txid, actor)
  values (
    clock_timestamp(), new.staff_id, lower(tg_op), changed,
    case when tg_op = 'UPDATE' then old.role end, new.role,
    case when tg_op = 'UPDATE' then old.active end, new.active,
    case when tg_op = 'UPDATE' then old.hourly_rate end, new.hourly_rate,
    case when tg_op = 'UPDATE' then old.companies_authorized end, new.companies_authorized,
    pin_now, session_user::text,
    -- Inside a SECURITY DEFINER function current_user is the owner; the setting "role" still holds what the
    -- session SET ROLE to ('none' when it did not).
    coalesce(nullif(current_setting('role'), 'none'), session_user::text),
    txid_current(), nullif(current_setting('ops.actor', true), ''));
  return null;
end
$fn$;
revoke all on function ops.staff_change_log_write() from public;

create or replace trigger staff_change_log
  after insert or update on ops.staff
  for each row execute function ops.staff_change_log_write();
alter table ops.staff enable always trigger staff_change_log;

-- roles.sql's default privileges gave ops_app select, insert and update, and usage on the sequence.
revoke all on ops.staff_change_log from ops_app;
grant select on ops.staff_change_log to ops_app;
revoke all on sequence ops.staff_change_log_change_id_seq from ops_app;
