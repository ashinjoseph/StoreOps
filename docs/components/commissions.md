# Commissions

> Rules say who earns what. Each Monday the engine works out the week and
> **proposes** bonuses; a person approves them before anything is paid.

| Commission runs | Rules | A fixed weekly fee |
|---|---|---|
| ![Commission runs with proposed bonuses awaiting approval](../images/commissions.png) | ![Commission rules: two percentage rules and a fixed management fee](../images/rules.png) | ![New rule form set to a fixed $120 weekly amount](../images/rule-form-fixed.png) |

## What it does

A **rule** is one of two kinds:

| Kind | Says | Example |
|---|---|---|
| **Percentage** | For this person (or everyone) on this till, pay *n*% of weekly sales **above** a threshold | 3% of cstore sales over $6,000 |
| **Fixed** | Pay this person a flat amount every week, whatever the sales | $120 management fee |

A fixed rule with a threshold above zero pays only in weeks when sales clear
it, which gives "a flat bonus for a good week" from the same rule type. Rules
have an effective-from date and an optional end date; ending a rule stops it
from that week on.

On the **Rules** screen a rule for one person names them (*Pay $50.00 per week
to Daniel Okafor*) in the Operations app, from the staff list the rule form
already reads; only someone the list does not have is shown by id (card S1).
Apps Script still shows *staff S_002*.

The **Commissions** screen lists each weekly run and its **proposed** bonuses.
An approver (payroll admin or admin) approves or cancels each one. Approved
bonuses appear as owed on [Payroll](payroll.md) and on the person's My Pay.

## Who sees commissions

The owner, Dec 6 (card R5): "Commission can be hidden from manager." In the
Operations app commissions are pay, under the one rule for pay
(`viewerCanSeePay`): an **admin** and a **payroll admin** see the runs, the
rules and the paused line; a **manager** and an employee do not.

- `rpcGetCommissionRuns` and `rpcGetCommissionRules` refuse a manager with the
  router's words for a role it does not list (*FORBIDDEN: requires admin or
  payroll_admin, got manager*; the runs keep their old `rpcGetCommissionRuns: `
  prefix). The frozen contract still lists a manager for both (the old app
  answered one), so the handlers refuse (`requirePayViewer` in
  `ops/src/auth/roles.ts`), and the parity run declares the difference inside
  `PAY_RULE` (`ops/parity/deliberate.ts`). `rpcGetCommissionRunPaused` lists
  only an admin and a payroll admin in `ops/contracts/rpc-ops.json`.
- The More drawer does not offer **Commissions** to a manager in the
  Operations app (its entry carries `opsRoles`), and the warm-up after sign-in
  does not ask for the runs for one, so no screen a manager opens calls a
  refused read. Inside Apps Script the drawer and the screen are as before.
