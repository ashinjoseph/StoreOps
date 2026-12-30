-- Deliveries worked in Operations (contract 1.3.0, Dec 29, 2026; docs/adr/0057-delivery-plans-and-marks-go-to-the-till.md).
--
-- 1. What is in the bag and its bill (`contents`, `bill`) are kept with the customer's details, so the 7-day wipe
--    blanks them with the name, phone, address and note: the till's rule for them is the same 7 days.
-- 2. A delivery plan: the stops an assistant (or a person) proposes, in the order the driver goes, waiting for the
--    driver's approval. Each stop keeps only the order code, the new time, the time it had and the first three
--    characters of the postal code: no street, no note, no contents (the contract's rule). `why` is the
--    assistant's one line, with any phone number or email blanked, and blanked itself after 7 days.
--
-- Idempotent: add column if not exists, drop-then-add a check, create if not exists, revoke-then-grant.

alter table ops.delivery_customers add column if not exists contents jsonb;   -- the till's lines, as given
alter table ops.delivery_customers add column if not exists bill jsonb;       -- the till's bill, as given
alter table ops.delivery_customers drop constraint if exists delivery_customers_wiped;
alter table ops.delivery_customers add constraint delivery_customers_wiped check (
  wiped_at is null or (name is null and phone is null and address_line is null and unit is null and city is null and note is null
                       and contents is null and bill is null));

create table if not exists ops.delivery_plans (
  plan_id          uuid primary key default gen_random_uuid(),
  till_store_id    uuid not null,
  business_day     date not null,                     -- the Toronto day the plan is for (always the day it was made)
  made_by_kind     text not null check (made_by_kind in ('assistant', 'person')),
  made_by_key      text,                              -- the assistant key, when an assistant proposed it
  made_by_label    text check (made_by_label is null or char_length(made_by_label) <= 80),
  made_by          text not null,                     -- the person: the key's owner, or who arranged it by hand
  why              text check (why is null or char_length(why) <= 300),
  state            text not null check (state in ('waiting', 'approved', 'declined', 'replaced', 'refused')),
  made_at          timestamptz not null,
  decided_by       text,
  decided_at       timestamptz,
  decided_note     text check (decided_note is null or char_length(decided_note) <= 300),
  idempotency_key  text unique,                       -- set before the plan is sent, so a repeated tap reuses it
  till_plan_id     uuid,
  result           jsonb,                             -- the till's answer: set, unchanged, skipped
  constraint delivery_plans_decided check ((decided_at is null) = (decided_by is null)),
  constraint delivery_plans_assistant_key check ((made_by_kind = 'assistant') = (made_by_key is not null))
);
create index if not exists delivery_plans_day_idx on ops.delivery_plans (business_day, state);

create table if not exists ops.delivery_plan_stops (
  plan_id        uuid not null references ops.delivery_plans (plan_id),
  seq            integer not null check (seq >= 0),
  order_number   text not null check (order_number ~ '^R[0-9]{6}-[A-Z0-9]{4}$'),
  new_eta        timestamptz not null,
  old_eta        timestamptz,
  postal_prefix  text check (postal_prefix is null or char_length(postal_prefix) <= 3),
  primary key (plan_id, seq),
  unique (plan_id, order_number)
);

comment on table ops.delivery_plans is 'A delivery plan waiting for the driver, approved and sent to the till, or not. Never deleted.';
comment on table ops.delivery_plan_stops is 'A plan''s stops in route order: order code, times, postal prefix only. Written with the plan, never changed.';

-- ── Grants ─────────────────────────────────────────────────────
revoke update on ops.delivery_customers from ops_app;
grant update (name, phone, address_line, unit, city, note, contents, bill, wiped_at) on ops.delivery_customers to ops_app;
revoke update on ops.delivery_plans from ops_app;
grant update (state, decided_by, decided_at, decided_note, idempotency_key, till_plan_id, result, why) on ops.delivery_plans to ops_app;
revoke update on ops.delivery_plan_stops from ops_app;
revoke delete on ops.delivery_plans from ops_app;
revoke delete on ops.delivery_plan_stops from ops_app;

-- 3. A third kind of assistant key: delivery planning only (its two tools and nothing else; never personal details).
alter table ops.assistant_keys drop constraint if exists assistant_keys_key_right_check;
alter table ops.assistant_keys add constraint assistant_keys_key_right_check check (key_right in ('read', 'propose', 'plan'));
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'assistant_keys_plan_no_details') then
    alter table ops.assistant_keys add constraint assistant_keys_plan_no_details check (key_right <> 'plan' or personal_details = false);
  end if;
end $$;
