-- R7: the database itself refuses to rewrite a money record (docs/adr/0039-the-app-role-may-update-only-the-columns-it-updates.md).
--
-- roles.sql gives the app role ops_app UPDATE on every table by default. For the tables below that was the
-- only thing between a bug or a leaked app login and a paid amount rewritten in place with no trace (the
-- audit log is written by the app, so a direct UPDATE leaves none). From here ops_app may update only the
-- columns the app's code updates today, the same pattern as migrations 0009 to 0021. The list, with the
-- code that needs each column and why, is ops/src/db/app-updates.json; ops/test/app-update-grants.test.ts
-- holds the database's catalog and the code's UPDATE statements against it.
--
-- REVOKE UPDATE on a table also takes away any column-level UPDATE on it, so each table is: revoke, then
-- grant exactly its columns. Both are idempotent: running this file twice leaves the same grants. Nothing
-- here needs a superuser or depends on who owns a table other than ops_owner (who runs the migrations).
-- Untouched: sessions, config, stores, login_failures (left table-wide, see the list for why), audit_log
-- (already insert and select only) and every table of migrations 0009 to 0021 (already column by column).

-- Money paid. Undoing a payment voids it (0003); nothing else is ever rewritten.
revoke update on ops.payments from ops_app;
grant update (voided_at, voided_by, void_reason) on ops.payments to ops_app;
revoke update on ops.payment_items from ops_app;

-- Cash handed over. Voiding is the only change (ADR-0014).
revoke update on ops.cash_handovers from ops_app;
grant update (status, voided_by, voided_at) on ops.cash_handovers to ops_app;
revoke update on ops.cash_handover_items from ops_app;

-- A till's day. The close writes status, end time and the figures; a till correction (rpcCorrectTillSession)
-- rewrites the figures, so those stay. Who, which till, which day, the opening and the store never change.
revoke update on ops.till_sessions from ops_app;
grant update (status, end_time, opening_float, closing_cash_counted, cash_left_in_till, cash_removed_at_close,
              expected_cash, closing_variance, variance_status, notes,
              lotto_reserve_counted, lotto_topup_from_till, lotto_reserve_note) on ops.till_sessions to ops_app;

-- The tenders of a till's day: the figures (the close, a second close, a correction), never its identity.
revoke update on ops.sales from ops_app;
grant update (cash_sales, credit_card_sales, debit_card_sales, cashback_paid, hst_collected, bottle_deposit, round_off,
              misc_cash_sales, misc_credit_sales, misc_debit_sales, misc_notes, card_total_sales, misc_card_sales) on ops.sales to ops_app;

-- A bonus moves through its statuses (approve, pay, undo a payment, cancel with a note). Its amount, person,
-- dates, type, rule and run are written once.
revoke update on ops.bonuses from ops_app;
grant update (status, notes) on ops.bonuses to ops_app;

-- Commission: a rule's terms are edited on the Commission screen; a run is written once.
revoke update on ops.commission_rules from ops_app;
grant update (name, threshold, percentage, active, effective_to, notes, fixed_amount) on ops.commission_rules to ops_app;
revoke update on ops.commission_runs from ops_app;

-- A reconciliation is written once.
revoke update on ops.validation_results from ops_app;

-- Time worked: schedule, open, close, reopen, corrections, a rate change on unpaid days. Never whose day,
-- which day, or who first wrote it.
revoke update on ops.attendance from ops_app;
grant update (scheduled_start, scheduled_end, actual_start, actual_end, hours_worked, rate_at_attendance, status, notes,
              modified_by, modified_at, hours_basis) on ops.attendance to ops_app;

-- Who may do what. The Staff screen edits a person (role, active, rate, PIN included: grants cannot lock
-- those; the ADR says what would); staff_id and created_at never change. Store roles are not edited by the app.
revoke update on ops.staff from ops_app;
grant update (name, hourly_rate, active, role, companies_authorized, email, start_date, notes, pin_hash) on ops.staff to ops_app;
revoke update on ops.staff_stores from ops_app;
