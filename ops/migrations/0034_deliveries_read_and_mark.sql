-- Deliveries are read and marked, not planned (the till side's reply and the owner's decision, Dec 15, 2026;
-- docs/adr/0056-deliveries-are-read-and-marked-not-planned.md).
--
-- The till's frozen 1.2.0 answer (ops/contracts/till-api.v1.yaml, Dec 15) has no items list, order total, ID flag or
-- location. It names a delivery by its order code (unique in the company, never reused), so a delivery read from 1.2.0
-- gets our own delivery_id and is matched on order_number. It gives the customer's name and phone (for the driver,
-- the owner's decision, Dec 15; wiped 7 days after the delivery ended, as before), the time it is expected at the
-- door, whether it is paid, and how many units are in the bag. A state of `accepted` is new; `gone` is ours: an order
-- no longer in the till's list for its day (the shop changed it to a pickup).
-- The marks Operations keeps: the arrival time (the eta_* columns), out for delivery, delivered with what was
-- collected (which also records the photo-ID check: in the till, Delivered means "delivered, ID checked", and the
-- owner decided a mark from here means the same), could not deliver with one of the till's four reasons. Runs and their stops (0029) are no longer
-- written; their rows stay, never deleted.
--
-- Idempotent: add column if not exists, drop not null (a no-op when already dropped), drop-then-add a check,
-- revoke-then-grant.

alter table ops.deliveries alter column items drop not null;
alter table ops.deliveries alter column order_total drop not null;
alter table ops.deliveries alter column id_required drop not null;

alter table ops.deliveries alter column delivery_id set default gen_random_uuid();
create unique index if not exists deliveries_order_number_key on ops.deliveries (order_number);
alter table ops.deliveries drop constraint if exists deliveries_website_state_check;
alter table ops.deliveries add constraint deliveries_website_state_check
  check (website_state in ('waiting', 'accepted', 'out', 'delivered', 'failed', 'cancelled', 'gone'));

alter table ops.deliveries add column if not exists arrival_at timestamptz;          -- the till's expected time at the door
alter table ops.deliveries add column if not exists item_count integer check (item_count is null or item_count >= 0);
alter table ops.deliveries add column if not exists paid boolean;                     -- paid online (null: not given)
alter table ops.deliveries add column if not exists out_by text;                      -- "out for delivery", marked here
alter table ops.deliveries add column if not exists out_at timestamptz;
alter table ops.deliveries add column if not exists collected_amount numeric(12, 2) check (collected_amount is null or collected_amount >= 0);
alter table ops.deliveries add column if not exists collected_method text check (collected_method is null or collected_method in ('none', 'cash', 'card'));
alter table ops.deliveries add column if not exists failed_note text check (failed_note is null or char_length(failed_note) <= 300);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'deliveries_out') then
    alter table ops.deliveries add constraint deliveries_out check ((out_at is null) = (out_by is null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'deliveries_collected') then
    alter table ops.deliveries add constraint deliveries_collected check (
      (collected_method is null) = (collected_amount is null) and (collected_method is null or outcome = 'delivered'));
  end if;
end $$;

-- ── Grants: exactly the columns the app now writes ─────────────
revoke update on ops.deliveries from ops_app;
grant update (website_state, collect_amount, collect_method, postal_code, business_day, last_seen_at, arrival_at, item_count, paid,
              eta_at, eta_set_by, eta_set_at, out_by, out_at, outcome, outcome_by, outcome_at, failed_reason, failed_note, collected_amount, collected_method,
              id_checked_by, id_checked_at)
  on ops.deliveries to ops_app;
revoke update on ops.delivery_customers from ops_app;
grant update (name, phone, address_line, unit, city, note, wiped_at) on ops.delivery_customers to ops_app;
-- Runs are no longer proposed or decided in Operations.
revoke update on ops.delivery_runs from ops_app;
revoke insert on ops.delivery_runs from ops_app;
revoke insert on ops.delivery_run_stops from ops_app;