- A till correction or a missed shift tells a manager only that a commission
  run covers the day, never which (see
  [shifts and close](shifts-and-close.md#corrections-after-the-close)).
- A manager's **own** commission, once approved, is still on their My Pay
  (`rpcGetMyOwedSummary`), and their own payments on History, as for anyone.
- Nothing else a manager can call carries a commission figure or a person's
  percentage: the audit log, the bonus list, Payroll and Settings were already
  refused to a manager; the sales, reconcile, staff, cash and start-up answers
  hold none (`ops/test/manager-own-day.test.ts` checks every one).

## When the Monday run fires (Operations app)

The Worker has ONE cron expression, `0 7,8,13,14 * * *` (UTC, every day; card
K3, `ops/src/schedule.ts`), shared with the nightly copy: the Workers Free plan
allows 5 cron triggers per account, so one per Worker. 09:00 in Toronto is 13:00
UTC in summer time and 14:00 UTC in winter time. The handler tells a firing apart
**by its scheduled time on the Toronto clock, never by the cron string**: 09:00 on
a Monday is the run; 03:00 any day is the nightly copy; anything else is one
trivial read (the keep-awake). There is no weekday in the expression at all, so
Cloudflare's weekday numbering (1 = Sunday) cannot move the run again. Exactly one
firing a Monday is the run, on the clock-change Mondays too (a test walks every
firing of 2026 and 2027). A failed run is still thrown so Cloudflare records it.

## Pausing the Monday run (Operations app)

In the Sheet an admin paused the weekly run by removing the trigger from a
menu. In the Operations app the schedule is part of the app, so the pause is a
**setting**: `commission_run_paused` (a yes/no, off by default), in the
Commissions group of [Settings](settings.md).

- **On:** when the Monday run comes round (09:00 Toronto time), it does nothing
  except write **one** audit row, `commissions.run_skipped` (actor `SYSTEM`,
  details "paused in Settings (commission_run_paused)", and the week it would
  have run for). No bonus and no run row is written. The row is in the
  [audit log](audit-log.md), so the missed Monday is visible, not silent.
- **Off** (or never set): the run is exactly what it was.
- **Run engine** on the Commissions screen (a person pressing a button) is
  **not** affected: it works while the run is paused, and that is how a paused
  week is caught up.
- The Commissions screen shows one line when the setting is on: **The Monday run
  is paused (Settings).** It learns this from one small read of its own,
  `rpcGetCommissionRunPaused` (admin and payroll admin: the roles that open
  the screen since card R5; the settings list is for admins only). Apps Script
  never asks: the setting does not exist there.
- Pausing and un-pausing is a `config.update` row in the audit log, with who.

## Recalculating a week (Operations app)

A till of a past week can be corrected, or a missed shift entered into it
([shifts and the close](shifts-and-close.md#corrections-after-the-close)),
after the week's run has proposed its commissions. The Run button cannot put
that right: it covers last week only, and even forced it skips every rule that
already proposed. Since card R6 (the owner asked for it after the review of
Dec 5, item A11) an **admin** or a **payroll admin** recalculates the week
([ADR-0038](../adr/0038-a-recalculated-week-replaces-proposals-and-adjusts-what-was-paid.md)).

**Where.** On the Commissions screen each week's first run row offers
**Recalculate this week**. A week whose sales were written to after its last
calculation, and whose recalculation would change something, is marked
**Sales changed since this run**. A week that has been recalculated says when,
by whom and why, and what was paid more than the corrected sales give. The
correction sheets tell an admin *A commission run covers this day: recalculate
that week on the Commissions screen.* (a manager's sheet is as before: no
figures, *an admin or payroll admin will re-run it*).

**What it works out.** For that week, with the rules in force on its Monday and
the sales **as they are now**, what each rule gives each person: the engine's
own functions (`getActiveOn`, `aggregateByStaffCompany`, `proposeLines`), the
same arithmetic, rounding and guards. It covers the active people and anyone
holding a commission of that week (a person switched off since keeps theirs,
recalculated). That is compared, rule by rule and person by person, with the
week's commissions from that rule:

| The week holds (for that rule and person) | The corrected sales give | What happens |
|---|---|---|
| nothing (or only cancelled ones) | an amount | a new **proposed** bonus; if a person had cancelled the earlier one, the preview says so |
| a **proposed** bonus | a different amount | it is cancelled (note *Replaced by the recalculation of &lt;day&gt;*) and a new **proposed** one made |
| a **proposed** bonus | nothing | it is cancelled |
| an **approved** (pending, unpaid) bonus | a different amount / nothing | the same: cancelled and re-proposed (a person approves the new amount) / cancelled |
| a **paid** bonus (or an approved one already part paid) | more | a **proposed** bonus for the difference only, note *Adjustment: week of &lt;Monday&gt; recalculated after its sales changed; &lt;paid&gt; already paid* |
| a **paid** bonus | less, or nothing | nothing is created and nothing taken back: *&lt;name&gt; was paid $X more than the corrected sales give. Nothing is taken back automatically.* The figure is kept with the week |
| anything | the same amount | no change |

A legacy commission with no rule recorded is never touched; as in the engine,
it blocks every percentage rule of that person and till. Nothing is deleted,
nothing is changed in place, nothing becomes payable without a person: every
new bonus is **proposed**. A new bonus carries the rule and the week like the
engine's, so a later forced run or Monday run counts it and proposes nothing
more for that rule.

**Preview, then apply.** The sheet shows the preview in plain words (who, was
→ now, what happens, the totals) and asks for a reason (3 to 300 characters).
**Recalculate** is disabled when nothing would change. The apply works it all
out again under the week's lock and refuses if anything it was worked out from
changed since the preview (*Something changed since you looked: look again.*):
the sales rows (a blank is not a 0), the rules, the people, the bonuses and
what was paid on them. A payment of one of the bonuses at the same moment
either comes first (the apply is refused; the new preview shows the
adjustment) or after (the payment is refused: the bonus was cancelled).

**A week that never had a run** is refused: *This week has no run: use Run.*
The first calculation of a week is the run's. The current unfinished week, a
future week and a week more than 370 days back are refused too.

**The record.** The week is shown once: a recalculation adds no run row. It
writes one audit row `commission.recalculate` on the week's first run (who,
the reason, every bonus before, what was proposed and cancelled, what was paid
more), plus the ordinary `bonus.cancelled` and `bonus.proposed` rows. The
newest of those rows is the week's current answer. No column or table was
added.

**How a changed week is found** without slowing the run list: one query looks
for a sales write (`till.correct`, `till.enter_missed`, `sales.create`,
`sales.update`: a correction, a missed shift, a late close) on a day of the
week after the week's last calculation; only those weeks are worked out in
full, and marked only if the recalculation would change something. It misses
changes that write no such row (a rule edited, a person switched off, a hand
edit in the database): the button is on every week, and the preview is always
the truth.

**The correction itself says so** (card R10, the owner: *"just flag it to
admin/manager when he did the correction"*). When a till correction changes a
sales figure, or a missed shift is entered, and a run covers that day, the
answer carries what the recalculation preview (the same code) now says about
that week, on the sales just written:

| Who corrected | A paid commission is now too high | Anything else would change | Nothing would change |
|---|---|---|---|
| an admin | *&lt;name&gt; was paid $X more commission for the week of &lt;Monday&gt; than the corrected sales give. Nothing is taken back automatically.* (one line per person) | *The week of &lt;Monday&gt; needs recalculating: open Commissions.* | no line |
| a manager | *This correction changes a commission for the week of &lt;Monday&gt;, and one was already paid: tell an admin.* | *This correction changes a commission for the week of &lt;Monday&gt;: an admin or payroll admin will recalculate it.* | no line |

A missed shift says *This shift* instead, and its preview shows the same line
before saving (worked out as if the shift were entered: nothing is written). A
manager's line holds no amount, no name, no rule and no run, even for their
own till (their own commission is on My Pay). The correction's audit row
keeps it under `after.commission` (*commission: paid too much for the week of
&lt;Monday&gt;*, with the person and the amount), and the week shows **Sales
changed since this run** on the Commissions screen, whoever corrected it.
Nothing is created or taken back. If the check fails, the correction is still
saved: an admin reads *The commission could not be checked: look at the
Commissions screen.*, a manager the covers line as before.

### Worked example

Maya Chen sells on vape; the rule is 5% of vape sales over $1,000.

1. Monday's run: her week's sales are $1,500, so **$25.00** is proposed.
2. Wednesday her till of the 22nd is corrected to $2,100. The week is marked.
   The preview: *Maya Chen (Vape 5%, vape): $25.00 (proposed) is cancelled and
   $55.00 is proposed for approval.* Recalculate; approve; pay **$55.00**.
3. The till is corrected again, to $2,500 ($75.00 due). The preview: *$55.00
   already paid; the corrected sales give $75.00: $20.00 more is proposed for
   approval.* An adjustment of **$20.00**; approved and paid, $75.00 in all.
4. It is corrected down, to $1,800 ($40.00 due). The preview: *Maya Chen was
   paid $35.00 more than the corrected sales give. Nothing is taken back
   automatically.* Nothing is created; the week shows the $35.00.

## How it works

```mermaid
sequenceDiagram
    participant T as Monday trigger / Run button
    participant C as Commissions
    participant S as Sales
    participant R as CommissionRules
    participant B as Bonuses
    actor A as Approver

    T->>C: runForWeek(last Mon–Sun)
    C->>C: run already exists for this week? → skip (unless forced)
    C->>S: aggregateByStaffCompany(week)
    C->>R: rules active on week start
    loop each rule × covered staff
        alt percentage
            C->>C: sales > threshold? amount = (sales − threshold) × %
            C->>B: already paid by another percentage rule this week? → skip
        else fixed
            C->>C: threshold set and not cleared? → skip
            C->>B: this rule already paid this week? → skip
        end
        C->>B: create bonus · status proposed · source_rule_id · source_run_id
    end
    C->>C: write commission_runs row
    A->>B: approve → pending  (or cancel)
```

## Data

| Tab | Reads | Writes |
|---|:-:|:-:|
| `commission_rules` | ✓ | ✓ (rules screen) |
| `commission_runs` | ✓ | ✓ |
| `bonuses` | ✓ | ✓ |
| `sales`, `staff` | ✓ | |

A till correction in the Operations app
([shifts and the close](shifts-and-close.md#corrections-after-the-close))
changes the sales figures a run summed but never recalculates a run or its
proposals itself: the correction says a run covers the day, and an admin or
payroll admin recalculates the week ([above](#recalculating-a-week-operations-app)).

## Rules it must not break

- **Proposed, never paid automatically**
  ([ADR-0011](../adr/0011-commissions-are-proposed-then-approved.md)). A wrong
  rule costs a cancelled proposal, not money.
- **A manager sees no commission figure** (Operations app, card R5): not the
  runs, not the rules, not the runs over a corrected day; only their own on My
  Pay.
- **One run per week.** Re-running needs `force`, and the per-rule guards still
  prevent duplicates.
- **Approve, Cancel, Force re-run and Deactivate ask first, in the app's own
  sheet** (Operations app only; card S4,
  [ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md#changed-dec-6-one-confirm-sheet-one-reason-rule)).
  **Approve**, which did not ask before, says who will be owed how much and that
  it becomes payable; its button reads *Approve $52.32*; no reason. **Cancel** (a
  proposed commission), **⟳ Force re-run** (the last full week, named) and
  **Deactivate** (a rule) ask **why** (3 to 300 characters) and their buttons are
  red. Approve and Cancel are 44 px high and 8 px apart (card S3's CSS, held by
  `ui-confirm`). The reasons are kept in the audit rows: `bonus.cancelled` (`after.reason`,
  in place of the old page's fixed *Cancelled from Commissions view*),
  `commission.run` (`after.reason`, a second argument after `force`; a forced run
  of a week with no rule in force now writes that row when a reason is given) and
  `commission_rule.update` (`reason` in the input object, kept in `after.reason`).
  A reason given passes the one reason rule (`ops/src/lib/reason.ts`); none is
  accepted as before, because the old app and the frozen contract send none: the
  page always sends one, the API accepts none until the old app is retired. For
  `rpcCancelBonus` a blank or a value that is not text is still taken as before
  (the parity cases send them); a reason in text is checked after the bonus is
  found and cancellable, so *Bonus not found* and *Cannot cancel a paid bonus*
  keep their words. Inside Apps Script the browser's box asks, as before, and
  Approve does not ask.
- **A fee and a sales commission don't block each other.** Each bonus records
  the **rule** that produced it (`source_rule_id`), so a percentage rule
  ignores fee rows and a fee asks only whether *it* has paid this week
  ([ADR-0013](../adr/0013-fixed-amount-rules-record-their-source-rule.md)).
- **A deleted fee rule stops blocking anything**, and a legacy bonus with no
  rule ID still blocks as it always did.
- **A rule that would pay nothing is refused** at creation: a fixed rule needs
  an amount above zero, a percentage rule a percentage.
- **A recalculation replaces proposals and adjusts what was paid; it never
  edits, deletes or takes back** (card R6,
  [ADR-0038](../adr/0038-a-recalculated-week-replaces-proposals-and-adjusts-what-was-paid.md)):
  what it makes is proposed, an approved amount that changes is approved again,
  and it applies only what its preview showed.
- **The correction's flag is the preview's, and never costs the correction**
  (card R10): worked out by the recalculation's own code, after the write, in a
  savepoint; a failure leaves the correction saved. A manager's words carry no
  figure, name, rule or run.

## Code map

| What | Where |
|---|---|
| Server | `src/Commissions.gs`: `runForWeek_`, `runForPreviousWeek`, `installWeeklyTrigger` · `src/CommissionRules.gs`: `create`, `update`, `getActiveOn` · `src/Bonuses.gs`: `existsCommissionFor`, approve and cancel |
| RPC | `src/WebApp.gs`: `rpcGetCommissionRuns`, `rpcRunCommissionEngine`, `rpcGetProposedBonuses`, `rpcApproveBonus`, `rpcCancelBonus`, `rpcGetCommissionRules`, `rpcCreateCommissionRule`, `rpcUpdateCommissionRule` |
| UI | `src/Index.html`: `renderCommissionsTab`, `triggerCommissionRun`, `loadRulesTab`, `renderRulesTab`, `ruleTargetName_`, `openRuleForm` |
| Trigger | Sheet menu: **Install Weekly Auto-Trigger**; Mondays at `commission_run_hour` |
| Who sees (Operations app) | `ops/src/auth/roles.ts`: `requirePayViewer`, `viewerCanSeePay`; the handlers in `ops/src/rpc/handlers/commissions.ts` and `commission-rules.ts`; `ops/src/modules/till-corrections.ts` `commissionsFor`; page: `MORE_ITEMS` (`opsRoles`), `moreItemsFor_`, `prefetchTabs` |
| Pause (Operations app) | `ops/src/cron.ts`: `runWeeklyCommissions` reads `commission_run_paused`; `ops/src/rpc/handlers/commission-pause.ts`: `rpcGetCommissionRunPaused`; `src/Index.html`: `commissionRunPaused_` |
| Recalculate a week (Operations app) | `ops/src/modules/commission-recalc.ts`: `preview`, `apply`, `weekMarks`, `weekOf`; the engine's own `proposeLines`, `takenThisWeek`, `percentageRuleIdsOf` in `ops/src/modules/commissions.ts`; `ops/src/rpc/handlers/commission-recalc.ts`: `rpcPreviewCommissionRecalc`, `rpcRecalculateCommissionWeek`, `rpcGetCommissionWeekMarks`; `src/Index.html`: `commissionWeekMarks_`, `commissionRunRecalcHTML_`, `openCommissionRecalc_`, `commissionRecalcHTML_` |
| The correction's flag (Operations app) | `ops/src/modules/commission-recalc.ts`: `flagFor`, `flagSalesChange`, `flagAnswer`, `flagAudit`; `ops/src/db/tx.ts`: `aside`; called by `correct` (`till-corrections.ts`) and `work` (`missed-shifts.ts`), worded per role by `commissionsFor`; `src/Index.html`: `commissionFlagNotes_` |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/schedule.test.ts` (when it fires) | card K3: every firing of every day of 2026 and 2027 through the one decision: one run each Monday at 09:00 in Toronto (52 a year), never on another day or hour, never in the same firing as the copy; the handler never branches on `controller.cron`; a firing sends the guard's one statement and then exactly what the run sends; a failed run is thrown out of the handler with its audit row |
| `ops/test/cron.test.ts` (the schedule) | card K3: `wrangler.toml` names one expression in each section, equal to the code's; five fields, the hours exactly 7, 8, 13 and 14, day of month, month and weekday `*` |
| `ops/test/environment-marker.test.ts` (the environment) | card K2: the Monday run does nothing unless the Worker and its database say the same environment; a staging Worker over the production database writes no row |
| `ops/test/cron.test.ts` (the pause) | paused: no run, no bonus, exactly one `commissions.run_skipped` row and a result that says it was skipped; not paused (unset, false, blank, any other word): identical to before; paused then un-paused runs the week; the manual Run engine still works while paused; the setting accepts only true or false through `rpcUpdateSetting`; the small read answers an admin and a payroll admin and refuses the rest |
| `ops/test/manager-own-day.test.ts` (who sees) | card R5: the runs, the rules and the paused line answer an admin and a payroll admin and refuse a manager (router and handler, the current role mid-session) and an employee; no other answer a manager can get holds a run total, a percentage or another person's bonus; their own commission on My Pay |
| `ops-ui-build` (the drawer) | card R5: in the Operations app no Commissions entry and no commission warm-up for a manager; inside Apps Script the drawer is the frozen one for every role; the three reads named only by their own screens |
| `tests/suites/ui-audit-log.js` (the line) | "The Monday run is paused (Settings)." shows only in the Operations app and only when paused; Apps Script makes no call |
| `ops/test/commission-recalc.test.ts` (recalculating a week) | card R6: the review's case through the router (run, correct, marked, preview, apply, approve, pay, Payroll and My Pay to the cent; again up: the adjustment; down: "paid more", nothing taken back); every line of the table with a percentage and a fixed rule crossing their thresholds both ways; part paid; rounding; a legacy row; a missed shift; a later forced and Monday run propose no duplicate and skip nothing; a week with no run; the fingerprint (sales, a blank for a 0, rules, approvals, people); two applies at once; an apply racing a payment both ways; the four roles through the router and the handler; the week and reason rules; a rule ending mid-week; a person switched off since; a blank sales figure; the marks |
| `ops/test/correction-commission-flag.test.ts` (the correction's flag) | card R10, through the router: a paid week corrected down by an admin (the name and $13.27 to the cent, as the preview), by a manager (the no-figure line; the whole answer scanned for amounts, names, the rule, the run and its total) and by a manager on their own till; up (the "needs recalculating" line, a manager's second sentence); no change (no line); a week with no run (no statement reads the rules); the round trips; the audit row; the week marked after a manager's correction; the flag failing (the rules table taken away) keeps the correction; a missed shift's preview and entry agree; a shift across a week's end |
| `tests/suites/ui-commission-recalc.js` (the page) | card R6: what each role is offered, the mark and the recalculated line, the sheet's words and table, the reason, disabled when nothing changes, escaping; inside Apps Script the screen byte-identical to a frozen copy |
| `tests/suites/ui-pay-sheet.js` (the rule's person) | card S1: in the Operations app a one-person rule reads the person's name, an unknown id stays an id, no staff list still renders, names escaped; inside Apps Script the Rules screen byte-identical to a frozen copy |
| `commission-fixed` | a fee pays with or without sales; fee and commission both pay; order doesn't matter; once per week; stops when the rule ends; inactive pays nothing; deleted rule stops blocking; legacy rows still block; threshold makes a fee conditional; percentage rules unchanged; zero-paying rules refused |
| `tests/suites/ui-confirm.js` (asking first) | card S4: Approve, Cancel, Force re-run and Deactivate ask in the app's own sheet in the Operations app (the facts, the words of each button, the reason where asked, the exact call, the toast); Approve and Cancel 44 px and 8 px apart; inside Apps Script the browser's box (and no box for Approve) and the calls exactly as the frozen copy |
| `ops/test/confirm-reasons.test.ts` (the reasons) | card S4, through the real router: cancel, forced re-run and deactivate with a reason (in the audit row), without one (as before, and the old page's fixed words), with a bad one (refused, nothing written); an unknown bonus is still *not found* whatever the reason |

## History

- **Dec 10, 2026 (card K3):** the Monday run and the nightly copy share one
  cron expression per Worker, `0 7,8,13,14 * * *` (the Free plan allows 5 cron
  triggers per account; four per Worker did not leave room for production next to
  staging). The handler decides by the Toronto clock, Monday 09:00, never by the
  cron string, and the expression has no weekday, so `MON` and `1` no longer
  matter. Still one run a Monday at 09:00 in Toronto, paused setting and audit
  as before.
- **Dec 10, 2026 (card K2):** the Monday run (like every scheduled job) runs
  only when the Worker and its database say the same environment; otherwise it
  does nothing and logs one line, so a staging Worker left pointing at the
  production database can never make a second run
  ([ADR-0045](../adr/0045-the-database-says-which-environment-it-is.md)).
- **Dec 2026 (card K1):** while the old app is frozen (`app_read_only`) its Monday trigger does nothing: no run, no bonus, no audit row; *Run Commission Engine* in the Sheet menu asks first, saying the app is frozen ([read-only mode](read-only-mode.md), [ADR-0044](../adr/0044-the-old-app-is-frozen-by-one-setting.md)).

- **Dec 6, 2026 (card S4, review B5):** in the Operations app Approve asks
  first (who, how much, that it becomes payable), and Cancel, Force re-run and
  Deactivate ask in the app's own sheet with a reason, kept in the audit rows.

- **Dec 2026 (card S1):** a one-person rule names the person on the Rules screen
  (Operations app), not their id.
- **Dec 6, 2026 (card R10, the owner):** the till correction and the missed
  shift flag a commission they change, as they are saved (an admin: who was
  paid how much too much; a manager: that one changed and whether one was
  already paid); kept in the correction's audit row
  ([ADR-0038](../adr/0038-a-recalculated-week-replaces-proposals-and-adjusts-what-was-paid.md#changed-dec-6-the-owner-the-correction-itself-flags-an-overpaid-commission)).
- **Dec 6, 2026 (card R6, review A11, the owner):** an admin or payroll admin
  can recalculate a past week whose sales changed (Operations app): proposals
  are replaced, what was paid is adjusted by a proposed difference, nothing is
  taken back; the week is marked when its sales changed since; the correction
  sheets point to it ([ADR-0038](../adr/0038-a-recalculated-week-replaces-proposals-and-adjusts-what-was-paid.md)).
- **Dec 6, 2026 (card R5, the owner):** commissions are hidden from a manager
  in the Operations app: the runs, the rules and the paused line are refused,
  the drawer does not offer the screen, and a till correction says only that a
  run covers the day. Their own commission stays on My Pay.
- **Nov 2026 (card P4-13):** the pause setting `commission_run_paused` and the
  line on the Commissions screen (Operations app only; nothing to port).
- **#23 (Sep 2026):** fixed-amount rules, for a weekly management fee.
- **Batch 3:** weekly engine, rules, proposed → approved bonuses.
- **Dec 10 (Operations app):** the weekly schedule names its day (`MON`). Written as `1` it fired on Sundays on
  Cloudflare, where 1 is Sunday, and the handler (which checks for Monday 09:00 in Toronto) did nothing: hosted
  staging got no run on Monday Dec 7. A test now refuses a numbered weekday in any schedule.
