# 0038. A recalculated week replaces its proposals and adjusts what was paid; nothing is taken back

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [commissions](../components/commissions.md), [shifts and close](../components/shifts-and-close.md), [payroll](../components/payroll.md)

## Context

Commissions are worked out once a week from that week's sales, and the engine
only **proposes** ([ADR-0011](0011-commissions-are-proposed-then-approved.md)).
In the Operations app a past till can be corrected and a missed shift entered
([ADR-0023](0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)), so
the sales a run summed can change after it. The review of 5 December (item
A11) found that nothing in the app could then put the commission right: the
forced re-run covers last week only, and even forced it skips every rule that
already produced a bonus that week, so the amount never changes. The
correction sheets told the admin a run covered the day and stopped there.
Since card R5 a manager can correct tills too, and is told "an admin or
payroll admin will re-run it". The owner asked for this to be fixed.

By then a week's bonuses can be in any state: proposed, approved (pending),
paid in part or in full, or cancelled by a person.

## Decision

In the Operations app only, an admin or a payroll admin recalculates one
finished week that has a run (its Monday; not the current week, not a future
one, not more than 370 days back), with a reason, in two calls:
`rpcPreviewCommissionRecalc` (writes nothing) and
`rpcRecalculateCommissionWeek` (applies what the preview showed).

1. **The same engine.** What each rule gives each person is worked out with the
   rules in force on the week's Monday and the sales as they are now, by the
   engine's own functions (`getActiveOn`, `aggregateByStaffCompany`, and
   `proposeLines`, which `runForWeek` now calls too). Only the week's legacy
   commissions (no rule recorded) are taken as already there, and they block
   every percentage rule of that person and till, as the engine's guard lets
   them; they are never touched. The people covered are the active ones and
   anyone holding a commission of the week.
2. **Compared per rule, person and till** with the week's commissions from that
   rule. A paid one, and an approved one already part paid, are **committed**
   (P); a proposed one and an approved one with nothing paid are **open** (O);
   a cancelled one does not count. With N what the rule gives now:
   N = P + O: no change. Otherwise every open one is **cancelled**
   ("Replaced by the recalculation of &lt;day&gt;"), and if N > P a new
   **proposed** bonus for N − P is made (an adjustment when P > 0, its note
   naming the week and what was already paid); if N < P **nothing** is made and
   nothing taken back, and the preview says "&lt;name&gt; was paid $X more than
   the corrected sales give. Nothing is taken back automatically." An approved
   amount that changes is therefore approved again by a person.
3. **Every new bonus** is `proposed`, of type `commission`, carries the rule's
   id, the week and the week's first run, so the engine's own guards count it
   as that rule's bonus: a later Monday run or forced run proposes nothing more
   for it.
4. **Preview, then apply, with nothing in between.** The preview carries a
   SHA-256 fingerprint of what it was worked out from: the week's sales rows as
   stored (a blank is not a 0), the rules, the people, the week's commissions
   and what was paid on the approved ones. The apply takes the engine's week
   lock, then the staff rows, then the bonus rows (the order a payment locks
   in), works it all out again and refuses if the fingerprint differs
   ("Something changed since you looked: look again."). It is one transaction.
5. **The record.** The week keeps one current answer: no run row is added; one
   audit row `commission.recalculate` is written on the week's first run (who,
   the reason, every bonus before, what was proposed and cancelled, what was
   paid more than due), with the ordinary `bonus.cancelled` and
   `bonus.proposed` rows. The newest such row is what the run list shows. No
   column or table is added.
6. **A week with no run is refused** ("This week has no run: use Run."): the
   first calculation of a week is the run's.
7. **Marked when it changed.** The run list marks a week **Sales changed since
   this run** when a sales write (`till.correct`, `till.enter_missed`,
   `sales.create`, `sales.update`) on one of its days is later than its last
   calculation **and** the recalculation would change something
   (`rpcGetCommissionWeekMarks`, a read the run list makes; `rpcGetCommissionRuns`
   is unchanged because the parity harness compares it with the old app).

## Consequences

- ✅ A corrected week can be put right, for the amounts the corrected sales
  give, by the engine's own arithmetic, and the person who approves still sees
  every new amount before it is payable.
- ✅ No money record is edited or deleted (hard rule 9): a cancelled proposal
  and an adjustment are both visible, each with its audit row.
