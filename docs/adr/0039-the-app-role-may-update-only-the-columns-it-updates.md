# 0039. The app's database role may update only the columns the app's code updates

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [payroll](../components/payroll.md), [cash handling](../components/cash-handling.md), [shifts and close](../components/shifts-and-close.md), [commissions](../components/commissions.md), [schedule and attendance](../components/schedule-and-attendance.md), [staff admin](../components/staff-admin.md), [audit log](../components/audit-log.md)

## Context

The Operations app signs in to Postgres as `ops_app`. The roles script
(`ops/contracts/roles.sql`; the roles are set out in
[the local database plan](../plans/2026-11-ops-local-database.md)) gives it
select, insert and update on every table of schema `ops` by default, and no
delete; the audit log is insert and select only
([ADR-0014](0014-append-only-audit-log.md): void, never delete). The tables
added from migration 0009 on (receipts, assistants, the till link, sign-in
limits) were already granted UPDATE column by column. The older tables were
not.

The review of Dec 5 ([item A13](../plans/2026-12-review-before-real-data.md))
found that for those older tables nothing but the app's own code stopped a
payment's amount, a handover's amount, the cash removed from a till or a
person's role from being rewritten in place. A bug in a later change, or
someone holding the app's database login, could change a paid amount, and
because the audit log is written by the app, a direct `UPDATE` would leave no
trace.

## Decision

**`ops_app` may update exactly the columns the app's code updates today, and
no others, on every table that holds money, time worked, who did what or who
may do what.** Migration `0022_money_columns_locked.sql` revokes table-wide
UPDATE and grants the columns back, table by table, as 0009 to 0021 already
do. Plain grants, no trigger: the rule is "which columns", and a grant says
exactly that.

| Table | `ops_app` may still update | Now refused |
|---|---|---|
| `payments` | `voided_at`, `voided_by`, `void_reason` (undo voids) | amount, person, date, method, who recorded it, notes, store |
| `payment_items` | nothing | everything (amount, the shift or bonus it paid, its kind) |
| `cash_handovers` | `status`, `voided_by`, `voided_at` (void) | amount, giver, receiver, day, method, who recorded it, notes |
| `cash_handover_items` | nothing | everything |
| `till_sessions` | `status`, `end_time` (the close); the figures a till correction rewrites: opening float, count, cash left, cash removed, expected cash, variance and its status, notes, the three lotto columns | who, which till, which day, its attendance, opening time, expected opening, opening note, store |
| `sales` | the thirteen figures (the close, a second close of the same till, a correction) | its id, session, person, till, day, store |
| `bonuses` | `status`, `notes` (approve, pay, undo, cancel with a note) | amount, person, date, type, reason, period, company, source rule, source run, who made it |
| `commission_rules` | name, threshold, percentage, active, end date, notes, fixed amount (the rule editor) | who it applies to, the person, till, kind, start date, who made it |
| `commission_runs`, `validation_results`, `staff_stores` | nothing | everything |
| `attendance` | the times, hours, rate snapshot, status, notes, hours basis, `modified_by`/`modified_at` | whose day, which day, who first wrote it, store |
| `staff` | name, rate, active, role, tills, email, start date, notes, PIN hash (the Staff screen) | `staff_id`, `created_at` |

Left as they were: `audit_log` (insert and select only, now also proved by a
test); `sessions`, `config`, `stores`, `login_failures` (table-wide, each
with its reason in the list); every table of 0009 to 0021 (already column by
column, and the list shows each grant matches the code exactly, except
`supplier_names`, granted two columns no code uses yet).

**The list is checked in and tested.** `ops/src/db/app-updates.json` holds,
for every table where `ops_app` may update anything, each column, the code
that updates it (`file#function`) and why. It lives beside the database
client rather than in `ops/contracts/`, which is frozen. Two tests hold it
true (`ops/test/app-update-grants.test.ts`):

- **The catalog against the list.** For `ops_app`, every column it may
  update is listed and every listed column is granted. A table with UPDATE for
  `ops_app` that is not in the list fails, with what to do; that is what a new
  table gets from the roles script's default privileges, so a later migration
  that forgets to narrow its grant fails here.
- **The code against the list.** `ops/test/helpers/update-scan.ts` reads every
  `update ops.<table> set …` and every `on conflict … do update set …` in
  `ops/src` and `ops/tools`. A column it sets that is not listed fails, naming
  the file, line and column and saying to grant it in a migration; a listed
  column no code sets fails too. A SET list built at run time (three today:
  scheduling, the close, the rule editor) is read from the literals that
  build it and must match its entry under `builders`.

