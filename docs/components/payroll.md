# Payroll

> Pay people for the days they worked, oldest first, and let each person check
> the arithmetic for themselves.

| Payroll (admin) | My Pay (everyone) |
|---|---|
| ![Payroll: what each person is owed for shifts and bonuses](../images/payroll.png) | ![My Pay: hourly rate, unpaid shifts with hours × rate, pending commissions](../images/mypay.png) |

## What it does

**My Pay** is available to everyone and shows only your own pay: hourly rate,
every unpaid shift with *hours × rate = value*, how much of it has been paid,
and pending bonuses and commissions. Anyone can check their pay against their
own memory of the week.

**Payroll** (admin and payroll admin) lists what each person is owed and records
payments in one of two ways:

- **Pay shifts:** enter an amount. It is applied to that person's **oldest
  unpaid day first**, filling each day before the next; the last day may be
  part-paid. Paying more than is owed is refused, and the error states the
  amount owed.
- **Pay a bonus:** pay one specific bonus, commission or fee, in full or in
  part.

**Paying does not check the schedule.** A day is paid at the hours recorded for
it (`hours_worked`); where the scheduled and the worked hours differ, the admin
chooses which counts on the [schedule](schedule-and-attendance.md) before
paying. (This page used to say paying stops and shows such days. It never did,
in either app: the owed summary the check read carries no schedule, so no day
was ever a mismatch; `tests/suites/ui-pay-sheet.js` shows it on the old code.
The Operations app has removed the dead check and its panel, card S1; the
answers still carry `scheduledHours: 0`, `actualHours: 0`, `mismatch: false` as
the old ones do, so the pay sheet has nothing to mark either.) A payment can be
**undone**; its items are removed and the days become unpaid again.

After a payment the toast counts the days it touched: *✓ Paid $200.00 · 2
shifts (1 in part)* in the Operations app (Apps Script still says *1 shifts
settled (1 partial)*).

## How it works

```mermaid
flowchart TD
    pay["payShifts(staff, $amount)"] --> owed["Owed summary<br/>unpaid days, oldest first<br/>value = hours × rate_at_attendance"]
    owed --> over{"amount ><br/>total owed?"}
    over -- yes --> refuse["refuse: 'owed is $X'"]
    over -- no --> walk["walk oldest first<br/>take = min(remaining, day's balance)"]
    walk --> write["payments row<br/>+ one payment_items row per day"]
    write --> audit["audit_log · payment.recorded"]
```

A day is paid when its `payment_items` (type `shift`) add up to
`hours_worked × rate_at_attendance`. A bonus is paid when its items add up to
its amount, and its status moves `pending → paid`.

## Data

| Tab | Reads | Writes |
|---|:-:|:-:|
| `attendance` | ✓ | |
| `bonuses` | ✓ | ✓ (status) |
| `payments` | ✓ | ✓ |
| `payment_items` | ✓ | ✓ |

## Rules it must not break

