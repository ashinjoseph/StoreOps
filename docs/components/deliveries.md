# Deliveries

> The till's delivery orders of a day, with the address and what to collect,
> and four marks: the arrival time, out for delivery, delivered (with what was
> collected), could not deliver.

<!-- No screenshot: this screen exists only in the Operations app (ADR-0023), and the
     docs runtime (scripts/docs/runtime.js) runs the Apps Script server, which has no
     delivery calls. Nothing in scripts/docs/screens.js can render it. -->

## What it does

The till side's answer and the owner's decision (Dec 15, 2026,
[ADR-0056](../adr/0056-deliveries-are-read-and-marked-not-planned.md)):
Operations uses the till for deliveries in two ways only, **reading** a store's
deliveries and **marking** a delivery's progress. It is not a route to an AI
assistant, and it never sends delivery details to an AI service or anyone else.
Route planning is the Office's.

**More → Deliveries** (whoever holds the *Deliveries* tick: the admin and the
manager on day one; a driver given the tick too):

- **Read the till's deliveries now** reads yesterday to a week ahead.
- Each delivery of the day shows its order code, its state, the address (**Open
  in Maps**), the customer's note, what to collect at the door (*Collect $44.07
  in cash*, *Paid online*), how many items, and the time the till expects it at
  the door. There is no customer name or phone, no item list and no map
  position: the till's answer has none.
- The marks:
  - **Set arrival time**: in 10, 20, 30 or 45 minutes, or a time (Toronto).
  - **Out for delivery**.
  - **Delivered**, after out (as on the till): it asks what was collected at the
    door, cash or card with the amount (the amount to collect filled in), or
    nothing collected.
  - **Could not deliver**, with a reason.

The marks are kept in Operations, each with an audit row. They are **not sent to
the till yet**: the till offers its marks in its next minor version. Until then a
card says *Marked here; not sent to the till yet: mark it in the Office too.*

## Rules it must not break

- **The till is the order's record.** Its state (waiting, out, delivered, failed,
  cancelled) is shown beside the marks made here.
- **Nothing leaves Operations** but the read of the till: no message to the
  customer, no assistant tool, no third party.
- **A cancelled order** takes only *Could not deliver*; the other marks are
  refused in words.
- **Delivered comes after Out for delivery**, and says what was collected: cash
  or card with an amount above zero, or nothing collected (recorded as $0, the
  one place a zero is a real answer: nothing was taken).
- **A delivery is marked delivered or could-not-deliver once.**
- **Blank is not zero:** a count of items or a "paid" the till did not give shows
  as *items not given*, never 0.
- **The address is kept 7 days after the delivery is done**, then blanked by the
  nightly job (after the 3:00 copy): street, unit, city and note (and the name and
  phone a row read before Dec 15 may hold). The order code, the postal code and
  the outcome stay. A later read never writes them back. "Done" is our outcome
  recorded, or the till's delivered, failed or cancelled with its day past; an
  order nobody closed is wiped once its day is 7 days past.
- **Who:** the *Deliveries* tick, read with the session (`can()`), never a role.
- **Every mark is in the audit log** (`delivery.eta`, `delivery.out`,
  `delivery.delivered` with what was collected, `delivery.failed` with the
  reason, `delivery.details_wiped`).

## How it works

```mermaid
sequenceDiagram
    participant T as Till (GET /deliveries, 1.2.0)
    participant O as Operations app
    participant P as Person with the Deliveries tick
    P->>O: Read the till's deliveries now
    O->>T: yesterday to a week ahead
    T-->>O: order code, state, day, expected time, address, note, paid, to collect, item count
    P->>O: Set arrival time, Out for delivery
    P->>O: Delivered (cash / card / nothing, and the amount) or Could not deliver (why)
    Note over O: kept here with an audit row; sent to the till once it offers the marks
    Note over O: 7 days after done: the address is blanked
```

## Data

Migrations 0029 and 0034, Operations only: `deliveries` (the order as last read,
and the marks: `eta_*`, `out_*`, `outcome_*`, `collected_*`) and
`delivery_customers` (the address and note, wiped, never deleted). The run tables
of 0029 (`delivery_runs`, `delivery_run_stops`) stay, no longer written. The app
may update only the columns `ops/src/db/app-updates.json` lists and may delete
nothing.

The till's call is a **draft** until the till side freezes 1.2.0:
`ops/contracts/till-api-deliveries.draft.yaml` is Operations' reading of their
field list. Until the till offers the call, *Read* says *The till does not offer
its deliveries yet*, and the screen is tested against the fake
(`ops/src/till/fake.ts`, invented addresses).

## Code map

| Part | Where |
|---|---|
| The module | `ops/src/deliveries/deliveries.ts` |
| Calls | `ops/src/rpc/handlers/deliveries.ts`: `rpcGetDeliveries`, `rpcRefreshDeliveries`, `rpcSetDeliveryEta`, `rpcMarkDeliveryOut`, `rpcMarkDelivered`, `rpcMarkDeliveryFailed` |
| The till read | `ops/src/till/client.ts` `listDeliveries` (draft endpoint) |
| The wipe | `wipeOld`, run by `wipeDeliveryDetails` in `ops/src/index.ts` after the nightly copy |
| Screen | `src/Index.html`: `loadDeliveriesTab`, `deliveryCardHTML_`, `openDeliveryEta_`, `openDeliveryCollected_` |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/deliveries.test.ts` | the read (written, updated, never duplicated; the call not offered yet, the link off or the till down write nothing; an unreadable row left out; an item count not given is blank); the four marks with who and when, out before delivered, what was collected, each refusal; a cancelled order; the tick, not a role; nothing leaves the app; the 7-day wipe; ops_app may not delete or write a run |
| `tests/suites/ui-deliveries.js` | the screen: one Deliveries item by the tick and no My deliveries; a card's address, note, what to collect and items, escaped; no name, phone, ID or route; the buttons each state offers; the calls each tap sends; Delivered asks what was collected |

## History

- **Dec 12, 2026: built** (card P5-07, not live): copied in with customer details,
  planned by an assistant, approved by a person, ETA messaged to the customer, ID
  check. [ADR-0052](../adr/0052-deliveries-are-copied-planned-by-an-assistant-and-approved.md).
- **Dec 15, 2026: read and mark** (not live). The till side's answer and the
  owner's decision: no assistant planning, no customer name, phone or location,
  no ETA message, no ID tick. One Deliveries screen with the arrival time, out
  for delivery, delivered with what was collected, could not deliver. My
  deliveries, the runs and the two assistant tools are gone. Migration 0034.
  [ADR-0056](../adr/0056-deliveries-are-read-and-marked-not-planned.md).
