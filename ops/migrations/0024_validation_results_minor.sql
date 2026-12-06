-- S1: a reconcile result can be "minor" (docs/adr/0041-reconcile-reports-each-cashier-and-uses-the-closes-thresholds.md).
--
-- Reconcile now judges each cashier's cash with the close's own rule (ok / minor / investigate, by
-- variance_ok_threshold and variance_minor_threshold) and stores the worst of them as the row's status. The
-- close already stores "minor" on a till session; until now a result row could only say OK, investigate or
-- clover_unavailable, so a minor variance was stored as investigate. Only the check changes: no column is
-- added, renamed or reordered, and every existing row already satisfies the wider check. Safe to run twice.
alter table ops.validation_results drop constraint if exists validation_results_status_check;
alter table ops.validation_results add constraint validation_results_status_check
  check (status in ('OK', 'minor', 'investigate', 'clover_unavailable'));