- ✅ A payment and a recalculation of the same bonus cannot both win: whichever
  locks first, the other is refused and says why.
- ⚠️ What was paid more than the corrected sales give is **not** recovered. It
  is said in words and kept in the audit row; deciding what to do about it is
  a person's (the owner has not yet said what should happen).
- ⚠️ A week's bonuses can now include several for one rule (the paid one and an
  adjustment, or a cancelled one and its replacement). Payroll counts them as
  separate bonuses; the engine's guards ask only whether one exists.
- ⚠️ The mark is a hint: it misses a change that writes no sales row (a rule
  edited, a person switched off, a hand edit), so every week offers the button
  and the preview is the truth.
- ⚠️ An approved bonus part paid is treated as paid for its whole amount (it is
  never cancelled under a payment); if less is due, the rest of it is still
  payable and the preview says the person was paid more.

## Alternatives considered

- **Edit a bonus's amount in place.** Simplest, but an approved amount would
  change under the approver, a paid one would no longer match its payment, and
  the history of what was proposed would be lost (hard rule 9; ADR-0011).
- **Re-run the engine with its guards off.** It would propose a second full
  bonus beside the first for every rule, and pay twice whatever was approved or
  paid; the guards exist to stop exactly that (ADR-0013).
- **Negative bonuses for what was paid too much.** It would take money back
  automatically, from someone's next pay, on the strength of a correction that
  may itself be wrong; the engine only proposes and never takes. Left to a
  person.
- **A new run row per recalculation, as a forced run makes.** The run list
  would show the week several times with figures that are not what the week
  now holds.

## Changed (Dec 6, the owner): the correction itself flags an overpaid commission

What was paid more than the corrected sales give was said only in the
recalculation's preview, which someone opens later on the Commissions screen.
Asked what should happen, the owner answered: *"just flag it to admin/manager
when he did the correction"*. Since card R5 a manager corrects tills and
enters missed shifts too, and is shown no commission figure. So, in the
Operations app (card R10):

1. **When.** After a till correction that changes a sales figure
   (`rpcCorrectTillSession`), after a missed shift is entered
   (`rpcEnterMissedShift`) and in its preview (`rpcPreviewMissedShift`), when a
   run covers the day. No run over the day: nothing is worked out (the run
   check was already made). A shift has one business date, so one week.
2. **What.** The recalculation's own preview (`workOut`, the same code, never a
   copy) for the day's week on the sales as they now are, in the same
   transaction after the write (`flagFor` / `flagSalesChange` in
   `ops/src/modules/commission-recalc.ts`). The preview of a missed shift adds
   the row it would write to the week's, through `Sales.totalForRow` and the
   engine's rounding, and writes nothing.
3. **The words.** An admin (a payroll admin cannot call these): *&lt;name&gt; was
   paid $X more commission for the week of &lt;Monday&gt; than the corrected
   sales give. Nothing is taken back automatically.* per person, the amount
   summed over their rules with the engine's rounding; *The week of
   &lt;Monday&gt; needs recalculating: open Commissions.* for any other
   difference; nothing when nothing would change. A manager: *This correction
   changes a commission for the week of &lt;Monday&gt;, and one was already
   paid: tell an admin.* or *This correction changes a commission for the week
   of &lt;Monday&gt;: an admin or payroll admin will recalculate it.* (*This
   shift* for a missed shift): no amount, no name, no rule, no run, even for
   their own till.
4. **The record.** The change's audit row gains `after.commission`: *commission:
   paid too much for the week of &lt;Monday&gt;* with the person and the amount
   (the audit log is admin only), or *needs recalculating*. The week's
   existing mark, **Sales changed since this run**, shows whoever corrected it.
5. **Never at the correction's cost.** The flag only reads, inside a savepoint
   (`aside` in `ops/src/db/tx.ts`, two round trips more than its nine reads).
   If anything in it fails, the transaction is rolled back to the savepoint, the
   correction is kept, an admin reads *The commission could not be checked:
   look at the Commissions screen.* and a manager the line about the run as
   before; the audit row says *commission: could not be checked*.
6. **Not changed:** the recalculation itself, nothing is taken back, no
   message is sent. Attendance corrections are not flagged: hours do not feed
   a commission (the engine sums sales only).

Rejected: **working it out after the commit**, which the router does not
offer (one transaction per call) and which would let the answer and the audit
row disagree; **a flag in the same transaction without a savepoint**, where a
failing read would roll the correction back.