**One change to the code.** A second close of the same till rewrote the sales
row's id, person, till and day with the values it already held
(`ops/src/modules/sales.ts`). It now writes the figures only.

**Who runs as whom.** The Worker, the import (`tools/import.ts`), the old
purchase list's import and `pin:set` sign in as `ops_app` and are bound by
this. The migrations, the restore of a nightly copy and the staging seed sign
in as `ops_owner` and are not; their tests connect as the owner
(`ops/test/backup-restore.test.ts`, `db-migrate.test.ts`,
`seed-staging.test.ts`), and the list names them under `ownerOnly`.

## Consequences

- ✅ A recorded payment, payment item, handover or bonus amount, and who and
  when of a till's day, can no longer be rewritten in place by the app role,
  whatever the code does: the database answers *permission denied* (SQLSTATE
  42501). Thirty-nine refusals are tested as `ops_app`.
- ✅ A new UPDATE, column or table cannot widen the app's rights by accident:
  the test names what to grant.
- ⚠️ **What grants cannot lock, because the app itself updates it.** A
  person's role, active flag, rate and PIN hash (the Staff screen); the figures
  a till correction rewrites (`rpcCorrectTillSession`: opening float, count,
  cash removed, variance, the sales figures); a shift's hours and rate
  snapshot; a bonus's status; a rule's terms. These stay updatable. Each such
  change made through the app writes an audit row; one made directly with the
  app's login does not.
- ⚠️ **What a leaked app login can still do**, table by table:
  - `payments`, `cash_handovers`: add a made-up payment or handover; void a
    real one (it then counts as undone, as if `rpcUndoPayment` had run).
    Not change one.
  - `payment_items`, `cash_handover_items`, `commission_runs`,
    `validation_results`: add rows; not change or remove one.
  - `till_sessions`, `sales`: rewrite a day's figures; open or close a till.
  - `bonuses`: move one between statuses (a cancelled one back to pending, a
    pending one to paid); add one of any amount.
  - `attendance`: rewrite hours, times and the rate a day is paid at; add days.
  - `commission_rules`: change a rule's terms; add rules.
  - `staff`: make anyone an admin, switch people on or off, change a rate, set
    a PIN hash and so sign in as that person; add people.
  - `sessions`: add a session for anyone (the table is table-wide, as before).
  - `config`: change any setting.
  - `audit_log`: add rows; not change or remove one.
  - every table: read it all. Nothing can be deleted beyond what was already
    allowed (sessions, failed sign-ins, device tokens, sign-in counts).
  So the app's login is still the keys to the shop: this card closes silent
  in-place rewrites of what was recorded, not misuse of what the app may do.
- ⚠️ Dynamic SQL the scanner cannot read (a column name from a variable or a
  table read at run time) is a gap: there is none today, and the test fails on
  a built SET list it cannot read. The existing suites also run every handler
  as `ops_app`, so a missed grant fails a test that exercises it, and the run
  in `ops/test/app-role-writes.test.ts` calls every write RPC of the money,
  time and staff screens through the real router as `ops_app`.
- ⚠️ `SELECT … FOR UPDATE` needs UPDATE on at least one column. A table the
  code locks keeps at least one (tested); a table locked to nothing
  (`payment_items`) can no longer be locked by the app.

## Not done (what more would take)

- **Triggers** that refuse a change of role, rate or PIN hash, or of a
  closed till's figures, unless it comes with an audit row written in the same
  transaction; or that write the audit row themselves. This would leave a trace
  of a direct change made with the app's login. (Done for `staff` by card R9,
  as a record, not a refusal: see "Changed (Dec 6, the owner)" below.)
- **A second database role** for corrections and staff changes, used only by
  admin RPCs, so the everyday path cannot rewrite figures or roles. Both
  credentials would sit in the same Worker, so a leak of its secrets leaks
  both; it helps against a bug, not a leaked login.
- Narrowing `sessions` to (`expires_at`, `last_seen_at`) and `config` to
  (`value`): small, but outside this card's decision.

## Alternatives considered

- **A trigger on every table** that compares OLD and NEW and refuses the
  locked columns: the same rule in code that each migration must keep in step,
  slower on every write, and a trigger owned by `ops_owner` that the app role
  could not see to reason about. Grants say it in the catalog, where the
  database, `information_schema` and the test read it.
