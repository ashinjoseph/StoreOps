-- Per-person access (card B3; docs/plans/2026-12-access-per-person.md): the app may now change what card A2 let
-- it only add. Exactly the columns the code updates (ops/src/db/app-updates.json):
--   ops.staff_access   revoked_by, revoked_at, revoke_reason: a tick taken away (rows are never deleted);
--   ops.access_labels  name, abilities: a label renamed (not a built-in's) or its preset ticks changed;
--   ops.staff          access_label: a person's label.
-- Idempotent: the grants are repeated as given.
grant update (revoked_by, revoked_at, revoke_reason) on ops.staff_access to ops_app;
grant update (name, abilities) on ops.access_labels to ops_app;
grant update (access_label) on ops.staff to ops_app;

-- A person's ticks go with them if their row is ever deleted. The app can never delete a person (roles.sql grants
-- ops_app no DELETE); only the owner's tools do (a test's clean-up, a restore into a fresh database).
alter table ops.staff_access drop constraint if exists staff_access_staff_id_fkey;
alter table ops.staff_access add constraint staff_access_staff_id_fkey foreign key (staff_id) references ops.staff (staff_id) on delete cascade;
