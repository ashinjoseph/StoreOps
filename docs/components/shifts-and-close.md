# Shifts and the close

> A cashier opens a till, works the shift, and closes it in one sheet. The app
> works out what the drawer should hold and says at once whether it balances.

| My Shift | The close sheet |
|---|---|
| ![My Shift tab with the cstore till open](../images/shift.png) | ![Close sheet with a lotto payout netted into cash sales](../images/close-sheet.png) |

## What it does

**My Shift** shows one card per counter the cashier is allowed to run. Opening
a till confirms the float ($250 cstore, $100 vape by default). At the end of the
shift the cashier fills in the **close sheet**:

- **Cash sales** and **card sales** from the till's end-of-day report. A till
  that splits cards asks for credit and debit; cstore on ePOS asks for one card
  total.
- **Misc sales** (collapsed by default) for anything rung up outside the POS.
- **Lotto reserve** (cstore only): the pot is counted, and a count that differs
  from the last one needs a reason.
- **Cash counted in till.**

The summary at the bottom updates as they type: expected cash, what the pot
contributed, the variance, and where the counted cash goes (float stays, the
rest is **in hand** until it is handed over).

The screenshot shows the hard case. A $900 winning ticket was paid that shift,
so cash sales are **−$180** (the **−** button exists because phone number pads
have no minus key). The pot went from $500 to $300 and fed $200 to the drawer.
$250 + (−$180) + $200 = $270 expected; $270 counted; **+$0.00**.

## How it works

```mermaid
stateDiagram-v2
    [*] --> scheduled: manager schedules (optional)
    scheduled --> in_progress: first till opens
    [*] --> in_progress: first till opens
    state in_progress {
        [*] --> open
        open --> closed: close sheet submitted
        closed --> [*]
    }
    in_progress --> worked: LAST open till closes<br/>hours = recorded start → last close,<br/>less gaps over 30 min (Operations app)<br/>rate snapshotted
    worked --> in_progress: a till opens again the same day<br/>(Operations app: the day reopens)
    worked --> [*]
```