- **Oldest first**, so "which days are unpaid" always has one answer.
- **No overpayment**, of shifts or of a bonus.
- **Paying and undoing ask first, in the app's own sheet** (Operations app only;
  card S4, [ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md#changed-dec-6-one-confirm-sheet-one-reason-rule)).
  *Pay* and *Pay* on a bonus open a sheet that says who, how much, by what method,
  and which days the amount pays (oldest first, *Sep 15, 2026: $130.00, in full*,
  *Sep 16, 2026: $70.00 of $110.00*); its button reads *Pay $200.00*. No reason is
  asked: the sheet is the confirmation. *Undo this payment* opens a sheet that says
  who, how much, when, and that what it paid is owed again, and asks **why** (3 to
  300 characters); the reason is kept on the payment (`void_reason`) and in the
  `payment.undo` audit row. Two taps on the sheet's button send one call. Inside
  Apps Script both still ask with the browser's own box, as before.
- **The reason is checked when given, not required by the API.** `rpcUndoPayment`
  takes it after the payment id (the old RPC took only the id); one given passes
  the one reason rule (`ops/src/lib/reason.ts`), one left out is accepted as before,
  because the old app and the frozen contract send none. The page always sends one;
  the API accepts none until the old app is retired.
- **Rates are snapshotted** on the attendance row, so a payment always prices
  a day at the rate it was worked.
  One exception, in the Operations app: when an admin changes a rate on the
  [Staff](staff-admin.md) screen they may give a date, and every worked day
  from it with **nothing paid** against it takes the new rate (days with any
  payment are left as they are). Owed moves by exactly the difference.
- **A day worked with no rate is "no rate set", not $0** (Operations app only;
  [ADR-0031](../adr/0031-a-day-with-no-rate-is-not-a-day-at-zero.md)). When a
  person's hourly rate is blank, their day is stored with a blank rate (the
  Apps Script app stores 0). Such a day is unpaid work that cannot be valued
  yet:
  - **Payroll** (admin, payroll admin): the person's card says *"N days worked
    with no rate set"* with each date and its hours, that nothing can be paid
    for them until a rate is set, and *"Set <name>'s rate on the Staff screen,
    with 'also apply to unpaid days from' <the first of these days>"*. The
    totals owed leave them out and say so (*not counted: N days with no rate*).
    A person with only such days has no *Pay Shifts* button and reads *Rate
    needed*, not *All settled*.
  - **My Pay**: *Hourly Rate: no rate set* (never $0.00/hr for a blank; a real
    0 still reads $0.00/hr), and the days listed with their hours and *no rate
    set* where the rate and the value would be.
  - **Paying shifts** never pays such a day and never treats it as $0: it is
    skipped and named in the answer (`skippedNoRate`) and in the audit row; a
    payment when such days are all that is left is refused (*"<name> has no pay
    rate set: set it on the Staff screen first."*); an overpayment refusal adds
    *"Not counted: N days worked with no rate set."*
  - **Rows already holding 0 are left alone.** A 0 written by the Apps Script
    app, or by the Operations app before card P4-11b, cannot be told from a real
    0, so nothing is rewritten and those days still read $0.00 and are owed
    nothing. An admin fixes them on the [Staff](staff-admin.md) screen: set the
    rate with *also apply to unpaid days from* the first such day.
  - Inside Apps Script every pay screen is exactly as it was: the old app never
    sends a blank rate or the added fields.
- **A day that gains hours after it was paid** (Operations app, card R4,
  [ADR-0037](../adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md)):
  when a person opens a second till on a day already paid in part or in full,
  the day reopens. While it is in progress it is owed nothing (only worked days
  are owed, so never a negative). When it completes, it is owed its new value
  less what was paid against it: the paid part is never owed again and never
  lost. Worked example: Maya, $20/h, cstore 9:00–13:00 (4 h, $80); $50 paid;
  vape 16:00–20:00 (the day is 8 h, $160): owed $110, and paying $110 settles
  it. A reopened day keeps its rate snapshot.
- **Bonuses are never paid with shifts.** They are separate flows, so a shift
  payment can't quietly settle a commission.
- **Pay is seen by an admin or a payroll admin only** (Operations app, card
  R2, review A3). One rule, `viewerCanSeePay(session)` in
  `ops/src/auth/roles.ts`, asked by every call that answers a rate, an amount
  owed or a payment: admin and payroll admin see everyone's; anyone else (a
  manager, an employee) only their own. So **History** (`rpcGetPaymentHistory`)
  sends a manager their own payments only, whatever they ask for, and says so
  (*Your own payments. An admin or payroll admin sees everyone's.*); the
  schedule's answers to a manager (`rpcScheduleShift`,
  `rpcCancelScheduledShift`, `rpcAdjustAttendanceHours`) leave out
  another person's `rateAtAttendance`. The call stays open to any signed-in
  person (the contract is unchanged); the old app still sends a manager
  everyone's (declared in the parity harness, `PAY_RULE`). Cash handovers are
  not pay: the cash manager still sees everyone's. Every call that answers pay,
  and what each role gets, is listed in
  [security](../architecture/security.md#who-sees-pay).
- **A manager sees their own pay only** (Operations app): card R5 lets a
  manager correct their own day, and the correction sheet shows them their own
  rate, what was paid and what they are owed; for anyone else's day it shows
  none of it. Commissions are pay: the runs and the rules are refused to a
  manager ([commissions](commissions.md#who-sees-commissions)); their own
  commission, once approved, is on their My Pay.
- **Only `pending` bonuses are payable.** A `proposed` one is refused with
  "Approve it first", so nothing the [commission engine](commissions.md)
  computes is paid until a person approves it. That holds for a recalculated
  week too (card R6): a changed amount is proposed again, what was already
  paid is topped up by a proposed adjustment and never taken back, and a
  payment racing a recalculation is refused if the recalculation cancelled the
  bonus first ([recalculating a week](commissions.md#recalculating-a-week-operations-app)).
- **The pay file is pay** (card S2, [ADR-0043](../adr/0043-exports-are-plain-csv-through-single-use-tickets.md)): only `viewerCanSeePay` (admin, payroll admin) is offered it or can make it, by the call and by the route; a ticket works once, for its person; voided payments are rows marked *Voided*, and the standing amounts add up to History's.

## Code map

| What | Where |
|---|---|
| Server | `src/Payments.gs`: `getOwedSummary_`, `payShifts_`, `payBonus`, `undo` · `src/Bonuses.gs` |
| RPC | `src/WebApp.gs`: `rpcGetPayrollOverview`, `rpcGetOwedSummary`, `rpcPayShifts`, `rpcPayBonus`, `rpcUndoPayment`, `rpcGetMyOwedSummary`, `rpcGetPaymentHistory` |
| UI | `src/Index.html`: `renderPayrollTab`, `renderPayShiftsForm`, `paidShiftsText_`, `openPayBonusList`, `renderMyPayTab`, `renderHistoryTab`; no rate set: `noRateSet_`, `payRateText_`, `noRateDaysOf_`, `payrollNoRateHTML_` |
| Operations app | `ops/src/modules/payments.ts` (`workedFor`, `getOwedSummary`, `payShifts`), `ops/src/rpc/handlers/payments.ts`, `ops/src/modules/staff.ts` `hourlyRatesOf` |

## Tests

The Apps Script side has no dedicated suite yet. The allocation walk is the one
`cash-handling` tests for handovers, and `rpc-guards` covers who can call
the payroll RPCs. A payroll suite (oldest-first, overpayment, undo) is on the
[backlog](../guides/docs-process.md#known-gaps).

| Suite | Holds |
|---|---|
| `ops/test/payments.test.ts` | the Operations app's port of the seven calls, compared with the old arithmetic |
| `ops/test/no-rate.test.ts` | a day with no rate (card P4-11b), through the real router: a blank rate stored NULL at the close, a real 0 kept, every other column as before; the owner's story (a manager adds someone with no rate, two days, Payroll and My Pay say *no rate set*, paying refused with words, the admin re-rates from the first day, the days owed and paid, the audit rows); rated and no-rate days together (paid and skipped, totals with the count left out); old 0 rows untouched by every call; every answer and row for people with a rate pinned against the pre-change code; who may call unchanged; the comparison fixture has no blank-rate worker |
| `ops/test/review-r2.test.ts` | card R2 through the real router: `viewerCanSeePay` per role; History gives an admin and a payroll admin everyone's and a manager and an employee their own, whatever they pass; the payroll calls refuse a manager and an employee; a schedule answer carries another person's rate only to an admin or payroll admin |
| `ops/test/manager-own-day.test.ts` | card R5: a manager's own day shows their rate, paid and owed figures (and the paid-day refusal its amount), another person's none; the commission runs and rules refused to a manager; their own commission on My Pay |
| `tests/suites/ui-review-r2.js` | History tells a manager (Operations app) and an employee the list is their own payments; not an admin, a payroll admin, or a manager inside Apps Script |
| `tests/suites/ui-pay-sheet.js` | card S1: on the old code (`src/Payments.gs`) a day scheduled 8h and worked 6.5h with no basis chosen is no mismatch and pays (the guard never fires); the pay sheet has no mismatch panel; the pay toast counts the days (*2 shifts (1 in part)*, *1 shift*); inside Apps Script the pay sheet, its toast and the Rules screen are byte-identical to a frozen copy |
| `tests/suites/ui-no-rate.js` | My Pay, Payroll, the pay form and the Schedule cell sheet inside Apps Script byte-identical to a frozen copy for every role and answer; in the Operations app null reads *no rate set* and 0 reads $0.00; the lists, the fix sentence and *not counted*; hostile text escaped |
| `tests/suites/ui-confirm.js` | card S4: Pay, Pay (bonus) and Undo this payment ask in the app's own sheet in the Operations app (the facts, the days paid, the button's words, the reason for an undo and its refusals in the page, one call for two taps, the toast); inside Apps Script the browser's box and the calls exactly as the frozen copy |
| `ops/test/confirm-reasons.test.ts` | card S4, through the real router: an undo with a reason keeps it on the payment and in the audit row; without one, accepted as before; a bad one (2 or 301 characters, a line break, an emoji at the edge) refused by the one reason checker with nothing written |

## History

- **Dec 6, 2026:** in the Operations app a payment's id ends in ten random
  characters, not three: two payments in the same second could share an id
  (the second was refused with a server error; nothing was written).
- **Dec 6, 2026 (card S4, review B5):** in the Operations app paying and undoing
  a payment ask in the app's own sheet, not the browser's box: the pay sheet says
  which days the amount pays; an undo asks why, and the reason is kept on the
  payment and in its audit row. Inside Apps Script nothing changes.
| `ops/test/exports.test.ts` | card S2, through the Worker's own fetch and the real router against a real database: who may make each file by the call and by the route (the pay file refused to a manager and an employee, also with a ticket made for someone else); a ticket single use (twice, three at once), for its own file only, two minutes, its person's role checked again; POST only, the app's origin only; the range (370 days, real days, one business for the books) and the row limit (20,000, refused with words by the call and the route, never cut; exactly 20,000 made whole); each file's sums equal its screen's for the same range to the cent; voided and replaced receipts out of the books file and in it, with their status, on request; blanks blank, negatives numbers, a formula-looking supplier prefixed; the audit rows (who, file, range, business, rows; never the contents or the ticket); the headers |
| `ops/test/exports-csv.test.ts` | card S2: the one CSV function as a table: each type, blanks, negatives, formula-looking text (`=`, `+`, `-`, `@`, tab, CR), RFC 4180 quoting (commas, quotes, newlines), accents, the BOM and CRLF |
| `tests/suites/ui-exports.js` | card S2: who is offered which download button (pay: admin and payroll admin only; none inside Apps Script, for any role); where each button is; what a sheet pre-fills and sends; the ticket and token posted in a POST body (fetched by the page since Dec 12), never a URL; a refusal shown in the sheet; the touched functions byte for byte as at a84dc85 with the Operations-only lines taken out |

## History

- **Dec 2026 (card S2, review B2):** History has a **Download pay (CSV)** button under *← More*, for an admin or a payroll admin only (a manager and an employee are not offered it and the server refuses them): one row per worked day or bonus paid, for everyone, for a range, undone payments marked ([ADR-0043](../adr/0043-exports-are-plain-csv-through-single-use-tickets.md); [the owner's guide](../guides/exports.md)).

- **Dec 2026 (card S1, review B9):** this page no longer says paying stops on a
  schedule mismatch: the check never fired, in either app. The Operations app
  removed the dead server check and the page's panel (`renderPayMismatch_`); what
  `rpcPayShifts` accepts and pays is unchanged. The pay toast counts the days
  rightly (*2 shifts (1 in part)*).
- **Dec 2026 (card R7, review A13):** the database itself refuses the Operations
  app's role a change to a payment's amount, person, date or method, to a payment
  item, or to a bonus's amount, person, rule or run; undoing a payment (the void
  columns) and a bonus's status stay allowed ([ADR-0039](../adr/0039-the-app-role-may-update-only-the-columns-it-updates.md)).
- **Dec 6, 2026 (card R6, review A11):** a recalculated commission week shows
  on Payroll and My Pay only once its new proposals are approved; an adjustment
  for a paid week is a separate bonus to approve and pay.
- **Dec 6, 2026 (card R5, the owner):** a manager may correct their own day,
  and sees their own pay on it (nobody else's); commissions are hidden from a
  manager, their own stays on My Pay.
- **Dec 2026 (card R4):** a paid day can gain hours when a second till opens
  the same day; payroll owes only the value beyond what was paid (no change to
  how payments are recorded).
- **Dec 2026 (card R2, review A3):** in the Operations app a manager no longer
  sees everyone's pay on History, nor another person's rate in a schedule
  answer: one rule, `viewerCanSeePay`, for every call that answers pay.

- **Nov 2026 (card P4-11b):** in the Operations app a day worked with no rate is
  stored blank and shown as *no rate set* on Payroll and My Pay, never paid and
  never $0 ([ADR-0031](../adr/0031-a-day-with-no-rate-is-not-a-day-at-zero.md)).

- **Nov 2026 (card P4-11):** in the Operations app, a rate change may re-rate
  unpaid days from a date ([Staff](staff-admin.md)).
- **Oct 2026:** My Pay fits a phone: tiles two-by-two, and the shift table stays
  on one line.
- **Batch 4:** payroll and My Pay screens.
- **Batch 3:** payments with oldest-first allocation; bonuses.
