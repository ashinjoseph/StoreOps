-- R1: sign-in that cannot be guessed open or used to lock staff out (docs/adr/0034-sign-in-limits-and-known-devices.md).
-- Three Operations-only tables; no Sheet tab feeds them, the cutover tools neither load nor compare them, and
-- the nightly copy leaves them out (ops/src/backup/snapshot.ts EXCLUDED says why).
--
-- 1. device_tokens: one row per phone a person has signed in on (OWASP's "device cookies"). The token itself
--    is never stored: only its SHA-256, as ops.sessions stores a session token's hash, so a copy of the table
--    cannot be replayed. At most 5 per person (the least recently used is dropped); a token unused for 180
--    days is dead; all of a person's tokens go when their PIN is set or reset and when they are switched off.
create table ops.device_tokens (
  token_hash    bytea primary key check (octet_length(token_hash) = 32),
  staff_id      text not null references ops.staff (staff_id) on delete cascade,
  created_at    timestamptz not null,
  last_used_at  timestamptz not null,
  constraint device_tokens_times check (last_used_at >= created_at)
);
create index device_tokens_staff_idx on ops.device_tokens (staff_id, last_used_at);
comment on table ops.device_tokens is 'Phones a person has signed in on. Only a SHA-256 of each token is kept. Dropped on a PIN change, a switch-off, after 180 days unused, and beyond 5 per person.';

-- 2. signin_refusals: refused sign-in attempts, counted per bucket in fixed windows of an hour (the window
--    starts at the first refusal after the previous window ended; every row of one window carries its start).
--      address  key = HMAC-SHA-256 of the caller's address (the pepper as key): 20 an hour block that address
--      all      key = '' (empty): 200 an hour block every phone that has not signed in before
--      device   key = SHA-256 of a known phone's token: 10 an hour make that phone wait
--      audited  key = the address's HMAC: refused attempts written to the audit log from that address (30 an hour)
--    The address is never stored in clear. Rows older than 24 hours are removed by the sign-in itself.
create table ops.signin_refusals (
  refusal_id    bigint generated always as identity primary key,
  bucket        text not null check (bucket in ('address', 'all', 'device', 'audited')),
  bucket_key    bytea not null,
  window_start  timestamptz not null,
  refused_at    timestamptz not null,
  -- No check that refused_at >= window_start: two Workers' clocks may differ by a moment, and a refusal must
  -- never fail to be counted because of it.
  constraint signin_refusals_key check ((bucket = 'all') = (octet_length(bucket_key) = 0) and octet_length(bucket_key) in (0, 32))
);
create index signin_refusals_bucket_idx on ops.signin_refusals (bucket, bucket_key, window_start);
create index signin_refusals_refused_idx on ops.signin_refusals (refused_at);
comment on table ops.signin_refusals is 'Refused sign-ins counted per address, overall and per known phone, by the hour. Addresses only as a keyed hash. Kept 24 hours.';

-- 3. signin_passes: "Let them sign in" on the Staff screen. One pass per person at most: their next sign-in
--    attempt within 15 minutes skips the limits above, once (used up by that attempt, right or wrong).
create table ops.signin_passes (
  staff_id    text primary key references ops.staff (staff_id) on delete cascade,
  granted_by  text not null,                                    -- staff id; no FK, like the other actor columns
  granted_at  timestamptz not null,
  expires_at  timestamptz not null,
  constraint signin_passes_expiry check (expires_at > granted_at)
);
comment on table ops.signin_passes is 'A one-time pass past the sign-in limits for one person, given by an admin or a manager. Used up by the next attempt.';

-- ── Grants: the exceptions to roles.sql's defaults (select, insert, update; never delete) ──
-- device_tokens: a token's person, hash and birth never change; the app may mark it used and remove it.
revoke update on ops.device_tokens from ops_app;
grant update (last_used_at) on ops.device_tokens to ops_app;
grant delete on ops.device_tokens to ops_app;
-- signin_refusals: disposable counts, like login_failures: added and removed, never changed.
revoke update on ops.signin_refusals from ops_app;
grant delete on ops.signin_refusals to ops_app;
-- signin_passes: given (a new row replaces the old one: delete, then insert) and used up (delete); never changed.
revoke update on ops.signin_passes from ops_app;
grant delete on ops.signin_passes to ops_app;
