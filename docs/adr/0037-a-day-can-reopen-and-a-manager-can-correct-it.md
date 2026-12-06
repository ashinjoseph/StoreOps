# 0037. A worked day reopens when a till opens again, and a manager can correct an employee's day

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [schedule and attendance](../components/schedule-and-attendance.md), [shifts and close](../components/shifts-and-close.md), [payroll](../components/payroll.md)

## Context

A person's day is one attendance row (`A_<yyyyMMdd>_<staff>`), and payroll pays
hours × rate for it. The row is created or promoted by the first till open and
completed by the last close. Until now a day, once completed, was final: the
Apps Script app refused any later open on a **worked** day ("Cannot reopen")
or a **cancelled** one ("Uncancel before opening"), and a second shift of the
same person on the same till the same day ("One shift per person per till per
day"). The review of 5 December (item A7) found that a cashier who closes
cstore at 13:00 cannot open vape at 16:00. The owner decided that day that
**one person can work both tills in a day**, and the same till twice.

The owner also asked, in their words: "manager should be able to create or
edit shift that is in progress, like remove a shift, replace it, or even edit
previous ones based on time updates". Only an admin could correct a day
([P4-10](../components/schedule-and-attendance.md#corrections-after-the-fact)),
and nobody could touch a day in progress.

Both change the hours people are paid for, and who may change them.

## Decision

In the Operations app only (the Apps Script app is not changed; the parity
run declares the difference once as `SECOND_OPEN_RULE`, `ops/parity/second-open.ts`):

1. **A till opens whatever the day.** On a worked day the day **reopens**: in
   progress again, the recorded start kept, the end and hours cleared as an
   in-progress day holds them, the pay basis cleared; one audit row
   `attendance.reopen`. On a cancelled day the day is in progress from the
   open, and the audit row says it had been cancelled. The same till a second
   time the same day opens under the next id (`CST-<yyyyMMdd>-<staff>-2`, …).
   Opening is never refused because of pay or an earlier correction.
2. **The last close counts the hours from the recorded start to the last
   close, less every stretch longer than 30 minutes with no till open**
   (`SPLIT_GAP_MS` in `attendance.ts`, the only place the figure is set). The
   owner's split shift, cstore 9:00–13:00 and vape 16:00–20:00, is 8 hours,
   not 11. 30 minutes because walking from one till to the other and counting
   both drawers takes minutes, and a lunch or a trip home takes longer; a gap
   of exactly 30 minutes counts. With no such gap the hours are exactly what
   they were (a test runs the old and the new calculation over a table of days
   and 500 random ones).
3. **A day whose hours were set by hand keeps them when it reopens.** "Set by
   hand" is decided from the data: the recorded hours or end are not what the
   day's tills make from its start, and no pay basis was chosen. The reopen
   records the kept hours, their end and the moment it reopened (in the audit
   row and in the day's notes); the next close adds only the tills opened
   since, from the kept end, with the same 30-minute rule, and says so in the
   notes. If the start is changed after the reopen, the close counts all the
   tills again from the new start, and the notes say that. A reopened day keeps
   its rate snapshot when it holds a real rate, so a raise between the two
   closes does not re-price the first part.
4. **Pay is never lost and never paid twice.** Payroll owes a worked day's
   value less what was paid against it (`payment_items`). A reopened day is
   not owed while in progress; once completed, only the value beyond what was
   paid is owed. No new payment rule was needed.
5. **A manager may correct an employee's day; an admin anyone's.** The four
   calls (`rpcGetAttendanceDay`, `rpcCorrectAttendance`,
   `rpcPreviewMissedShift`, `rpcEnterMissedShift`) answer both roles; the
   server checks, under the person's staff-row lock and from their **current**
   role, that a manager's target is an employee and not themself: "A manager
   cannot correct their own day or another manager's: ask an admin." A manager
   is shown no rate, no amount paid and nothing owed. Correcting a till's money
   figures stays admin only.
6. **A day in progress can be corrected:** its start (while the till stays
   open); its end, or "did not work", only once no till of that person is open.
   **"Started at HH:MM, still working"** records today's empty or scheduled day
   as in progress with no till. **"Give this shift to…"** moves person A's day
   to person B in one step and one transaction, when A had no till that day and
   nothing is paid against it; B's rate is B's own. These are
   `rpcCorrectAttendance` with status `in_progress`, or with `giveTo`: no new
   call.

## Consequences

- ✅ A cashier can cover both tills, or the same till twice, in one day; the
  page offers the open button after a close, as it already drew it.
- ✅ A split shift is paid for the hours worked, not the hours between the
  first open and the last close.
- ✅ A manager fixes the everyday mistakes (a wrong start, someone covering
  with no till, a swapped shift) without waiting for an admin.
- ⚠️ A day's hours can now change after it was paid (a reopen). The paid part
  stays paid; the difference is owed. A raise between the two closes does not
  apply to the day unless the Staff screen's re-rate is used.
- ⚠️ The "kept" hours of a corrected day live in the reopen's audit row; the
  close reads it back. Deleting audit rows would lose it (the app role cannot).
- ⚠️ A manager sees an employee's hours but not their pay, so the correction
  sheet says "Saved." rather than the owed figures.
- ⚠️ The old app still refuses these opens; until the switch the two apps
  differ here, by rule.

## Alternatives considered

- **One attendance row per till session:** the simplest reopen, but payroll,
  the schedule grid, corrections and every report count one row per person
  per day (`A_<yyyyMMdd>_<staff>` is the key a scheduled day and an open land
  on). Two rows a day would pay a scheduled shift twice and needs a migration
  of every reader.
- **First open to last close, whatever the gap:** what the old code did for
  overlapping tills; for a split shift it pays the afternoon off (11 hours for
  8 worked).
- **Refusing the second open on a paid day:** safe for pay but blocks the till,
  which the owner ruled must never be the thing that is blocked; the payment
  model already represents "more owed than paid".
- **Recounting a corrected day from its tills at the next close:** loses the
  correction (a person who left at 14:00 while the till stayed open in their
  name would be paid to 17:00 again).
- **Letting a manager correct their own day or a peer's:** it is their own pay
  or a peer's; the owner's rule for the Staff screen already keeps pay matters
  above the manager.

## Changed (Dec 6, the owner)

The owner answered the defaults decision 5 took (card R5): "A manager should
be able to fix his shift also." and "Till money correction: give to manager
also." So, in the Operations app:

- **Whose day.** An admin, anyone's. A manager: an employee's, **their own**
  and another manager's; never an admin's or a payroll admin's ("A manager
  cannot correct an admin's day: ask an admin."). The rule is one function,
  `actorMayFix` in `ops/src/modules/attendance-corrections.ts`, checked on the
  server from the session and the person's **current** role, for the four
  calls of decision 5 (both people of "Give this shift to…").
- **Pay on the sheet** follows the one rule for pay (`viewerCanSeePay`): a
  manager sees their own day's rate, what was paid and what is owed, and no
  one else's. The paid-day refusal names the amount only to someone who may
  see it.
- **Till money figures.** `rpcGetTillCorrection` and `rpcCorrectTillSession`
  answer an admin and a manager, by the same rule of whose, by the till's
  cashier: "A manager cannot correct an admin's till: ask an admin." Nothing
  else about a correction changes (closed tills only, a reason, 370 days, the
  close's own arithmetic, the locks, the audit row). Which commission runs cover
  the day is not shown to a manager, only that one does
  ([ADR-0011](0011-commissions-are-proposed-then-approved.md) keeps commissions with
  the people who approve them).
- **Their own, marked.** A manager's correction of their own day, or entry of
  their own missed shift, is audited as before with details beginning
  `Own day: `; of their own till, `Own till: `. An admin finds them on the
  Audit log screen (it has no text search): filter by the manager as the
  person who acted and by the action (`attendance.` for days, `till.correct`
  and `till.enter_missed` for tills), then read the details, which begin with
  those words.

The last alternative above ("Letting a manager correct their own day or a
peer's") is what the owner chose; the audit mark is what keeps it visible.
