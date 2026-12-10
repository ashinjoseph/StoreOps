-- K2: the database says which environment it is (docs/adr/0045-the-database-says-which-environment-it-is.md).
--
-- One row, at most: 'staging', 'production' or 'local' (a database on someone's own computer: the owner's local
-- staging since Dec 10, a developer's, a rehearsal's import), when it was set, by which commit, by what. At the switch the
-- staging database becomes production (card P4-05), and for a while the staging Worker's settings may still
-- point at it; this row is what lets every tool and every scheduled job tell the two apart before it acts.
--
-- No row means "not marked yet". This migration writes none: the first workflow that migrates the database
-- marks it as that workflow's environment (ops/tools/environment.ts migrate), the local migrate command marks a
-- database on this computer 'local' (never anything else), and after that only the owner's own command changes
-- it (npm --prefix ops run environment:set), which refuses unless told the current value.
--
-- Who may write it: only the owner of schema ops (ops_owner). The app role may read it (the health check and
-- the scheduled jobs compare it with the Worker's own OPS_ENVIRONMENT) and may never insert, change or remove
-- it: roles.sql's defaults (select, insert, update) are revoked down to select here. ops_read reads it.
--
-- Not a Sheet tab: the import never loads it and does not ask it to be empty; the Sheet-against-database
-- check lists it as a later Operations table; the nightly copy leaves it out on purpose (a restored scratch
-- database must not come up claiming to be production: ops/src/backup/snapshot.ts EXCLUDED says why).
--
-- Idempotent: create if not exists, revoke-then-grant. Postgres 16 and 17; needs no superuser.

create table if not exists ops.environment (
  only_row       boolean primary key default true check (only_row),   -- one row at most
  environment    text not null check (environment in ('staging', 'production', 'local')),
  marked_at      timestamptz not null,
  marked_commit  text not null check (marked_commit ~ '^([0-9a-f]{7,40}|unknown)$'),
  marked_by      text not null check (marked_by in ('workflow', 'local-migrate', 'owner'))
);
comment on table ops.environment is 'Which environment this database is (staging, production or local), when and by which commit it was marked. One row at most. Only ops_owner writes it; the app reads it before any scheduled job and in /health.';

revoke all on ops.environment from ops_app;
grant select on ops.environment to ops_app;
revoke all on ops.environment from ops_read;
grant select on ops.environment to ops_read;
