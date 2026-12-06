# Cash handling

> Track every dollar a cashier walks out with until it reaches the cash
> manager, shift by shift, with a record of who said it moved.

![Cash Handling: three cashiers holding this week's takings, with weekly drops below](../images/cash.png)

## What it does

At close, whatever the drawer holds beyond the float (and beyond anything moved
into the lotto pot) is **cash in hand**: the cashier takes it. The **Cash
Handling** screen shows:

- **Cash in your hands:** what you're holding, by till and by shift.
- **Out with staff** (cash manager and admin): everyone holding cash, the
  total, and the oldest shift still out. Shifts out longer than
  `cash_handover_stale_days` (default 7) are flagged.
- **Receive / Hand over:** record a handover. Either the cashier or the cash
  manager records it, and it takes effect at once.
- **All handovers:** the ledger, including who recorded each one. A wrong
  entry is **voided**, never deleted.

## How it works

```mermaid
flowchart LR
    close["Shift closes<br/>cash_removed_at_close =<br/>counted − float − moved to pot"] --> hold[("Held by the cashier<br/>per shift")]
    hold --> rec["Handover recorded<br/>by cashier, cash manager or admin"]
    rec --> alloc["Allocate oldest shift first<br/>fill each before the next"]
    alloc --> items[("cash_handover_items<br/>one per settled shift")]
    alloc --> left{"anything left<br/>in hand?"}
    left -- "yes" --> note["a note is required<br/>'why is some still out?'"]
    left -- "no" --> done["settled"]
    items --> pos["Position = removed − settled<br/>per shift, per person"]
```

The guards run **before** anything is written:

- you can't hand over more than you hold;
- a handover that leaves cash in hand needs a reason;
- only the cashier, the cash manager or an admin can record it;
- with no `cash_manager_staff_id` configured, there's nobody to hand to, and
  the error says which config key to set.

A shift an admin enters after the fact (Operations app, [entering a shift after the fact](shifts-and-close.md#entering-a-shift-after-the-fact)) counts like any close: its cash removed is held by the cashier until a handover settles it.

## Data

| Tab | Reads | Writes |
|---|:-:|:-:|
| `till_sessions` (`cash_removed_at_close`) | ✓ | |
| `cash_handovers` | ✓ | ✓ |
| `cash_handover_items` | ✓ | ✓ |
| `staff`, `config` | ✓ | |

A till correction in the Operations app
([shifts and the close](shifts-and-close.md#corrections-after-the-close))
changes `cash_removed_at_close`, so what the cashier holds moves with it; it
never touches a handover, and it is refused when the corrected cash would be
less than what has already been handed over from that till (void the handover
first).

## Rules it must not break

- **Oldest first**, the same walk payroll uses, so "which shift's cash is
  still out" always has an answer and not just a running total.
- **Never deleted.** Voiding flips the status, keeps the row, and releases
  its allocations.
- **A void asks first, with a reason** (Operations app only; card S4,
  [ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md#changed-dec-6-one-confirm-sheet-one-reason-rule)).
  **Void** opens the app's own sheet: who handed what to whom, the day, who
  recorded it, how many shifts it settled, and that the amount goes back onto the
  giver's balance; it asks **why** (3 to 300 characters) and its button reads
  *Void this handover*, in red. The reason goes after the handover id in
  `rpcVoidCashHandover` and is kept in the `cash.handover.void` audit row
  (`after.reason`; the table has no column for it). A reason given passes the one
  reason rule (`ops/src/lib/reason.ts`); one left out is accepted as before, because
  the old app and the frozen contract send none: the page always sends one, the API
  accepts none until the old app is retired. Inside Apps Script the browser's box
  asks, as before.
- **`recorded_by` is permanent and shown on screen.** That replaces a
  two-party confirmation: the ledger says who claimed the money moved.
- **Nobody hands cash to themselves** (Operations app, card R2, review A2).
  A handover whose receiver is its giver is refused, whoever records it:
  *You cannot hand cash to yourself: choose who is taking it.* It is checked
  after the old refusals (more than is held, a part with no reason, who may
  record it) and before anything is written. The cash manager handing over
  their own cash with no receiver named would default to themselves, so it is
  refused too. Handing to **any other active person** stays allowed; so does
  an inactive receiver (the old rule, unchanged). The handover sheet's
  **Handed to** list offers every active person but the giver; the cash
  manager is chosen unless they are the giver, and then Record stays off
  until someone is chosen. The old app (`src/CashHandling.gs`) still allows
  it; the parity harness declares the difference (`SELF_HANDOVER_RULE`).
- **Old rows with giver = receiver are left alone.** An imported database may
  hold some (the old app allowed them). They read as they always did: their
  items count as settled, so that cash is shown **in nobody's hands** (the
  giver's balance drops, and the receiver's never rises, since a balance is
  only what left a person's own drawers). To find them: the ledger
  (*All handovers*) shows such a row with the same name on both sides. Voiding
  it (cash manager or admin) puts the cash back on the giver's balance.
- **One lock order with the till correction** (Operations app, card S1, review
  B9). A handover locks the giver's staff row first, then its new items
  reference the till sessions they settle. A till correction for the same
  cashier used to lock the session first and the staff row second: at the same
  moment the two waited on each other (Postgres 40P01) and one answered
  SERVER_ERROR. Every money call now locks the person's staff row before any
  till, sales, day, handover, payment or bonus row: the order is written once
  in `ops/src/db/tx.ts` (LOCK ORDER) and in the
  [overview](../architecture/overview.md#one-lock-order-for-money).
- **Not checked, by decision so far** (reported, not changed, by card R2): a
  handover may be received by an inactive person; and nothing stops the
  person who voids a handover from being one of its parties (the cash manager
  can void a handover made to them, or one of their own). Every void is
  audited with who did it.

## Code map

| What | Where |
|---|---|
| Server | `src/CashHandling.gs`: `record_`, `voidHandover_`, `getOutstandingForStaff_`, `getAllOutstanding` |
| RPC | `src/WebApp.gs`: `rpcGetCashPosition`, `rpcRecordCashHandover`, `rpcVoidCashHandover`, `rpcGetCashOutstandingFor`, `rpcGetCashHandoverHistory` |
| UI | `src/Index.html`: `renderCashTab`, `cashHandoverRow`, `openHandoverSheet` |

## Tests

| Suite | Holds down |
|---|---|
| `cash-handling` | balance is what left the drawer; settlement oldest-first across every till; can't exceed what's held; preview and write agree; voiding returns the cash; missing tables degrade instead of throwing |
| `rpc-guards` | a cashier hands over only their own cash; the cash manager may record for anyone; voiding is cash manager or admin only; another person's balance is privileged |
| `public-report` | the 7-day report's cash section: who holds what, this week's handovers |
| `ops/test/cash-handling.test.ts` | the Operations app's module and RPCs; card R2: a handover to oneself refused after the old refusals, whoever records it, nothing written |
| `ops/test/review-r2.test.ts` | card R2 through the real router: a cashier, the cash manager (defaulting to themselves) and an admin on someone's behalf refused; any other person allowed; an old giver = receiver row read as before, and voidable |
| `ops/test/lock-order.test.ts` | card S1, through the real router: a till correction and a handover for the same cashier at the same instant, 50 times, both always ok (no 40P01, no SERVER_ERROR) and every dollar accounted for; the same for the correction with a shift payment, a correction of another of their days and a handover void |
| `ui-review-r2` | the handover sheet's **Handed to** list: never the giver, the cash manager chosen unless they are the giver, Record off until someone is chosen, the call names the receiver |
| `ui-confirm` | card S4: **Void** asks in the app's own sheet in the Operations app (the facts, the reason and its refusals in the page, one call for two taps, the toast); inside Apps Script the browser's box and the call exactly as the frozen copy |
| `ops/test/confirm-reasons.test.ts` | card S4, through the real router: a void with a reason keeps it in the audit row; without one, accepted as before; a bad one refused by the one reason checker and the handover stands |

## History

- **Card S4 (Dec 6, 2026, review B5):** in the Operations app a void asks in the
  app's own sheet and asks why; the reason is in the audit row.

- **Card S1 (Dec 2026, review B9):** a handover and a till correction for the same
  cashier at the same moment no longer deadlock: one lock order for every money
  call.
- **Batch 8:** cash handling, "the other half of the drawer". Takings are
  tracked past the close for the first time.
- **Card R2 (Dec 2026, review A2):** in the Operations app nobody hands cash
  to themselves (before, the giver's balance dropped to $0 and nobody was
  shown holding it). The handover sheet gained a **Handed to** list. Old rows
  with giver = receiver are read as before and can be voided.
- **Card R7 (Dec 2026, review A13):** the database refuses the Operations app's
  role a change to a handover's amount, giver, receiver or day, or to a
  handover item; voiding stays allowed ([ADR-0039](../adr/0039-the-app-role-may-update-only-the-columns-it-updates.md)).
