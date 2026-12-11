# 0046. Hours counted from tills stop at the day's midnight; the till still needs a person's count

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [schedule and attendance](../components/schedule-and-attendance.md), [shifts and close](../components/shifts-and-close.md)

## Context

A day's paid hours are worked out when its last till closes: from the day's
start to the latest till end, less any stretch over 30 minutes with no till
open ([ADR-0037](0037-a-day-can-reopen-and-a-manager-can-correct-it.md)).
Nothing closes a till by itself, and nothing can: a till closes with a cash
count, and the count is what reconcile, the handover and the variance are
measured against. So a till forgotten open overnight and closed at 08:10 the
next morning paid its cashier through the night: about 23 hours for a 09:00
start. The docs fixture has exactly such a till (the cstore session of Nov 20,
closed the next morning in a parity case: 24.97 hours).

The owner, asked on Dec 11 whether anyone works past midnight: *"No overnight
shifts"*, then *"if so auto close at 12.00"*. Asked what should happen at
12:00 midnight, from four choices, the owner chose: **"Stop the hours: a shift
still open at midnight has its paid hours end at 12:00. The till stays marked
'not closed' until a manager closes it with the real cash count, and it shows
as needing attention."**

## Decision

1. **The cap.** For a day's hours counted from its tills, no time after the
   end of that attendance row's own Toronto date counts: 00:00 Toronto on the
   next date (`dayCap`, from the engine's Toronto helpers, never the device's
   or the server's zone; on the clock-change days that is a 23- or 25-hour
   day's real end). Each till stretch is clipped to end no later than that
   instant before the 30-minute gap rule runs, and the day's end is no later
   than it (`capTills`). A day whose tills all closed by its midnight is
   computed exactly as before, to the cent.
2. **Where it applies:** everywhere hours are counted from till times: the
   close (`attendance.complete`, including the kept hours of a reopened day,
   where the tills opened since are counted up to the midnight) and the
   reopen's check of whether a day's hours were counted from its tills (a
   capped day, and a day stored before this decision, both read as counted
   from its tills).
3. **What `attendance.actual_end` holds** for a capped day: the midnight, not
   the till's real end. So the day's recorded span is its paid span (choosing
   *actual* hours on the Schedule pays the same 15 hours, never 23), a day
   opened in *Correct this day* and saved unchanged keeps its times and hours
   (card S1) and is not refused as longer than 24 hours, and the reopen sees
   the day as counted from its tills. The till's own `end_time` is the real
   close.
4. **It is said, not silent.** When a till of the day ended after the
   midnight, the day's notes gain one sentence (*"Till closed at 08:10 on Fri
   Dec 11; paid hours stop at midnight: 15.00h."*) and the `attendance.complete`
   audit row's `after` gains `cap`: `{ capped, at, tillEnd, hoursUncapped }`.
   A day the cap did not touch gets neither.
5. **It shows as needing attention** (Operations app): on My Shift a till whose
   day is before today in Toronto says *"Open since Thu Dec 10. Paid hours
   stopped at midnight. Count the cash and close it."*, on the holder's own
   card and on the card a manager or admin closes it from.
6. **Nothing stored is rewritten.** Days already completed keep what they
   hold; there is no backfill and no migration.

## Consequences

- ✅ A till left open overnight no longer pays the night, and nothing has to
  run at midnight for that to be true.
- ✅ The till's cash, sales, variance and reconcile are untouched: the close is
  still the real close, by a person, with a count.
- ✅ The day says why its hours are what they are (notes and audit row).
- ⚠️ A day's `actual_end` can now be earlier than its last till's `end_time`.
  That is deliberate: `actual_end` is the paid end.
- ⚠️ The old app (frozen) does not cap. The one parity case that closes a till
  the next morning is compared through one declared rule
  (`MIDNIGHT_CAP_RULE`, `ops/parity/deliberate.ts`).
- ⚠️ A till opened before 01:00 on the fall-back day (a 25-hour day) and left
  open to midnight makes a day over 24 hours; *Correct this day* refuses to save
  such a day unchanged (rule 7: at most 24 hours). Not expected in a store with
  no overnight shifts.

## What it does not cover

- **A correction typed by a person** (*Correct this day*, *Add a day worked*,
  *Enter a shift that was not put in*, the admin time edit): a deliberate entry
  keeps the old rule, an end up to 24 hours after the start. It is not capped.
- **A day in progress with no till** (*Started at…, still working*): nothing
  ends it automatically. The next morning it is still in progress and the
  Schedule grid reads *still open: needs an end time* for a manager or an
  admin, who ends it with a correction.
- Scheduled hours.

## Why no scheduled job

The cap is computed at the close, from the day's own date, so it cannot be
missed (a Worker schedule that did not run), cannot run twice, and needs no
clock but the close's own. A job at midnight would have to close or rewrite
something; the close already rewrites nothing that was not its own to write.

## Alternatives considered

- **Close the till too, at midnight, with blank figures** (the owner's *"auto
  close at 12.00"* taken literally): a close without a count is not a close.
  Reconcile, the handover and the variance would all read a till that nobody
  counted, and the person who comes in at 08:00 finds the cash in a till marked
  closed. Not taken.
- **Set a typed Schedule end to midnight only**: pays the right hours only for a
  day someone scheduled, and only if they typed the end; an unscheduled day
  (most of them) would still pay the night. Not taken.
- **Leave it as it is** (a manager corrects the day by hand): relies on someone
  noticing a 23-hour day before payroll runs. Not taken.
