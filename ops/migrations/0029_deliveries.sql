-- Deliveries and the driver's run (card P5-07; docs/plans/2026-11-delivery-runs-spec.md;
-- docs/adr/0052-deliveries-are-copied-planned-by-an-assistant-and-approved.md).
--
-- The website's delivery orders are copied in from its API (the draft GET /deliveries), with the customer's
-- details in a table of their own so they can be wiped: 7 days after the delivery is done (the owner, Dec 12),
-- the name, phone, address and note are blanked and only the order, the postal code and the outcome stay.
-- A RUN is a plan for one driver on one day: an ordered list of stops. An assistant (or a person) proposes it;
-- a manager, an admin or the run's own driver approves or rejects it. The driver then records an ETA, the ID
-- check and the outcome on each stop. Operations-only tables: no Sheet tab feeds them and the cutover tools
-- neither load nor compare them. Nothing here is ever deleted.
--
-- Idempotent: create if not exists, revoke-then-grant. Valid on Postgres 16 and 17, needs no superuser.

create table if not exists ops.deliveries (
  delivery_id       uuid primary key,                          -- the website's id
  till_store_id     uuid not null,
  order_number      text not null check (order_number <> ''),
  business_day      date not null,                             -- the Toronto day it is to be delivered
  placed_at         timestamptz not null,
  window_from       timestamptz,
  window_to         timestamptz,
  website_state     text not null check (website_state in ('waiting', 'out', 'delivered', 'failed', 'cancelled')),
  items             jsonb not null,                            -- [{ name, quantity, barcode }] as the website sent them
  order_total       numeric(12, 2) not null,
  collect_amount    numeric(12, 2) not null check (collect_amount >= 0),
  collect_method    text not null check (collect_method in ('none', 'cash', 'card')),
  id_required       boolean not null,
  postal_code       text not null,
  lat               numeric(9, 6),
  lng               numeric(9, 6),
  first_seen_at     timestamptz not null,
  last_seen_at      timestamptz not null,
  -- What the driver records here.
  eta_at            timestamptz,
  eta_set_by        text,
  eta_set_at        timestamptz,
  eta_message       text,                                      -- what became of the customer's message: sent, or why not
  id_checked_by     text,
  id_checked_at     timestamptz,
  outcome           text check (outcome in ('delivered', 'failed')),
  outcome_by        text,
  outcome_at        timestamptz,
  failed_reason     text check (failed_reason is null or char_length(failed_reason) between 3 and 300),
  constraint deliveries_eta check ((eta_at is null) = (eta_set_by is null) and (eta_at is null) = (eta_set_at is null)),
  constraint deliveries_id_check check ((id_checked_at is null) = (id_checked_by is null)),
  constraint deliveries_outcome check ((outcome is null) = (outcome_by is null) and (outcome is null) = (outcome_at is null)),
  constraint deliveries_failed_reason check ((outcome = 'failed') = (failed_reason is not null))
);
create index if not exists deliveries_day_idx on ops.deliveries (business_day);

-- The customer's details: wiped (blanked, wiped_at set), never deleted.
create table if not exists ops.delivery_customers (
  delivery_id    uuid primary key references ops.deliveries (delivery_id),
  name           text,
  phone          text,
  address_line   text,
  unit           text,
  city           text,
  note           text,
  wiped_at       timestamptz,
  constraint delivery_customers_wiped check (wiped_at is null or (name is null and phone is null and address_line is null and unit is null and city is null and note is null))
);

create table if not exists ops.delivery_runs (
  run_id            text primary key check (run_id ~ '^dr[0-9a-f]{20}$'),
  business_day      date not null,
  driver_staff_id   text not null references ops.staff (staff_id),
  status            text not null check (status in ('proposed', 'approved', 'rejected', 'replaced')),
  proposed_by       text not null,                           -- staff id of the person, or whose assistant key it was
  proposed_by_key   text,                                    -- the assistant key, when an assistant proposed it
  proposed_at       timestamptz not null,
  note              text check (note is null or char_length(note) <= 500),
  decided_by        text,
  decided_at        timestamptz,
  decided_reason    text,
  constraint delivery_runs_decided check ((decided_at is null) = (decided_by is null))
);
create index if not exists delivery_runs_day_idx on ops.delivery_runs (business_day);

create table if not exists ops.delivery_run_stops (
  run_id         text not null references ops.delivery_runs (run_id),
  position       integer not null check (position >= 1),
  delivery_id    uuid not null references ops.deliveries (delivery_id),
  planned_eta    timestamptz,                                -- what the plan expects; the driver's ETA is on the delivery
  primary key (run_id, position),
  unique (run_id, delivery_id)
);

comment on table ops.deliveries is 'The website''s delivery orders as last read, and what the driver recorded. Never deleted.';
comment on table ops.delivery_customers is 'A delivery''s customer details; wiped 7 days after it is done. Never deleted.';
comment on table ops.delivery_runs is 'A plan for one driver on one day: proposed, then approved or rejected (or replaced by a newer proposal).';
comment on table ops.delivery_run_stops is 'A run''s stops in order. Written with the run, never changed.';

-- ── Grants: the exceptions to roles.sql's defaults ───────────
revoke update on ops.deliveries from ops_app;
grant update (website_state, items, order_total, collect_amount, collect_method, id_required, postal_code, lat, lng, window_from, window_to, business_day, last_seen_at,
              eta_at, eta_set_by, eta_set_at, eta_message, id_checked_by, id_checked_at, outcome, outcome_by, outcome_at, failed_reason) on ops.deliveries to ops_app;
revoke update on ops.delivery_customers from ops_app;
grant update (name, phone, address_line, unit, city, note, wiped_at) on ops.delivery_customers to ops_app;
revoke update on ops.delivery_runs from ops_app;
grant update (status, decided_by, decided_at, decided_reason) on ops.delivery_runs to ops_app;
revoke update on ops.delivery_run_stops from ops_app;
