# Schedule and attendance

> Plan the week, then let the tills record who actually worked and for how
> long. That record is what payroll pays against.

![Schedule: the week's grid, with hours worked per person per day](../images/schedule.png)

## What it does

The **Schedule** tab is one week per screen, a row per person and a column per
day. Everyone can see it. Managers and admins tap a cell to:

- **schedule** a shift ahead of time (start and end time);
- **cancel** a scheduled shift that didn't happen;
- when the scheduled and actual hours differ, **choose which one counts**,
  scheduled or actual;
- (Operations app only: an admin on anyone's day, a manager on their own, an employee's or another manager's)
  **correct a day** (after the fact, or while it is in progress), **add a day
  worked**, record that someone **started at HH:MM and is still working** with
  no till, or **give the shift to someone else**: see
  [Corrections after the fact](#corrections-after-the-fact).

Worked days show **WORKED** with the hours that will be paid.

## How it works

```mermaid
stateDiagram-v2
    [*] --> scheduled: manager schedules
    [*] --> in_progress: first till opens (unscheduled day)
    scheduled --> in_progress: first till opens (same row, promoted)
    scheduled --> cancelled: manager cancels
    in_progress --> worked: last till closes<br/>(or, with no till open, a correction gives it an end)
    worked --> in_progress: a till opens again the same day<br/>(Operations app: the day reopens)
    cancelled --> in_progress: a till opens on a day marked did not work<br/>(Operations app)
    worked --> worked: manager picks scheduled or actual hours<br/>(only while unpaid)
    worked --> [*]: paid through payment_items
    cancelled --> [*]
```

- The attendance ID is **deterministic**: `A_<yyyyMMdd>_<staff>`. A scheduled
  day and the till opening that day land on the **same row**, so a scheduled
  shift can never be paid twice.
- **Hours are wall-clock**, from the first till opening (or a start a manager
  corrected) to the last till closing. A cashier who runs cstore and vape from
  09:00 to 17:00 worked 8 hours, not 16. In the Operations app any stretch
  **longer than 30 minutes** in which the person had no till open is taken off
  (a split shift); 30 minutes or less, such as moving from one till to the
  other, counts as worked. With no such stretch the hours are exactly the old
  span ([ADR-0037](../adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md)).
  No time after the end of the day's own Toronto date counts
  ([below](#hours-from-tills-stop-at-midnight)).
- The **rate is snapshotted** (`rate_at_attendance`) when the day completes.
  A raise next month doesn't re-price this month. In the Operations app a
  person whose hourly rate is blank gets a **blank** snapshot, not 0 (the Apps
  Script app copies 0); a real rate of 0 is copied as 0
  ([ADR-0031](../adr/0031-a-day-with-no-rate-is-not-a-day-at-zero.md)). Rows
  already holding 0 are not rewritten.
- **`hours_basis`** records whether a manager chose `scheduled` or `actual`.
  Changing the clock times clears it (`rpcEditAttendanceTimes`, an admin call that no screen uses, and a correction in the Operations app both do), so the day gets reviewed again.

## Hours from tills stop at midnight

Operations app (card K9, the owner on Dec 11:
[ADR-0046](../adr/0046-hours-from-tills-stop-at-the-days-midnight.md)). *"Stop
the hours: a shift still open at midnight has its paid hours end at 12:00. The
till stays marked 'not closed' until a manager closes it with the real cash
count, and it shows as needing attention."*

- When the close completes a day, **no time after 00:00 Toronto on the date
  after the day's own** counts (`dayCap`; a 23- or 25-hour day on a clock
  change ends at its real midnight). Each till stretch is clipped to that
  instant **before** the 30-minute gap rule runs, and the day's end is no
  later than it (`capTills`). A reopened day's kept hours plus the tills opened
  since are counted the same way.
- The day's **`actual_end` is that midnight**, not the till's real end, so the
  recorded span is the paid span: *actual* on the "hours differ" flag pays the
  same hours, a day opened in *Correct this day* and saved unchanged keeps its
  times and hours (rule 7, card S1), and a reopen reads it as counted from its
  tills (a day stored before K9 too).
- **Said, not silent:** the notes gain *"Till closed at 08:10 on Fri Dec 11;
  paid hours stop at midnight: 15.00h."* and the `attendance.complete` audit
  row's `after` gains `cap` (`at`, `tillEnd`, `hoursUncapped`). A day whose
  tills all closed by its midnight is computed exactly as before and gets
  neither.
- **Not capped:** a correction typed by an admin or a manager (rule 7 keeps an
  end up to 24 hours after the start), *Add a day worked*, an entered missed
  shift, the admin time edit; scheduled hours; the till's own close time, cash,
  sales and reconcile. **Nothing stored is rewritten**: days completed before
  keep what they hold.
- **A day in progress with no till** (*Started at…, still working*) is not ended
  by anything: the next morning it still reads *still open: needs an end time*
  on the grid for a manager or admin, who gives it an end with a correction.

**Worked example 5 — a till left open overnight.** Cleo opens vape at 09:00 on
Thursday Dec 10 and goes home without closing it. Friday at 08:10 Ben (a
manager) sees *"Open since Thu Dec 10. Paid hours stopped at midnight. Count
the cash and close it."* on My Shift, counts the drawer and closes it for her.
The till's close time is 08:10 Friday; Cleo's Thursday is worked, 09:00 to
00:00, **15.00h** (not 23.17h), and its notes say why.

## Corrections after the fact

Until the move off Sheets, when the schedule did not match what happened an
admin edited the `attendance` tab by hand. The Operations app has no Sheet, so
it has a call of its own for this ([ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)):
`rpcGetAttendanceDay` to show a day, `rpcCorrectAttendance` to set it. It does
not exist in the Apps Script app, and the page offers it only when
`isOpsApp_()` is true.

**Who:** an admin, on anyone's day; a manager, on an **employee's** day, on
**their own** and on **another manager's**, never on an admin's or a payroll
admin's: *"A manager cannot correct an admin's day: ask an admin."* (card R4;
card R5, the owner on Dec 6: "A manager should be able to fix his shift also";
[ADR-0037](../adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md)). The
contract (`ops/contracts/rpc-ops.json`) lists both roles, the router enforces
it, the handler checks again, and the module checks whose day it is
(`actorMayFix`) from the session and the person's **current** role, read under
the staff row lock. A manager is shown the hours but no rate, no amount paid
and nothing owed for anyone else's day (as on the Staff screen); on **their
own** day they see their rate, what was paid and what they are owed
(`viewerCanSeePay`: everyone sees their own pay). A manager's correction of
their own day is audited like any other, with the details beginning **`Own
day: `**: on the Audit log screen an admin filters by that manager and the
action `attendance.` and reads the details. Payroll admins and employees see
the Schedule screen exactly as before; so does everyone inside Apps Script.

**Where:** on the Schedule screen, tapping a cell for **today or a past day**
(Toronto) shows, next to what the cell already offers:

- **Correct this day** on a day with a record, **Add a day worked** on an empty
  one;
- **Started at…, still working** on **today's** empty or scheduled cell: the
  day is in progress from that time with no till (someone covering who has no
  till). It ends when a manager or admin corrects it with an end time, or when
  that person's till closes, if they open one later (the close counts from the
  recorded start);
- **Give this shift to…** on a scheduled, in-progress or worked day
  ([below](#give-this-shift-to)).

A manager sees them on an employee's cell, on their own row and on another
manager's, never on an admin's or a payroll admin's (the page asks the staff
list for each person's role; a person whose role it does not know gets
nothing; the server refuses anyway). An earlier day still **in progress** reads *still
open: needs an end time* on the grid for a manager or an admin.

The correction sheet shows what is recorded, the till sessions that day
(company, start, end), what has been paid (not to a manager, but on their own day), and the hours the
entered times make. A day **in progress** offers *Still working* (change the
start), *Worked* (give it an end) and *Did not work*; with a till open it offers
only *Still working* and says *"A till is open: only the start can change now.
Close the till to give the day an end."* After saving it says what the person
is owed for that day, before and after (a manager on someone else's day: *Saved.*).

A correction sets the day to exactly what was entered (it is not a patch). The
rules, checked in this order:

1. The person exists, active or not (someone who has left can still be
   corrected), and the caller may act on their day (an admin; a manager on
   their own day, an employee's or another manager's).
2. The day is a real `YYYY-MM-DD`, today or earlier in Toronto, and not more
   than 370 days back. A future day is the schedule's job.
3. A reason of 3 to 300 characters, no control characters. It is the only
   record of why pay changed.
4. Refused while anything is paid against the day (voided payments do not
   count): undo the payment first. A manager is told it is paid, not how much
   (but on their own day, the amount).
5. The day becomes **worked**, **cancelled** (did not work) or **in
   progress**. While a till of that person is open that day, only *in
   progress* is accepted (its start can change; the till stays open): an end,
   or *did not work*, is refused with *"Close <name>'s till first."*. A day that
   is not already in progress can be made in progress only **today**, and only
   from an empty or scheduled day (*Started at…, still working*).
6. Scheduled times are blank (not scheduled, stored as blank) or `HH:MM`,
   both or neither, the end after the start.
7. A worked day needs its actual start and end (instants with their zone; the
   page sends Toronto time with Toronto's offset for that date). The end is
   after the start, at most 24 hours later and not in the future; the start is
   on that Toronto day or within 6 hours of it (a shift that began just before
   midnight). Hours are the span, rounded to cents of an hour; the pay basis is
   cleared so the day is reviewed again. **A worked day saved with its times
   unchanged keeps them** (card S1): the sheet shows and sends times to the
   minute, so a time that is the stored one without its seconds (08:00 for
   08:00:12) is the stored one; when both are, the day keeps its stored start,
   end and hours (a split day's hours too), and only the notes and the audit
   row record the save. Before, saving unchanged moved the hours by 0.01. The rate snapshot is kept; a day with
   no snapshot (blank, or the 0 a scheduled row is written with) takes the
   person's current rate, and stays **blank** when that is blank (never 0).
8. A day in progress needs its start only: an instant with its zone, not in
   the future, on that Toronto day or within 6 hours of it. Its end stays
   blank and its hours 0, as an in-progress day holds them; its rate snapshot
   is left as it is (the close takes it).
9. A day can be cancelled only when the person opened no till that day; its
   actual times and hours are cleared (it is paid nothing); the scheduled times
   stay as entered, so the record shows what was planned.
10. A missing day is created (`A_<yyyyMMdd>_<staff>`); an existing one is
    updated and marked modified. The person's staff row is locked first, the
    same lock a payment takes, so a correction and a payment of one person
    cannot overlap: either the payment sees the corrected hours, or the
    correction sees the payment and is refused. A till close locks the day, so
    a correction of the start and a close of the same day wait for each other:
    either the close completes the day from the corrected start, or the
    correction finds the day worked.
11. The reason is appended to the notes as `Corrected: <reason>`; notes are
    capped at 2,000 characters, keeping the newest text.
12. One audit row, `attendance.correct`, with the whole record before (blank
    when the day was created) and after, and the reason.
13. Till sessions, sales, payments and bonuses are never touched. Recorded
    hours may then differ from the tills' span: that is the point (a till
    opened late, a person who worked without one).

### Give this shift to…

The owner's "replace": person A's day moves to person B in one step, in one
transaction, with the same scheduled and actual times (`rpcCorrectAttendance`
with `giveTo`). The rules:

- A's day is **scheduled, in progress or worked**; A had **no till session**
  that day (the till's cash and sales are in A's name: *"Close that till if it
  is open, then correct the two days"*); **nothing is paid** against it.
- B has **no day** that day, or a **scheduled** one (its times are replaced by
  A's; the sheet says so) or a **cancelled** one; B had no till that day and
  nothing is paid against B's day. B is not A.
- The manager's whose-day rule applies to **both** people (either may be the
  manager themself or another manager; neither an admin). A reason is
  required. The audit row of the manager's own day begins `Own day: `.
- A's day becomes **cancelled**, its actual times and hours cleared, its
  schedule kept, the note *Given to <B>: <reason>*. B's day is created or
  updated with A's status and times (a worked day's hours are the span of its
  times; the pay basis cleared), the note *Taken over from <A>: <reason>*, and
  **B's own rate**, as a correction takes it: B's snapshot when it holds a real
  rate, else B's current rate, blank when that is blank; never A's.
- Two audit rows, `attendance.give` (A, with `givenTo`) and
  `attendance.take` (B, with `takenFrom`), each with the whole record before
  and after and the reason. Both staff rows and both days are locked, in id
  order, first.

## A day that reopens

Operations app only (card R4). When a person opens a till on a day already
**worked**, the day reopens: in progress again, the recorded start kept, the
end and hours cleared, the pay basis cleared (reviewed again), one audit row
`attendance.reopen` with before and after (and what was paid against it). On a
day marked **did not work** the day is in progress from the open, and the audit
row says it had been cancelled. Opening is never refused because of the day,
its pay or an earlier correction ([shifts and close](shifts-and-close.md#a-second-till-the-same-day)).

At the last close the hours run from the recorded start to the last close, less
every stretch over 30 minutes with no till open. Two refinements:

- **Hours set by hand are kept.** When the reopened day's recorded hours or end
  are not what its tills make from its start (a correction or a time edit; a
  chosen pay basis is not kept, it is reviewed again), the reopen keeps them:
  the next close counts **the kept hours plus the tills opened since the
  reopen**, from the kept end, with the same 30-minute rule. Both the reopen
  and the close write a line in the day's notes, so a person can see why the
  hours are what they are. If the start is changed after the reopen, the close
  counts all the day's tills again from the new start, and says so.
- **The rate snapshot is kept** when it holds a real rate, so a raise between
  the two closes does not re-price the first part (the Staff screen's re-rate
  decides that).

Pay is never lost and never paid twice: a reopened day is not owed while it is
in progress, and once completed is owed its new value less what was paid
([payroll](payroll.md)).

A shift that was never put in the app is entered from the Sales screen ([entering a shift after the fact](shifts-and-close.md#entering-a-shift-after-the-fact)): it creates or completes the person's day as a close would, and never changes the hours of a day already worked.

**Worked example 1 — someone left early and the other person stayed.** Cleo
(cstore, $20/h) and Eli (vape, $18/h) both closed at 17:00 on Monday. Cleo in
fact left at 14:00 and Eli stayed until 19:00. The admin opens Cleo's Monday,
sets the actual end to 14:00, reason "Left at 14:00, Eli covered": 8 h → 5 h,
owed for the day $160.00 → $100.00. Then Eli's Monday, end 19:00: 4 h → 6 h,
$72.00 → $108.00. Payroll shows exactly those amounts.

**Worked example 2 — a no-show and a stand-in.** Dara was scheduled 10:00 to
18:00 on Tuesday and did not come; Eli covered and was never scheduled. The
admin opens Dara's Tuesday, chooses *Did not work*, reason "Did not come; Eli
covered": the day is cancelled and paid nothing, the schedule still shows
10:00 to 18:00. Then Eli's empty Tuesday, **Add a day worked**, 10:00 to 18:00:
the day is created as worked, 8 h at $18/h, owed $144.00.

**Worked example 3 — a split shift.** Maya ($20/h) opens cstore at 9:00 and
closes it at 13:00: her day is worked, 4 h, $80. She opens vape at 16:00: the
till opens and her day is in progress again from 9:00. She closes vape at
20:00: 9:00 to 20:00 is 11 hours, less the 3 hours (13:00 to 16:00) with no
till open: **8 h, $160**. Had she opened vape at 13:30, the 30 minutes would
count: 9:00 to 20:00, 11 h. If $50 had been paid for the morning before she
came back, she is owed $110.

**Worked example 4 — give this shift.** Sam is scheduled 16:00 to 22:00 on
Friday and swaps with Maya, who has nothing that day. Daniel (a manager) taps
Sam's Friday, **Give this shift to…**, chooses Maya, reason *Swapped shifts*.
Sam's Friday reads *cancelled*, schedule 16:00–22:00, note *Given to Maya Chen:
Swapped shifts*; Maya's Friday is scheduled 16:00–22:00, note *Taken over from
Sam Patel: Swapped shifts*. Had Maya been scheduled 09:00–13:00, the sheet would
have said *"Maya Chen's scheduled 09:00–13:00 is replaced."* Had Sam opened a
till that Friday, it would be refused: the till's cash and sales are in Sam's
name.

## Data

| Tab | Reads | Writes |
|---|:-:|:-:|
| `attendance` | ✓ | ✓ |
| `staff` (rate) | ✓ | |
| `payment_items` (is it paid?) | ✓ | |

## Rules it must not break

- **No change to a paid day.** Adjusting hours on a day with any payment
  against it is refused with the amount already paid; undo the payment first.
- **Every change is audited** with before and after (`attendance.adjust_hours`,
  time edits).
- **Cancelled days are ignored by payroll.**
- **A correction never touches a paid day or any money record**, never gives
  an end to a day whose till is open, and a blank rate stays blank.
- **A manager never corrects an admin's or a payroll admin's day**
  (Operations app), and never sees anyone's pay on these sheets but their own;
  a correction of their own day is marked `Own day: ` in the audit log.
- **Opening a till is never refused because of the day** (Operations app): a
  worked day reopens; what was paid stays paid.
- **A blank rate is never snapshotted as 0** (Operations app): the till close
  stores it blank, and the Schedule calls answer `rateAtAttendance: null` for
  such a day. Everything else the close writes is as before. The Schedule cell
  sheet shows no rate and is unchanged in both apps.
- **The names stay beside the days, and only whole days show** (Operations app, cards S3 and K6): the
  Schedule grid is as wide as its columns (a 64 px name column and seven days), because the name cell is
  `position: sticky; left: 0` and a sticky element cannot leave the box it sits in. The scroll box is a size
  container; the days share what the names leave of it equally, N to the screen: the most that keep a day 88 px
  wide (what `SCHEDULED` and `09:00–23:00` need at 12 px): 2 below 328 px of box (a 320 phone), 3 from 328 (360,
  375 and 390 phones), 4 from 416, and all 7 from 680, where nothing scrolls. Scrolling snaps to days and a stop
  lands beside the names. Nothing a cell says leaves it: its text wraps, a status pill wraps (`IN / PROGRESS`) rather
  than runs on, and the differ flag reads `⚠︎ hours differ` (the old `sched≠worked` ran into the next day). A cell is
  44 px or more high; the whole cell is the tap target. A week opens with today's column beside the names (the last
  whole run when today is near the end), another week at its Monday; a line says the days scroll. In Apps Script the
  grid is byte for byte what it was (`ui-schedule-phone` holds it against a frozen copy).
- **Save on the cell sheet says what happened and never loses a shift** (Operations app, card K7): nothing is sent
  until what was typed is a shift. Both times are required; each is a 24-hour time (`H`, `HH`, `H:MM` or `HH:MM`,
  sent as `HH:MM`); the end is after the start (an end equal to or before the start is refused, not read as an
  overnight shift: the pay code would read `17:00` to `09:00` as 16 hours, and a correction needs the end after the
  start). The boxes are the phone's own time picker; the script checks anyway. A refusal is one plain sentence under
  the boxes; the sheet stays open and no call is made. A blank Save is refused (*"Type a start and an end time. To
  remove this shift, use Cancel shift."*) and never cancels. A change is **one call**, `rpcScheduleShift`, which the
  server already applies in place to the day's row (a cancelled day comes back), so a refusal by the server loses
  nothing and is shown under the boxes; the old "cancel as `Replaced`, then schedule" is gone from this app. The toast
  says what happened: *Scheduled 09:00–17:00*, *Changed to 10:00–18:00*; unchanged times close the sheet with *No
  change* and call nothing. A stored time that is not `HH:MM` (the server has never checked) opens as an empty box with
  *Recorded as … Pick the times again and save to fix it*. Apps Script keeps its text boxes and its old Save, call for
  call (`ui-schedule-save` holds it against a frozen copy). The server still accepts any text as a time (old app and
  new alike): the check is the screen's.

## Code map

| What | Where |
|---|---|
| Server | `src/Attendance.gs`: `openOrPromote_`, `schedule_`, `complete_`, `cancel_`, `adjustHours_`, `editActualTimes_` |
| RPC | `src/WebApp.gs`: `rpcGetWeekSchedule`, `rpcScheduleShift`, `rpcCancelScheduledShift`, `rpcAdjustAttendanceHours`, `rpcEditAttendanceTimes` (admin; no screen calls it) |
| UI | `src/Index.html`: `renderScheduleTab`, `editScheduleCell` |
| Corrections (Operations app) | `ops/src/modules/attendance-corrections.ts` (`getDay`, `correct`, `give`, `actorMayFix`, `whoseDayRefusal`, `payHiddenFor`, `markOwn`), `ops/src/rpc/handlers/attendance-corrections.ts`; page: `scheduleCellOffers_`, `managerMayFix_`, `scheduleTarget_`, `scheduleRoles_`, `scheduleStillOpen_`, `torontoInstant_`, `openDayCorrection_`, `openStartedStill_`, `openGiveShift_` |
| A day that reopens (Operations app) | `ops/src/modules/attendance.ts`: `openOrPromote` (calls `reopen`), `complete`, `dayHours`, `splitGapMs`, `SPLIT_GAP_MS`; `ops/src/modules/till-sessions.ts` `open` (the `-2` id) |
| Hours stop at midnight (Operations app) | `ops/src/modules/attendance.ts`: `dayCap`, `capTills`, `capNote`, used by `complete` and `reopen` |

## Tests

| Suite | Holds |
|---|---|
| `ops/test/attendance-corrections.test.ts` | corrections: the two owner cases end to end with payroll; through the real router; every rule with an accepting and a refusing case; the audit row; nothing else moves; two corrections at once, and a correction racing a payment |
| `ops/test/manager-corrections.test.ts` | card R4: who may act on whose day (all four calls, every role, the current role), no pay shown to a manager, a day in progress (its start with the till open, its end once closed), "started at, still working", "give this shift" (each rule accepting and refusing, the two audit rows), races with a payment and between two gives |
| `ops/test/manager-own-day.test.ts` | card R5: a manager's own day and another manager's accepted, an admin's and a payroll admin's refused, by each role, for the four calls and both people of a give; pay shown on their own day only, the paid-day words; the `Own day: ` audit mark; the current role mid-session |
| `ops/test/second-till.test.ts` | card R4: the hours table (the old span against the new rule), a second till and the same till again through the real router, a cancelled day, a corrected day reopened, pay end to end, two opens at once, a correction racing a close, and every report for a day with two tills |
| `ui-schedule-corrections` | the correction controls for an admin, and for a manager on an employee's cell, their own row and a manager's (card R5), never an admin's, in the Operations app; a manager's own day with their pay; today or earlier; "started at", "give this shift", "still open"; Toronto instants across both clock changes; the Apps Script grid and cell sheet byte for byte a frozen copy for every role, and its old calls unchanged |
| `ops/test/midnight-cap.test.ts` | card K9: hours from tills stop at the day's Toronto midnight (each case in [shifts and close](shifts-and-close.md#tests)); a capped day saved unchanged keeps its hours; a typed correction past midnight is not capped |
| `ops/test/day-correction-unchanged.test.ts` | card S1, through the real router: a day closed at 16:00:37 and opened at 08:00:12, corrected with the times the sheet sends (to the minute), keeps its times to the second and its hours; a real edit still changes them |
| `ops/test/attendance.test.ts` | the Operations app's port of the schedule calls |
| `ops/test/no-rate.test.ts` | the till close stores a blank rate blank, a real 0 as 0 and a rate as itself, every other column as before; the Schedule answers for people with a rate pinned against the pre-change code (card P4-11b) |
| `ui-phone` | card S3: the name cell still `position: sticky; left: 0`; the grid's own rules moved to card K6 |
| `ui-schedule-phone` | card K6: the CSS under `html.ops-app` (whole days: the number of days to the screen worked out from the rules for every width 320 to 1400, at least 88 px a day and the most that fit; snapping; 44 px cells; no text under 12 px; wrapping inside the cell); Apps Script's grid byte for byte the frozen `_lib/schedule-grid-before-k6.txt` for every role and week and no extra statement; the Operations app's grid is that grid but for the differ flag's words and the line saying the days scroll; the same cells tappable for the same roles; today beside the names on this week, Monday on another, behind `isOpsApp_()` |
| `ui-schedule-save` | card K7: Save on the cell sheet in the Operations app: a blank or one-box Save, a bad time (`25:00`, `9am`, `9:5`…) and an end not after the start call nothing and say why under the boxes; `9`, `09`, `9:30` are sent as `HH:MM`; a change is one `rpcScheduleShift` call, never a cancel; a refusal by the server loses nothing; the toast says what happened, never a bare Saved; unchanged times call nothing; a stored non-time opens and can be fixed; the boxes are `type=time`, 44 px, text 12 px or more; Apps Script's sheet and calls are the frozen `_lib/schedule-save-before-k7.txt`, case for case |
| `ui-no-rate` | the Schedule cell sheet byte-identical to a frozen copy in both apps, for every role |

The Apps Script side has no dedicated suite yet; attendance is exercised
through the close (`wiring`, `lotto-payout`) and payroll. A suite for the
state machine and the paid-day guard is on the
[backlog](../guides/docs-process.md#known-gaps).

## History

- **Dec 11, 2026 (card K9, the owner):** hours counted from tills stop at the end of the day's own Toronto date; the
  day's end is that midnight, its notes and audit row say so; typed corrections are not capped; nothing stored is
  rewritten ([ADR-0046](../adr/0046-hours-from-tills-stop-at-the-days-midnight.md)).
- **Dec 11, 2026 (card K7, a design review of the live app):** Save on the Schedule's cell sheet said *Saved* when
  nothing was saved (both boxes blank), cancelled a shift when its boxes were cleared, cancelled before asking for the
  new times (a refusal left the shift gone) and took free text for times. Now (Operations app only): both times
  required and checked, an end not after the start refused, the phone's time picker, one call to change a shift in
  place, and a toast that says what happened. Apps Script is unchanged.
- **Dec 11, 2026 (card K6, the owner):** the Schedule on a phone, in the Operations app. The owner, the day
  after going live: "a bit difficult to operate". At 390 wide a flag ran out of its day into the next, a time was
  cut by the screen's edge, today was off to the right and three days and a sliver of a fourth showed (9 labels
  past their cell on the test week, measured). Now: whole days only (3 at 390, 2 at 320), snapping; a narrower
  name column; labels that wrap inside their cell (`⚠︎ hours differ`); the week opens at today; a line says the days
  scroll; 0 labels past their cell. Apps Script is unchanged.
- **Dec 2026 (card S1):** opening a day's correction and saving it unchanged no
  longer moves its hours by 0.01 (the server compares before writing).
- **Dec 6, 2026 (card S3, the mobile review):** on a phone the name column stays in
  view while the grid scrolls sideways (it had never stayed: 618 px of grid in a 288 px
  box); names wrap; the grid shows that it scrolls.
- **Dec 6, 2026 (card R5, the owner):** a manager may correct their own day
  and another manager's (never an admin's or a payroll admin's), with their
  own pay shown on their own day; the audit row of their own day begins
  `Own day: `
  ([ADR-0037](../adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md#changed-dec-6-the-owner)).
- **Dec 2026 (card R4, Operations app):** a worked or cancelled day reopens when
  a till opens again; the last close takes off any stretch over 30 minutes with
  no till open; hours set by hand are kept across a reopen. A manager can
  correct an employee's day, including one in progress, start a shift *still
  working*, and give a shift to someone else
  ([ADR-0037](../adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md)).

- **Nov 2026 (the owner, Nov 28):** one set of words for a missing pay rate.
  The day-correction sheet and the missed-shift preview said *none recorded*,
  *no rate recorded* and *no pay rate recorded*; they now say **no rate set**,
  as Payroll and My Pay do. The day's own rate on the correction sheet now
  checks for a blank, so a real rate of 0 reads $0.00/h (it read *none
  recorded* before).
- **P4-10 (Operations app):** an admin corrects a past day, or adds a day
  worked, after the fact (`rpcGetAttendanceDay`, `rpcCorrectAttendance`).
- **P4-11b (Operations app):** a day completed for a person with no rate stores
  a blank rate, not 0 ([ADR-0031](../adr/0031-a-day-with-no-rate-is-not-a-day-at-zero.md)).

- **Batch 4:** schedule grid in the web UI.
- **Batch 2:** attendance as the payroll source of truth; completes on the last
  close.