- **A second database role for corrections:** see above. Two connection
  strings in one Worker do not separate trust.
- **Row-level security:** it limits which rows a role sees or changes, not
  which columns; there is one app role and every row is the store's.

## Changed (Dec 6, the owner): the database records staff changes

The owner chose the first of the next steps above for the one table where it
matters most (card R9: "log it"). Grants could not lock a person's role, rate,
on/off switch and PIN hash because the Staff screen changes them; from
migration `0023_staff_change_log.sql` the database **records** every such
change itself, whoever makes it. It does not refuse one.

- **The record.** `ops.staff_change_log`, one row for every INSERT of
  `ops.staff` and every UPDATE that changes `role`, `hourly_rate`, `active`,
  `companies_authorized` or `pin_hash`: when (`clock_timestamp()`, the
  database's clock), the staff id, which of those changed (`fields`), the old
  and new role, active, rate and tills, for the PIN only *that* it changed
  (`pin_changed`; never a hash, old or new), the login (`session_user`) and the
  role it acted as (`db_current_user`: the `SET ROLE`, else the login), the
  transaction id, and who the app said was acting (`actor`, blank when nothing
  said so). A change of name, email, start date or notes alone writes nothing.
- **Written only by a trigger** (`staff_change_log`, AFTER INSERT OR UPDATE,
  FOR EACH ROW, `ENABLE ALWAYS` so `session_replication_role` does not skip
  it), whose function is `SECURITY DEFINER`, owned by `ops_owner`, with
  `search_path` pinned to `pg_catalog, pg_temp` and EXECUTE revoked from
  everyone (a trigger function cannot be called directly, and firing one needs
  no EXECUTE). `ops_app` may SELECT the log and nothing else: no INSERT (so a
  row exists only because the trigger wrote it), UPDATE, DELETE or TRUNCATE,
  not the identity sequence, and, not owning `ops.staff`, it cannot disable or
  drop the trigger. Tested on Postgres 16, as the owner, with no superuser;
  the SQL is the same on 17 (the staging workflow runs the suite there).
  `app-updates.json` lists the table with no updatable column.
- **Who the app says is acting.** Before each statement that inserts or updates
  a staff row, in the same transaction, the app runs
  `select set_config('ops.actor', $1, true)` (`actAs`, `ops/src/db/actor.ts`):
  the session's staff id in `staff-admin.ts` `create` and `update` and in
  `pin.ts` `setPin` for `rpcSetStaffPin`; a tool's name for a tool
  (`tool:pin:set`, `tool:import:sheet`, `tool:seed-staging`). It is not set once
  in the router: that would be one more round trip on every call, reads
  included, for three statements (a read call sends 9 statements before and
  after this card; `rpcUpdateStaff` sends 19, one of them the setting). A
  session-level setting folded into the sign-in check would cost nothing, but
  it would outlive the call on a pooled connection. A test reads every INSERT
  or UPDATE of `ops.staff` in `ops/src` and `ops/tools` and fails one not
  preceded by `actAs` in its function.
- **What a blank actor means:** changed by something that is not the app's own
  code path: a database login used by hand. The Audit log screen (admin only,
  `rpcGetStaffChangeLog`) counts those of the last 90 days in a warning line and
  lists the record in words.
- **The honest limit.** Anyone holding the app's login can set `ops.actor` too
  and so name someone else: the row still exists, names the fields and the
  login `ops_app`, and cannot be removed by that login. The owner (who owns the
  tables) can switch the trigger off or edit the log, and so can a superuser;
  neither login is in the Worker.
- **The tools.** `pin:set` (as `ops_app`) now runs in one transaction and
  names itself; the import (as `ops_app`) and the staging seed (as the owner)
  name themselves for each person they add. The restore of a nightly copy (as
  the owner) switches the migrations' own triggers off for its one
  transaction and back on exactly as they were (`ENABLE ALWAYS`) before its
  check: the copy carries the log (it is not left out, like the audit log), so
  after a restore the log is the copy's, row for row and byte for byte, and
  putting the copy's people back adds no row. Leaving the log out of the copy
  would have lost who changed whom before the copy; letting the restore log
  its own inserts would have made every restored person look added by hand.
- **The parity run** does not see the table: it is one of `LATER_OPS_TABLES`
  (a table the old app does not have), and nothing in `ops/parity/` changed.

What a leaked app login can still do to `staff` (the list above) is the same;
each of those changes is now recorded, and an admin is told.
