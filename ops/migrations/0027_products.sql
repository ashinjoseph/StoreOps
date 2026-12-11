-- The Shopping Helper (docs/plans/2026-12-shopping-helper.md, cards SH-2 to SH-5; docs/adr/0049-a-product-groups-supplier-items.md).
-- Is a shelf price a good buy against the last price the store paid? That needs one PRODUCT for the goods,
-- whichever supplier printed them, and the number of units in the pack each supplier sells, so every cost
-- can be read per unit. Five Operations-only tables; no Sheet tab feeds them and the cutover tools neither
-- load nor compare them. No row is written here.
--
-- A PRODUCT belongs to one business (the two are separate companies: their costs are never in one list,
-- ADR-0030). An ITEM (a supplier's own line, migration 0016) is LINKED to a product by a person, with the
-- units in one of the item's units as printed (a 24-pack priced per pack: 24). A link is never changed: a
-- new one replaces it (the old one marked unlinked) and the history follows the live link. An assistant may
-- only PROPOSE a link; a person approves or rejects it. Every price check is kept, with what was decided.
--
-- Idempotent: create if not exists, revoke-then-grant. Valid on Postgres 16 and 17, needs no superuser.

create table if not exists ops.products (
  product_id      text primary key check (product_id ~ '^pd[0-9a-f]{20}$'),
  business        text not null references ops.businesses (business),
  name            text not null check (char_length(name) between 2 and 120),
  name_key        text not null check (name_key <> '' and char_length(name_key) <= 400),   -- receipts/businesses.ts normalise
  -- What one unit is, for "per can": can, bottle, pack, piece, box, bag, litre, kg.
  unit            text not null check (unit in ('can', 'bottle', 'pack', 'piece', 'box', 'bag', 'litre', 'kg')),
  barcode         text check (barcode is null or barcode ~ '^[0-9]{6,14}$'),
  notes           text check (notes is null or char_length(notes) <= 300),
  active          boolean not null default true,
  created_by      text not null,
  created_at      timestamptz not null,
  updated_by      text,
  updated_at      timestamptz,
  constraint products_scope unique (product_id, business)
);
create unique index if not exists products_name_live on ops.products (business, name_key) where active;
create unique index if not exists products_barcode_live on ops.products (business, barcode) where active and barcode is not null;
comment on table ops.products is 'Goods the store buys, per business, whichever supplier sells them. Never deleted; made inactive.';

-- Other names a person searches by ("redbull", "RB"). Removed, never deleted.
create table if not exists ops.product_aliases (
  alias_id        text primary key check (alias_id ~ '^pa[0-9a-f]{20}$'),
  product_id      text not null references ops.products (product_id),
  alias           text not null check (char_length(alias) between 1 and 120),
  alias_key       text not null check (alias_key <> '' and char_length(alias_key) <= 400),
  added_by        text not null,
  added_at        timestamptz not null,
  removed_by      text,
  removed_at      timestamptz,
  constraint product_aliases_removed check ((removed_by is null) = (removed_at is null))
);
create index if not exists product_aliases_product_idx on ops.product_aliases (product_id) where removed_at is null;
create index if not exists product_aliases_key_idx on ops.product_aliases (alias_key) where removed_at is null;

-- An item linked to a product, with how many of the product's units one of the item's units holds.
create table if not exists ops.item_products (
  link_id         text primary key check (link_id ~ '^pl[0-9a-f]{20}$'),
  item_id         text not null references ops.supplier_items (item_id),
  product_id      text not null references ops.products (product_id),
  units_per_pack  numeric(10, 3) not null check (units_per_pack > 0 and units_per_pack <= 100000),
  source          text not null check (source in ('person', 'assistant')),   -- assistant: a proposal a person approved
  proposal_id     text,
  linked_by       text not null,
  linked_at       timestamptz not null,
  unlinked_by     text,
  unlinked_at     timestamptz,
  unlink_reason   text check (unlink_reason is null or char_length(unlink_reason) between 3 and 300),
  constraint item_products_unlinked check ((unlinked_by is null) = (unlinked_at is null))
);
create unique index if not exists item_products_live on ops.item_products (item_id) where unlinked_at is null;
create index if not exists item_products_product_idx on ops.item_products (product_id) where unlinked_at is null;
comment on table ops.item_products is 'A supplier item read as a product, with the units per pack. Replaced, never changed or deleted.';

-- An assistant's proposal of a link: to a product on the list, or to a new one by name. A person decides.
create table if not exists ops.product_link_proposals (
  proposal_id     text primary key check (proposal_id ~ '^pp[0-9a-f]{20}$'),
  item_id         text not null references ops.supplier_items (item_id),
  product_id      text references ops.products (product_id),
  new_name        text check (new_name is null or char_length(new_name) between 2 and 120),
  new_unit        text check (new_unit is null or new_unit in ('can', 'bottle', 'pack', 'piece', 'box', 'bag', 'litre', 'kg')),
  units_per_pack  numeric(10, 3) not null check (units_per_pack > 0 and units_per_pack <= 100000),
  note            text check (note is null or char_length(note) <= 300),
  key_id          text not null,
  staff_id        text not null,                                     -- the key's person
  proposed_at     timestamptz not null,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'replaced')),
  decided_by      text,
  decided_at      timestamptz,
  decided_reason  text check (decided_reason is null or char_length(decided_reason) <= 300),
  constraint product_link_proposals_target check ((product_id is null) <> (new_name is null) and (new_name is null) = (new_unit is null)),
  constraint product_link_proposals_decided check ((status = 'pending') = (decided_at is null) and (decided_by is null) = (decided_at is null))
);
create unique index if not exists product_link_proposals_pending on ops.product_link_proposals (item_id) where status = 'pending';

-- Every price check, in the app or through an assistant, and what was then decided.
create table if not exists ops.price_lookups (
  lookup_id       text primary key check (lookup_id ~ '^lk[0-9a-f]{20}$'),
  product_id      text not null references ops.products (product_id),
  staff_id        text not null,
  via             text not null check (via in ('app', 'assistant')),
  key_id          text,
  shelf_price     numeric(12, 2) not null check (shelf_price > 0),
  units           numeric(10, 3) not null check (units > 0),
  shelf_unit      numeric(14, 4) not null check (shelf_unit > 0),
  benchmark_unit  numeric(14, 4) check (benchmark_unit is null or benchmark_unit > 0),
  verdict         text not null check (verdict in ('good_buy', 'neutral', 'skip', 'no_history')),
  looked_at       timestamptz not null,
  outcome         text check (outcome is null or outcome in ('bought', 'skipped')),
  outcome_at      timestamptz,
  constraint price_lookups_outcome check ((outcome is null) = (outcome_at is null) and (via = 'assistant') = (key_id is not null))
);
create index if not exists price_lookups_product_idx on ops.price_lookups (product_id, looked_at desc);

-- ── Grants: the exceptions to roles.sql's defaults (select, insert, update; never delete) ──
revoke update on ops.products from ops_app;
grant update (name, name_key, unit, barcode, notes, active, updated_by, updated_at) on ops.products to ops_app;
revoke update on ops.product_aliases from ops_app;
grant update (removed_by, removed_at) on ops.product_aliases to ops_app;
revoke update on ops.item_products from ops_app;
grant update (unlinked_by, unlinked_at, unlink_reason) on ops.item_products to ops_app;
revoke update on ops.product_link_proposals from ops_app;
grant update (status, decided_by, decided_at, decided_reason) on ops.product_link_proposals to ops_app;
revoke update on ops.price_lookups from ops_app;
grant update (outcome, outcome_at) on ops.price_lookups to ops_app;
