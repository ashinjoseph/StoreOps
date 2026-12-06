# 0041. Reconcile reports each cashier, by the close's own thresholds

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [reconcile](../components/reconcile.md), [public reports](../components/public-reports.md), [notifications](../components/notifications.md)

## Context

The review before real data (Dec 5, item B1) found three faults in reconcile, all
copied from the old app:

- **A sum that cancels.** When two people work one till in a day, reconcile
  added their cash variances: a $12.40 shortage and a $15.00 overage on cstore
  read "+$2.60" on the screen, in the stored result and in the WhatsApp message.
  The shortage was hidden.
- **Two thresholds for one variance.** The close calls a variance *ok*, *minor*
  or *investigate* (`variance_ok_threshold`, `variance_minor_threshold`, default
  $1 and $30). Reconcile read only the first: the same −$2.00 was *minor* at the
  close and *INVESTIGATE* in reconcile and in the message.
- **Re-runs listed as results.** The no-login 7-day page listed each run of a
  day's reconcile as its own row: an old *OK* beside a new *investigate* for the
  same till and day.

Two smaller ones came with them: with Clover off, vape's cards were described as
"single total, not verified" though vape enters credit and debit; and a template's
parameter count is fixed by the template (ADR-0007), so the per-cashier detail
must fit the parameters the message already has.

The table `validation_results` holds one row per till group per run, and its
columns are frozen; it has no notes column.

## Decision

In the Operations app:

1. **Each cashier is judged on their own.** A till group's cash is worked out
   per till session (per cashier), and each session's variance gets the verdict
   from **the close's own function**, `getVarianceStatus` in
   `ops/src/modules/till-sessions.ts` (exported, called, never copied).
2. **The till's status is the worst** of its cashiers' (OK < minor <
   investigate), or *investigate* when Clover's card total is off, or
   *clover_unavailable* as before. It is never the status of the net.
3. **Minor is a status.** Migration 0024 widens the table's check to allow
   `minor`; no column is added. The screen (an amber badge), the stored row, the
   message ("(minor)") and the no-login page all say *minor*.
4. **One row still means one till group's run.** `cash_variance` still holds
   the net, shown as *the net of N cashiers*. The per-cashier figures are not
   stored again: they are the sessions' own `closing_variance`, read back
   through the row's `session_ids` (`getRecent` with the settings) and judged by
   the same function when read.
5. **The message keeps its parameter count.** With two or more cashiers the cash
   parameter (`{{6}}`) carries "net var … of N cashiers" and one entry per
   cashier (name, variance, verdict), within 200 characters, shortened by rule
   (full names, then first names, then the cashiers who are off, worst first,
   with the rest counted); a figure is never cut. The verdict parameter says
   "cash off for k of N cashiers (minor)". The plain text lists each cashier
   under the net.
6. **The no-login page shows a day's latest result for each till once.** A
   result is replaced when a later one of the same day covers every session it
   covered (the manual run after each close's automatic run; a past day run
   again). The kept row says "run again at <time>", and with two or more
   cashiers gives each one's figure, with no names. Earlier results stay in the
   database and on the Reconcile screen.
7. **Cards nothing measured are described as entered:** "credit $X · debit $Y,
   not verified" for a split day, "single total, not verified" otherwise.

Apps Script is unchanged, and the page renders exactly as before there. The
parity run declares the difference once (`ops/parity/reconcile-cashiers.ts`).

## Consequences

- ✅ A shortage is always on the screen, in the message and in the stored
  status, whatever another cashier's overage.
- ✅ The close and reconcile cannot disagree: there is one function.
- ✅ The no-login page reads one result per till and day.
- ⚠️ The per-cashier figures shown for an old row are the sessions' figures as
  they stand now: after a till correction they are the corrected ones, while
  the row's net is what the run stored. The Reconcile screen already says such
  a day "was reconciled on the old figures"; running the day again brings the
  row up to date.
- ⚠️ A row now holds a status the old app never wrote (`minor`); the Sheet
  export writes it as it is.
- ⚠️ On the no-login page, rows of one day keep the order the old sort gave
  them (by day only).

## Alternatives considered

- **A second row per cashier in `validation_results`:** a row would no longer
  mean one till group's run, and every reader (the history, the public page, the
  "already reconciled" check) would have to tell the two kinds apart.
- **A breakdown column, or JSON in an existing text column:** the columns are
  frozen, and `session_ids` already names the sessions whose figures are the
  breakdown.
- **Reconcile's own minor threshold:** two copies of one rule drift; that is how
  the fault began.
- **More template parameters for the cashiers:** the parameter count is the
  approved template's (ADR-0007); a new count needs Meta to approve the template
  again, and a wrong count fails every send.
- **Deleting or overwriting earlier results on a re-run:** results are records;
  the page chooses what to show instead.