1. `rpcOpenShift` → `TillSessions.open` creates `CST-` or `VAP-<date>-<staff>`
   and creates or promotes today's `attendance` row. The ID is deterministic,
   and a till already open refuses a second open, so a double tap can't open
   two sessions. In the Operations app the same person may open the same till
   again later the same day: the next session is `CST-<date>-<staff>-2`, then
   `-3`; and a day already worked (or marked did not work) **reopens**
   ([a second till the same day](#a-second-till-the-same-day)).
2. `rpcCloseShift` → `TillSessions.close` computes:

   ```
   reserve_fed   = last close's pot balance − this close's pot balance  (cstore only)
   expected_cash = float + cash_sales + misc_cash − cashback + reserve_fed
   variance      = counted − expected     → OK / minor / investigate
   ```

   writes the `sales` row (one card shape per row, see
   [ADR-0005](../adr/0005-card-shapes-are-mutually-exclusive-columns.md)), and,
   if this was the person's last open till, completes the attendance.
3. The client then calls `rpcReconcileDay(auto)`, which reconciles the day and
   sends the close message ([reconcile](reconcile.md),
   [notifications](notifications.md)).

The variance bands come from `variance_ok_threshold` and
`variance_minor_threshold` in config.

## A second till the same day

Operations app only (card R4, [ADR-0037](../adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md));
the Apps Script app refuses these opens, and the parity run declares the
difference once (`SECOND_OPEN_RULE`).

- **One person can work both tills in a day, and the same till twice.** Maya
  closes cstore at 13:00 and opens vape at 16:00: the till opens. My Shift
  already offers the open button on a closed till after the first close.
- **The day reopens.** A worked day goes back to in progress: the recorded
  start is kept, the end and hours are cleared, the pay basis is cleared (the
  day is reviewed again), and one audit row `attendance.reopen` keeps the day
  before and after. A day marked *did not work* becomes in progress from the
  open, with an audit row that says it had been cancelled. **Opening is never
  refused** because of the day, its pay or an earlier correction.
- **The hours** at the last close run from the recorded start (the first open,
  or a start a manager corrected) to the last close, **less every stretch over
  30 minutes with no till open**: cstore 9:00–13:00 then vape 16:00–20:00 is 8
  hours, not 11. Moving between tills (30 minutes or less) counts as worked.
  With one session, or sessions that overlap or touch, the hours are exactly
  what they always were.
- **Pay already made stays made.** A part-paid or paid day that reopens is owed
  only what the completed day is worth beyond what was paid; while it is in
  progress it is not owed at all. A raise between the two closes does not
  re-price the day.
- **A day whose hours were set by hand** (a correction) keeps those hours when
  it reopens; the next close adds the tills opened since, and the day's notes
  say so. See [schedule and attendance](schedule-and-attendance.md#a-day-that-reopens).

Sales, reconcile, commissions, cash held and the no-login report count each
session once, whoever and whenever: two sessions of one person in a day are two
rows, two reconcile windows, two shifts of cash held.

## Corrections after the close

Until the move off Sheets, when a cashier mistyped a figure at close (the cash
counted, the cash sales, a card total with a slipped digit) an admin fixed the
`till_sessions` and `sales` tabs by hand, often without recomputing what
depends on them. The Operations app has no Sheet, so it has two calls of its own
for this ([ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)):
`rpcGetTillCorrection` shows a closed till, `rpcCorrectTillSession` sets its
figures. Neither exists in the Apps Script app (its `TillSessions.edit` is
called by no screen and recomputes only part of the close), and the page offers
them only when `isOpsApp_()` is true.

**Who:** an admin or a manager (card R5, the owner on Dec 6: "Till money
correction: give to manager also";
[ADR-0037](../adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md#changed-dec-6-the-owner)).
The contract (`ops/contracts/rpc-ops.json`) says so, the router enforces it,
and the handler checks again. Whose till, by its cashier's **current** role
(read under the cashier's staff-row lock), by the rule of a day's correction
(`actorMayFix`): an admin, anyone's; a manager, their own, an employee's or
another manager's, never an admin's or a payroll admin's: *"A manager cannot
correct an admin's till: ask an admin."* A manager's correction of their own
till is audited with the details beginning **`Own till: `** (on the Audit log
screen: filter by that manager and the action `till.correct`). Payroll admins
and employees see the Sales screen exactly as before; so does everyone inside
Apps Script.

**What a manager sees on the sheet:** everything an admin sees about the till,
its cash and its sales. Commissions are hidden from a manager
([commissions](commissions.md#who-sees-commissions)): instead of which runs
cover the day (their weeks and what became of them) the sheet says only *A
commission run covers this day: an admin or payroll admin will re-run it.*, and
after saving *A commission run covers this day and used the old sales figures:
an admin or payroll admin will re-run it.* The server sends a manager no run,
week or state (`commissionsFor`: `commissionsHidden`, `commissionRunCovers`).

**Where:** on the Sales screen, each till of the selected day shows **Correct
this till** to an admin or a manager (the Sales day is the screen that lists every closed till to an
admin; the History screen lists payments, not tills). The sheet shows who,
which till and the day; what is recorded now (the entered figures, expected
cash, the variance and its status, cash removed, the total); the cash from this
till already handed over; whether the day has been reconciled and which
commission runs cover it. Its inputs are the close sheet's, in the close
sheet's words and order and in the row's card shape, prefilled. As the admin
types it previews the variance and the total; after saving it shows the
server's figures: *Variance $A → $B. Cash removed $C → $D. Day's total $E → $F.*
A blank figure is shown in words (*not counted*, *not entered*), never as $0.00.

A correction sets the session and its sales row to exactly what a close with
those figures would have stored. The arithmetic is the close's own: `close`
and the correction both call `closeFigures` in `ops/src/modules/till-sessions.ts`.
The rules, in this order:

1. The session exists and is closed (or validated). An open till is refused:
   *This till is still open: close it instead.* The session row is locked, then
   its sales row, then the cashier's staff row.
2. A reason of 3 to 300 characters, no control characters.
3. Not more than 370 days ago.
4. Every figure is blank or a number, rounded to cents, and checked as the close
   checks it, with the close's messages: the cash counted is required and 0 or
   more; cash sales may be negative only on cstore (a lotto payout); expected
   cash may not come out below zero; a reserve count away from the expected
   balance needs its reason. The opening float is required, 0 or more. A blank
   figure is stored **blank (NULL), never 0**; it counts as 0 where it is
   summed. A blank reserve count means *not counted*: nothing is fed from the pot.
5. One card shape (ADR-0005): credit and debit, or one card total, never both
   (*Send one card shape.*). A row keeps its shape, or changes to the shape its
   till reports on that business date: for cstore, credit and debit before
   `cstore_epos_from` and one total from that day on; otherwise the till's
   `<company>_card_split`. The other shape's columns are stored blank.
6. Everything the close derives is derived again: expected cash, variance,
   variance status, cash removed, the lotto figures and the total. What the
   close took from settings is taken from that day where the session records
   it: the float left in the drawer is the session's own, and the pot's previous
   count is the count of the cstore close before this one. The variance
   thresholds are today's settings. Who, when, the till, the day and the status
   never change.
7. Cash already handed over from this till (voided handovers excluded) may not
   exceed the corrected cash removed: *Cannot correct: $X from this till has
   already been handed over. Void the handover first.* A handover draws on
   particular sessions (`cash_handover_items`), so the rule is per session; a
   handover locks the cashier's staff row, which the correction locks too, so
   the two cannot overlap.
8. A session with no sales row gets the row a close would have written.
9. One audit row, `till.correct`, with the whole session and sales row before
   and after, and the reason (begun `Own till: ` when a manager corrects their
   own till).
10. The reason is appended to the notes as `Corrected: <reason>`, capped at
    2,000 characters, keeping the newest text.
11. Nothing else is written: attendance, payments, bonuses, handovers,
    commission runs and reconcile results are untouched, no message is sent,
    and the sales row keeps its id and place. The answer says what is now
    stale: a reconcile result for that till and day (*run the reconcile for it
    again*: [Running a past day again](reconcile.md#running-a-past-day-again)), each commission run whose week contains the day when the sales
    figures changed, and the next cstore close when the
    reserve count changed (its expected cash was measured against the old count).
    Since card R6 an admin's sheet says *A commission run covers this day:
    recalculate that week on the Commissions screen.*, where the week is marked
    **Sales changed since this run**
    ([Recalculating a week](commissions.md#recalculating-a-week-operations-app)).
    Since card R10 the answer also says what the change did to that week's
    commission, by the recalculation preview's own code on the sales just
    written: an admin reads *&lt;name&gt; was paid $X more commission for the
    week of &lt;Monday&gt; than the corrected sales give. Nothing is taken back
    automatically.* for each person paid too much, and *The week of
    &lt;Monday&gt; needs recalculating: open Commissions.* for any other
    difference; a manager reads only *This correction changes a commission for
    the week of &lt;Monday&gt;, and one was already paid: tell an admin.* or
    *…: an admin or payroll admin will recalculate it.* (no figure, no name,
    no rule, their own till included). Nothing would change: no line. The audit
    row keeps it under `after.commission`. It is worked out only when a sales
    figure changed and a run covers the day (nine reads and a savepoint), and
    its failing never undoes the correction: an admin then reads *The
    commission could not be checked: look at the Commissions screen.*
12. A correction that changes nothing writes nothing.

**Worked example — a cash count typed as 1,520.00 that was 1,250.00.** Dara
closed the vape till on Saturday: float $100.00, cash sales $1,150.00, credit
$300.00, debit $200.00, and typed the count as $1,520.00. The close stored
expected cash $1,250.00, a variance of +$270.00 (*investigate*) and $1,420.00
cash removed, so Cash Handling showed Dara holding $1,420.00. The admin opens
the till from Sales, sets *Cash counted in till* to 1250.00, reason "Count
typed as 1,520.00; it was 1,250.00". The sheet answers *Variance $270.00 →
$0.00. Cash removed $1420.00 → $1150.00. Day's total $1650.00 → $1650.00.*; the
variance status is *OK*, and Dara now holds $1,150.00: exactly $270.00 less. If
Saturday had been reconciled, the sheet adds *This day was reconciled on the old
figures: run the reconcile for it again.*

## Entering a shift after the fact

Someone worked a shift and the till was never opened or closed in the app (the
tablet was down, the shift was covered at short notice). Until the move off
Sheets an admin typed the `till_sessions` and `sales` rows into the Sheet by
hand (the first import of real data found such rows, and sales rows with no
session). The Operations app has no Sheet, so it has two calls of its own
([ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)):
`rpcPreviewMissedShift` runs every rule and all the arithmetic and writes
nothing; `rpcEnterMissedShift` writes the shift. Neither exists in the Apps
Script app.

**Who:** an admin, or a manager for their own shift, an employee's or another
manager's, never an admin's or a payroll admin's (card R4; card R5; the
contract, the router and the handler each check, and the server reads the
person's current role). A manager's person list holds themself, the employees
and the managers; a manager is shown the hours, never a rate or an amount owed,
except on their own shift (their own pay). The audit row of a manager's own
shift begins `Own day: `, and a manager's answer names no commission run, only
whether one covers the day. Payroll admins and employees see the Sales screen
exactly as before.

**Where:** on the Sales screen, the selected day shows **Enter a shift that was
not put in** under its tills when the day is before today, and a range with no
sales at all shows it under *No sales in this range* (the sheet then starts on
yesterday; its day can be changed). The sheet asks who (everyone, inactive
people marked), which till, the business day, the start and end in Toronto time,
then the till's close figures in the close sheet's words and order and in that
day's card shape, the notes and a reason. As the admin types, it asks the server
for a preview and shows the variance and its status, cash removed, the total and
what happens to the person's day, or the server's refusal word for word.

An entry writes what an open followed by a close would have left: the session
(closed), its sales row and the day's attendance, together. Every derived figure
comes from `closeFigures`, as for a close and a correction. The rules, in order:

1. The person exists (active or not). Their staff row is locked first, as a
   payment, a schedule correction and a handover lock it.
2. The till is cstore or vape. The person need not be authorised for it now
   (authorisations change); the answer says when they are not, and the sheet
   asks *Are you sure?*
3. The day is real and **before today in Toronto** (*Open and close today's till
   on the Shift screen.*), not in the future, not more than 370 days back.
4. Start and end are instants with their zone; the end after the start, at most
   24 hours, not in the future; the start on that business day in Toronto or
   within 6 hours of it (the schedule correction's rule: 23:30 to 07:30 stays on
   its day). Hours are the time that passed, so on a clock-change day a 00:00 to
   12:00 shift counts 11 or 13 hours.
5. A reason of 3 to 300 characters, no control characters.
6. **No overlap on the till:** another session of that till (open or closed, any
   person) that overlaps is refused: *The vape till already has a shift from
   09:00 to 17:00 that day (Dara Vance).* Touching ends are fine; two shifts on
   one till that do not overlap are normal. One person still has one shift per
   till per day (the session id is the open's, `VAP-<date>-<staff>`). The entry
   takes the advisory lock an open of that till takes, so the two are
   serialised and the second sees the first.
7. The same person on the other till at the same time is allowed (one person
   may run both tills) and reported.
8. The figures are read and checked as a correction reads them, and refused
   with the close's messages; the card shape is the one that till reports on
   that date (cstore: credit and debit before `cstore_epos_from`, one total from
   it). The opening float is required. A blank figure is stored **blank, never
   0**; a blank reserve count is *not counted*.
9. The session is closed, with the given times and day; the float left in the
   drawer is **today's setting** (the answer says so: nothing records the one
   in force that day); the notes end *Entered after the fact: (the reason)*. On
   cstore the pot's previous count is the count of the cstore close just before
   this shift's end, and the answer names the next cstore close after it, whose
   expected cash was measured without this one.
10. The sales row is the one a close writes (written directly, not through
    `sales.write`, which would add an audit row of its own).
11. The day's attendance: none, so it is created *worked*: hours = the span, the
    person's current rate (a blank rate stays blank, never 0); *scheduled* or
    *cancelled* becomes *worked* with these times, the scheduled times kept and a
    rate above 0 kept; already *worked*: **the hours are not changed**, the
    session is attached, and the answer says *The day's hours were left at N:
    correct the day on the Schedule screen if they should change* with the span
    both shifts would make; *in progress* is refused: *Close (name)'s till
    first.* A day with money paid against it is never changed.
12. One audit row, `till.enter_missed`, with the whole session, sales row and day
    as stored, and the reason. Nothing is sent anywhere: no WhatsApp message, no
    Clover call, no reconcile.
13. The answer says what went stale, as a correction does: a reconcile result
    for that day and till, each commission run whose week contains the day (an
    admin is told to recalculate that week on the Commissions screen, card R6),
    the next cstore close. Since card R10 the preview and the answer carry the
    correction's commission line (a manager's begins *This shift changes a
    commission…*); the preview works it out as if the shift were entered,
    writing nothing. A shift belongs to one business date, so to one week, even
    when it runs past midnight into a Monday.

A row written today for a past day is written after every close before it:
`sales.seq` puts it last among that day's rows on the Sales screen. Totals do
not depend on the order; the lotto log and the reserve chain go by when a shift
closed, not by `seq`.

**Worked example — a vape shift nobody opened.** On Saturday the tablet was
down. Dara (vape, $17.50/h, nothing scheduled) worked 09:00 to 17:00: float
$100.00, cash sales $1,150.00, credit $300.00, debit $200.00, $1,250.00 counted.
The admin opens Saturday on the Sales screen, **Enter a shift that was not put
in**, picks Dara, VAPE, 09:00 and 17:00, types the figures and the reason
"Worked it; the tablet was down". The preview reads *Variance +$0.00 (OK) · Cash
removed $1150.00 · Total $1650.00 · The day is added as worked: 8 hours ($140.00
owed).* After saving, Saturday's total on the Sales screen is $1,650.00 higher,
Cash Handling shows Dara holding $1,150.00 more, and Payroll owes Dara $140.00
more. Had Cleo, already *worked* 09:00 to 17:00 on cstore, also run the vape
till 17:00 to 21:00, the same entry would leave Cleo's 8 hours as they were and
say the shifts span 12 hours.

## Data

| Tab | Reads | Writes |
|---|:-:|:-:|
| `till_sessions` | ✓ | ✓ |
| `sales` | ✓ | ✓ |
| `attendance` | ✓ | ✓ |
| `config` (floats, thresholds, card split) | ✓ | |

## Closing a till someone else left open (Operations app)

A till that its cashier left open used to be shown to everyone as a disabled
"In use by another", so the till stayed blocked until someone fixed it in the
database. In the Operations app the card now says whose it is and since when
("Since: today, 6:02 PM", or the day when it was opened earlier).

- **An employee or payroll admin** reads "In use by <name>", disabled.
- **An admin or manager** gets **Close for <name>**. It opens the ordinary
  close sheet with the line *You are closing <name>'s till. The cash counted is
  recorded against <name>.* and a required **reason** (3 to 300 characters, the
  check till corrections use). The call is `rpcCloseTillFor`; which session to
  close comes from `rpcGetOpenTillsToClose`. Both are the Operations app's own
  (`ops/contracts/rpc-ops.json`, [ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)).
- **What the server records:** the till stays the cashier's. The session keeps
  its cashier, so the cash counted is theirs; the sales row is theirs; their
  attendance for the day is completed (worked, hours up to the moment of the
  close, or up to that day's midnight when the close is on a later day, with
  the manager named as the one who completed it). The audit row
  `till.close` is the manager's, names whose till it was
  (`closedForStaffId`) and carries the reason. The cashier is not asked
  anything.
- Inside Apps Script the card is exactly as it was.
- `rpcCloseShift` now closes **only your own till** (Dec 12). Called on
  someone else's, it refuses for everyone, a manager and an admin included:
  *This is <name>'s till: close it with "Close for <name>", which asks for a
  reason.* The old app let a manager or admin close it there with no reason;
  the two comparison cases that pinned that were retired on purpose
  ([ADR-0036](../adr/0036-closing-someone-elses-till-is-its-own-call-with-a-reason.md)).
- **Correct this till** is not offered to a manager on an admin's till (the
  server refuses it anyway); the Sales screen reads the roles it needs from the
  Staff list a manager already sees.

## The vape close from the till (Operations app)

The vape cashier closes and counts on the till, as they already do. The app's
close sheet then asks the till for that shift and, when it is closed and
counted, shows its figures to the cent with one button, **Close with the
till's figures**. Nothing is typed. The typed form stays underneath for
anything the till can't give
([ADR-0051](../adr/0051-the-vape-close-reads-the-tills-own-close.md)).

- **Which shift:** the matched till store's shifts of the session's day, opened
  by the till login matched to the cashier (Staff, *Till logins*), not used by
  another close. With several, the one opened nearest the session's start.
- **What is recorded:**

  | Close field | From the till |
  |---|---|
  | Cash sales | cash takings, net of refunds |
  | Credit, debit | credit and debit takings, net |
  | Misc cash | the delivery cash at the door, with the note *Delivery cash at the door, N orders (from the till)* |
  | E-transfer | the till's e-transfer takings, net: counted in the day's sales, never in the drawer (`sales.etransfer_sales`, migration 0030; blank on a typed close) |
  | Cash counted | the till's count |
  | End time (and so the day's hours) | the till's close time |
  | Notes | the till's close note |

  The close's arithmetic is unchanged. The close is made only when it gives the
  till's own expected cash to the cent.
- **Refused in words, typed by hand instead:**
  - the till's shift still open ("close it and count the cash on the till first");
  - no shift for that person that day, or the person not matched to a till login;
  - closed without a count (never read as $0);
  - an "other" payment, which the sales row has no column for;
  - money paid in or out of the drawer;
  - a float or an expected cash that differs from the app's;
  - the till not answering within 8 seconds;
  - the link switched off. Then the box shows nothing and the sheet is the typed form.
- **Who:** the cashier who opened the till, or an admin or manager. For someone
  else's till a manager or admin gives a reason, as for *Close for <name>*.
- **What is kept:** the shift as the till sent it, in
  `ops.till_close_snapshots`, once, never changed. The `till.close` audit row
  carries `fromTill` (shift id, Z number, close time). Nothing is written to
  the till.
- **Calls:** `rpcGetTillClose` (reads, writes nothing) and `rpcCloseFromTill`,
  both the Operations app's own (`ops/contracts/rpc-ops.json`).
- The cstore close, and Apps Script's, are unchanged.

## The vape open from the till (Operations app)

The owner (Dec 13): the float is entered on the till, so the vape open is one
tap too. The cashier opens their shift on the till and enters the float there,
as they already do. The app's open sheet then asks the till for that open shift
and shows its float with one button, **Open with the till's float**. The typed
float stays underneath for anything the till can't give
([ADR-0051](../adr/0051-the-vape-close-reads-the-tills-own-close.md), *Changed
(Dec 13)*).

- **Which shift:** the matched till store's shifts of today (Toronto), opened by
  the till login matched to the person, still open on the till, not already
  used for an open. With several, the newest.
- **What is recorded:** the till's float as the counted float, and the till's
  open time as the till's start (and the day's clock-in), so the day's hours
  start when the till did, as the close ends them when the till closed.
- **A float that is not the expected one** still needs a note, as when it is
  typed: the box says so and the tap is refused until the note is written.
- **Refused in words, typed by hand instead:** no open shift for the person on
  the till today (a shift already closed there does not count), the person not
  matched to a till login, the store not matched, the till not answering, a
  float or open time the till sends that is not usable, the till's shift
  changed since it was shown. The link switched off shows nothing.
- **Who:** the person opening their own vape till. **Calls:** `rpcGetTillOpen`
  (reads, writes nothing) and `rpcOpenFromTill`, the Operations app's own. The
  `till.open` audit row carries `fromTill` (shift id, open time). Nothing is
  written to the till. The cstore open, and Apps Script's, are unchanged.

## A till left open past midnight (Operations app)

Card K9, the owner on Dec 11 ([ADR-0046](../adr/0046-hours-from-tills-stop-at-the-days-midnight.md)):
*"Stop the hours: a shift still open at midnight has its paid hours end at
12:00. The till stays marked 'not closed' until a manager closes it with the
real cash count, and it shows as needing attention."*

- Nothing closes a till by itself: it closes when a person counts the cash, and
  its close time, cash, sales, variance and reconcile are that real close.
- The **hours** the close completes the day with stop at the end of the day's
  own Toronto date (00:00 on the next date; right on both clock-change days):
  a till opened at 09:00 Thursday and closed at 08:10 Friday makes **15.00h**,
  not 23.17h. The day's `actual_end` is that midnight; its notes say *"Till
  closed at 08:10 on Fri Dec 11; paid hours stop at midnight: 15.00h."*; the
  `attendance.complete` audit row carries `cap`. See
  [schedule and attendance](schedule-and-attendance.md#hours-from-tills-stop-at-midnight).
- On **My Shift**, a till whose day is before today in Toronto says so on the
  cashier's own card and on the card a manager or admin closes it from (*Close
  for <name>*): *"Open since Thu Dec 10. Paid hours stopped at midnight. Count
  the cash and close it."*, with the card's border red. A till opened today
  reads as before. Someone who cannot close it is not told to count it. The
  close's toast shows no hours, so nothing else changes on screen.
- Inside Apps Script the card is exactly as it was, and the old app does not cap.

## When the session ends mid-close (Operations app)

A cashier whose session had ended used to press **Close shift** and get a toast
"rpcCloseShift: NOT_LOGGED_IN", with every retry failing. Now every failed call
goes through one path (`call` then `failedCall_`): a code is never shown.
During a write from an open sheet the sign-in form opens over the sheet, which
is not touched, so everything typed stays; the same person signing in has the
same call sent again, a different person is signed in as themselves, the sheet
is closed and they are told what the other person typed was discarded. A
network or server error says so in plain words with the figures kept and the
button enabled. Apps Script keeps its old `call`.

## Rules it must not break

- **A day is shown as that day, and "today" is Toronto's** (Operations app): a
  day arrives as text, `fmtDate` and `dayDate_` read its three numbers, never
  `new Date("2026-12-05")` (midnight UTC: Dec 4 on a phone in Toronto).
- **A failed call is plain words** and a sheet's typed figures are never lost to
  an expired session.
- **A manager closing another's till gives a reason**, and the cash and the
  day's hours stay the cashier's.
- **A payout is netted into cash sales**, and only cstore's `cash_sales` may go
  negative. Every other money field strips a minus sign, and the server rejects
  a negative on vape.
- **The reserve is derived from two counts, never typed as "fed"**
  ([ADR-0008](../adr/0008-lotto-reserve-is-derived-from-two-counts.md)). The
  balance a close stores is the pot's **closing** balance (the count plus that
  close's top-up, sent as one figure), so the next close measures against it
  as it is: adding the top-up again counted it twice (#13). Top-up is not part
  of "fed".
- **Hours are wall-clock**, from the first open to the last close. Running two
  tills doesn't double the hours. In the Operations app a stretch over 30
  minutes with no till open is taken off (a split shift), and no time after
  the day's own midnight counts (card K9); the till's own close time is never
  changed.
- **One open session per till.** In the Apps Script app also one shift per
  person per till per day; in the Operations app the same till can be opened
  again after it closes (`-2`, `-3`), and the day reopens.
- **Opening a till is never refused because of the person's day or pay**
  (Operations app).
- **The card shape comes from config at write time**, and each row records
  which shape it used, so history before and after a till change stays readable.
- **A correction is a close done again, not a patch** (Operations app): the
  close's own arithmetic, blank stays blank, and cash already handed over is
  never left uncovered.
- **A manager never corrects an admin's or a payroll admin's till**, and is
  never shown which commission runs cover a day (Operations app).
- **A correction's commission flag never costs the correction** (card R10): it
  is read in a savepoint after the write; a manager's words carry no figure,
  name, rule or run.

## Code map

| What | Where |
|---|---|
| Server | `src/TillSessions.gs`: `open_`, `close_`, `getLottoLog_` · `src/Sales.gs`: `write_` · `src/Attendance.gs`: `openOrPromote`, `complete` |
| RPC | `src/WebApp.gs`: `rpcGetMyShiftState`, `rpcOpenShift`, `rpcCloseShift`, `rpcNotifyShiftOpen` |
| UI | `src/Index.html`: `renderShiftTab`, `renderShiftCard`, `openShiftForm` |
| Close for someone else (Operations app) | `ops/src/rpc/handlers/shifts.ts` (`rpcCloseTillFor`, `rpcGetOpenTillsToClose`), the optional `reason` on `close` in `ops/src/modules/till-sessions.ts`; page: `withCloseFor_`, `sinceText_`, the `forOther` argument of `closeShiftForm` |
| A till left open past midnight (Operations app) | `ops/src/modules/attendance.ts`: `dayCap`, `capTills`, `complete`; page: `overnightText_` in `renderShiftCard` |
| One path for a failed call (Operations app) | `src/Index.html`: `call`, `failedCall_`, `plainRpcMessage_`, `signInAgainInPlace_`, `handleRpcError` |
| Corrections (Operations app) | `ops/src/modules/till-corrections.ts` (`getCorrection`, `correct`, `shapeForDate`), the shared arithmetic `closeFigures` in `ops/src/modules/till-sessions.ts`, `ops/src/rpc/handlers/till-corrections.ts`; page: `tillRowOffers_`, `tillCorrectionHTML_`, `openTillCorrection_` |
| Missed shifts (Operations app) | `ops/src/modules/missed-shifts.ts` (`preview`, `enter`), `ops/src/rpc/handlers/missed-shifts.ts`; page: `missedShiftOffers_`, `missedShiftControl_`, `missedShiftFiguresHTML_`, `openMissedShift_` |

## Tests

| Suite | Holds down |
|---|---|
| `ui-till-open` | the vape open from the till on the page: the box, the till's float and open time, one tap sending the till shift shown, the note asked for first when the float differs, the server's words for every other answer, the typed float kept; Apps Script and the cstore sheet unchanged |
| `ops/test/till-open.test.ts` | through the router against a real database and the fake till: the till's float and open time recorded, the day's hours from the till's open to its close, a different float needing a note, each refusal with nothing written |
| `ui-till-close` | the vape close from the till on the page: the box, the figures to the cent, one tap sending the session and the till shift shown, a manager's reason, the server's words for every other answer, nothing in Apps Script or on the cstore sheet |
| `ops/test/till-close.test.ts` | through the router against a real database and the fake till: which shift, what is recorded (cash, cards, door cash, count, end time), each refusal with nothing written, the snapshot insert-only, who may |
| `lotto-payout` | netting, reserve fed from two counts, no double-counted top-up, the two guards |
| `sales-cards` | the two card shapes and one continuous total |
| `ui-close-sheet` | the form as shipped: sign button, which inputs strip a minus, the live summary |
| `wiring` | every close-sheet field reaches the server and the sales row |
| `ops/test/till-corrections.test.ts` | corrections: a corrected till stores exactly what a close with the same figures stores (each till, each card shape, with and without a pot movement); the worked example through cash handling, the sales dashboard and the public report; admin only through the real router; every rule with an accepting and a refusing case; the audit row; nothing else moves; what goes stale; two corrections at once, and a correction racing a handover |
| `ui-till-corrections` | "Correct this till" for an admin or (card R5) a manager in the Operations app, on a closed or validated till; the Apps Script Sales screen unchanged for every role; the close's inputs in the row's card shape; a blank shown in words; a manager's sheet told only that a commission run covers the day; card R10: each role's commission line after saving, escaped, and inside Apps Script the result byte for byte a frozen copy |
| `ops/test/missed-shifts.test.ts` | missed shifts: an entered shift stores exactly what the real open and close store (each till, each card shape, with and without a pot movement); the Sales dashboard, the public report, cash held and pay owed follow it; admin only through the real router; every rule accepting and refusing; the four attendance cases; the lotto chain; the preview writes nothing and answers what the entry does; the audit row; nothing else moves; two entries at once, an entry racing an open, an entry racing a payment |
| `ui-missed-shifts` | "Enter a shift that was not put in" for an admin or a manager in the Operations app, on a day before today; a manager offered employees only and shown no pay; the Apps Script Sales screen byte for byte a frozen copy for every role; the close's inputs per till and card shape; the server's preview and refusals; a blank in words; card R10: the commission line in the preview and the result for each role, escaped, byte for byte the frozen copy inside Apps Script |
| `ops/test/close-for.test.ts` | closing someone else's till through the real router: with a reason the till and cash stay the cashier's, their day completes, the manager is the actor and the reason is on the audit row; without one (none, blank, 2 or 301 characters, a line break) nothing is closed; an employee and a payroll admin may not; a manager's own till is refused here; `rpcCloseShift` is as it was |
| `ui-close-for` | "Close for <name>" only for an admin or manager in the Operations app; an employee reads "In use by <name>"; Apps Script's card byte-identical to a frozen copy; the sheet's line, the required reason, `rpcCloseTillFor`; an ordinary close unchanged |
| `ops/test/midnight-cap.test.ts` | card K9, through the real router: a till closed the next morning pays to midnight (15.00h, not 23.17h), one closed 23:59 its own day exactly as before; two tills with a gap; a reopened day with kept hours; a manager's close for someone; both 2027 clock changes; 23:50 to 00:20; a stretch after midnight; the note and the audit `cap` only when capped; the till's end time, cash and sales the same either way; a capped day saved unchanged in a correction; a correction past midnight not capped; a capped day reopened read as counted from its tills |
| `ui-overnight-till` | card K9: the sentence on the cashier's own card and on a manager's or admin's Close for card for a till from an earlier Toronto day, none for today's; Toronto's day, not UTC's; Apps Script byte for byte a frozen copy |
| `ui-errors` | a failed call is plain words; an expired session mid-close keeps every figure, the same person signing back in finishes the close, a different person is told and the figures discarded; Apps Script's `call` unchanged |
| `ui-dates` | a day is shown on the right day in four process time zones; "today" is Toronto's; Recent shifts, the lotto log and the close sheet's hint byte-identical to a frozen copy inside Apps Script |
| `ops/test/second-till.test.ts` | a second till the same day (card R4): the hours table (old span against the new rule: no gap, 30 and 31 minutes, three sessions, overlap, a corrected start, both clock changes, across midnight, 500 random days); through the real router the split shift, the same till twice (`-2`, `-3`), two people one after the other, a cancelled day, the refusals that stay; a corrected day reopened; pay end to end through `rpcPayShifts` and the owed summaries (part paid, paid, a raise between, no rate); two opens at once; a correction racing a close; sales, reconcile, commissions, cash held and the no-login report for one person with two tills and a long gap |
| `ops/test/manager-corrections.test.ts` | a manager fixes an employee's shifts (card R4): who may act on whose day for all four calls, through the real router, by every role; no pay shown to a manager; a day in progress; "started at, still working"; "give this shift"; the audit rows; races with a payment |
| `ops/test/manager-own-day.test.ts` | card R5: a manager corrects a till (an employee's, their own marked `Own till: `, another manager's; an admin's and a payroll admin's refused) and enters their own or a manager's missed shift, by each role, through the real router, with the audit rows and the cashier's current role; the sheet and the answer name no commission run to a manager |
| `ops/test/correction-commission-flag.test.ts` | card R10: the commission line of a correction and of a missed shift (preview and entry), for an admin and for a manager (their own till too), down, up, no change, no run, the audit row, the week's mark, a failing flag that keeps the correction ([commissions](commissions.md#tests)) |
| `ops/test/db-tx.test.ts` (`aside`) | card R10: a failing read in a savepoint is rolled back to it and the transaction commits what came before; a swallowed failure is still reported; no nesting |

## History

- **Dec 13, 2026: the vape open reads the float from the till** (not live).
  The cashier enters the float once, on the till; the open sheet shows it and
  opens with one tap; the till and the day start at the till's open time.
  Anything else is typed as before.
- **Dec 12, 2026: role gaps closed; times in Toronto time** (not live).
  `rpcCloseShift` refuses someone else's till for everyone (Close for is the
  way, with a reason); a manager is no longer offered *Correct this till* on an
  admin's till; times of day on Recent shifts and the till cards are Toronto's,
  whatever zone the phone is in.
- **Dec 12, 2026: e-transfer on the close from the till.** A shift that took an
  e-transfer is no longer typed by hand: its e-transfer goes in a column of its
  own, counted in the day's total, the Sales screen and the sales file, never in
  expected cash (migration 0030).
- **Dec 12, 2026: the vape close reads the till's own close** (card P5-03).
  The cashier counts once, on the till; the sheet shows the till's figures to
  the cent and closes with one tap; hours end at the till's close; the till's
  answer is kept. Anything the app can't record exactly is typed as before.
  [ADR-0051](../adr/0051-the-vape-close-reads-the-tills-own-close.md).
- **K9 (Dec 11, the owner):** a till left open past midnight stops paying at
  that midnight; the till still closes with a person's count, and My Shift says
  it needs one ([ADR-0046](../adr/0046-hours-from-tills-stop-at-the-days-midnight.md)).
- **R10 (Dec 6, the owner):** a till correction and a missed shift (its
  preview too) say what they did to a commission already worked out: an admin
  who was paid how much too much, a manager only that a commission changed and
  whether one was already paid; the audit row keeps it
  ([ADR-0038](../adr/0038-a-recalculated-week-replaces-proposals-and-adjusts-what-was-paid.md#changed-dec-6-the-owner-the-correction-itself-flags-an-overpaid-commission)).
- **R7 (Operations app, review A13):** the database refuses the app's role a
  change to who, which till and which day of a till session or a sales row, or
  to its opening; the close and a till correction still write the figures. A
  second close of the same till no longer rewrites the sales row's id, person,
  till and day ([ADR-0039](../adr/0039-the-app-role-may-update-only-the-columns-it-updates.md)).
- **R6 (Dec 6, review A11):** after a correction or a missed shift an admin's
  sheet says *A commission run covers this day: recalculate that week on the
  Commissions screen.*, and the week can be recalculated there
  ([commissions](commissions.md#recalculating-a-week-operations-app)); a
  manager's line is unchanged.
- **R5 (Dec 6, the owner):** a manager can correct a closed till's money
  figures (not an admin's or a payroll admin's), and enter their own or another
  manager's missed shift; their own are marked `Own till: ` / `Own day: ` in the
  audit log; a manager's sheet says only that a commission run covers the day.
- **R4 (Operations app):** one person can open a second till the same day,
  or the same till again; the day reopens and the last close takes off any
  stretch over 30 minutes with no till open. A manager can enter a missed shift
  for an employee ([ADR-0037](../adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md)).
- **R3 (Operations app, review items A5, A6, A9):** a till closed on Saturday
  reads Saturday on every phone (Recent shifts, the lotto log, the close
  sheet's hint); a manager or admin can close a till someone left open, with a
  reason (`rpcCloseTillFor`); an expired session during a close no longer
  loses the figures.
- **P4-12b (Operations app):** an admin enters a shift that was never opened
  or closed in the app (`rpcPreviewMissedShift`, `rpcEnterMissedShift`): the
  session, its sales row and the day's attendance, as an open and a close would
  have left them.
- **P4-12a (Operations app):** an admin corrects a closed till's figures
  (`rpcGetTillCorrection`, `rpcCorrectTillSession`), worked out again with the
  close's own arithmetic.
- **#12, #13 (Batch 13):** cstore moves to ePOS with one card figure. A lotto
  top-up was being counted twice; fixed.
- **#10, #11 (Batch 13):** a lotto payout may exceed the day's takings; sign
  button.
- **Batch 7:** close-sheet input fixes and the daily lotto reserve log.
- **Batch 2:** shift lifecycle; attendance completes on the last close.
