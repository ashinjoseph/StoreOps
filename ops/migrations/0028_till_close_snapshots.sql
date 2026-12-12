-- The vape close from the till (card P5-03, docs/adr/0051-the-vape-close-reads-the-tills-own-close.md).
-- The cashier closes and counts on the till, as today; the Operations close then reads that shift and records
-- it. This table is what the till said at that moment: one row per close made this way, never changed and
-- never deleted, so a later correction on the till (a void after the close) can be told from what was
-- recorded. An Operations-only table; no Sheet tab feeds it and the cutover tools neither load nor compare it.
--
-- A shift carries no customer's details (contract 1.1.0): no name, address or phone is stored here.
-- Idempotent: create if not exists, revoke-then-grant. Valid on Postgres 16 and 17, needs no superuser.

create table if not exists ops.till_close_snapshots (
  session_id          text primary key references ops.till_sessions (session_id),
  till_store_id       uuid not null,
  till_shift_id       uuid not null unique,                   -- one till shift closes one Operations session
  z_number            integer,
  register            text not null check (register <> ''),
  opened_at           timestamptz not null,
  closed_at           timestamptz not null check (closed_at > opened_at),
  opened_by_till_id   uuid not null,                          -- the till's login; the nil uuid when it recorded no one
  opening_float       numeric(12, 2) not null,
  expected            numeric(12, 2) not null,                -- the till's own figure, door cash included
  counted             numeric(12, 2) not null check (counted >= 0),
  variance            numeric(12, 2) not null,
  cash_net            numeric(12, 2) not null,
  credit_net          numeric(12, 2) not null,
  debit_net           numeric(12, 2) not null,
  etransfer_net       numeric(12, 2) not null,
  other_net           numeric(12, 2) not null,
  door_cash_orders    integer not null check (door_cash_orders >= 0),
  door_cash_total     numeric(12, 2) not null,
  paid_in             numeric(12, 2) not null,
  paid_out            numeric(12, 2) not null,
  last_corrected_at   timestamptz,
  shift               jsonb not null,                         -- the shift exactly as the till sent it
  fetched_at          timestamptz not null,
  taken_by            text not null                           -- staff id of the person who closed; no FK, like the other actor columns
);

comment on table ops.till_close_snapshots is 'What the till said about a shift when an Operations close was made from it (card P5-03). Never changed, never deleted.';

-- ── Grants: the exceptions to roles.sql's defaults ───────────
-- Written once by the close, then only read: the app may not change a row.
revoke update on ops.till_close_snapshots from ops_app;
