# Deliveries

> The till's delivery orders of a day, with whom to hand each to (name, phone),
> the address and what to collect, and four marks under the till's rules: the
> arrival time, out for delivery, delivered (cash or card), could not deliver.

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
- Each delivery of the day shows the **customer's name** (the driver hands the
  order only to this person), the order code and phone, its state, the address
  (**Open in Maps**), the customer's note, what to collect at the door (*Collect
  $44.07 in cash*, *Paid online*), how many items, and the time the till expects
  it at the door. **Call** dials the customer. There is no item list, email or
  map position: the till's answer has none.
- The marks, only for a delivery the shop **accepted** or that is **out** (the
  till's rule; accepting a waiting order stays in the Office):
  - **Set arrival time**: in 10, 20, 30 or 45 minutes, or a time (Toronto); from
    now to 7 days ahead.
  - **Out for delivery**, from accepted.
  - **Delivered**, from accepted or out. It says whom to hand it to, and that it
    records the photo-ID check (in the till, Delivered means "delivered, ID
    checked"; the owner decided a mark here means the same). For an order
    paid at the door it shows the amount (the order's total, as the till gave it)
    and asks only cash or card; for one already paid, nothing is collected.
  - **Could not deliver**: one of the till's four reasons (nobody home, no ID,
    the name did not match, other), with a note; *Other* needs the note.

The marks are kept in Operations, each with an audit row. They are **not sent to
the till yet**: the till offers its marks in its next minor version. Until then a
card says *Marked here; not sent to the till yet: mark it in the Office too.*

## Rules it must not break

- **The till is the order's record.** Its state (waiting, accepted, out,
  delivered, failed, cancelled) is shown beside the marks made here. A delivery
  is named by its **order code** (unique in the company, never reused).
- **The customer's details go nowhere** (the contract's ground rule): not to an
  AI service, a third party, a log or an audit row (audit rows name the order
  code only), and the customer is never messaged from Operations.
- **Waiting, cancelled, done in the Office, or gone:** no mark at all, refused in
  words. *Gone* is an order the till no longer lists for its day (the shop
  changed it to a pickup): not an error, and it comes back if listed again. A
  read with a row it could not use calls nothing gone.
- **Delivered means ID checked**, with no extra tick: it records who checked and
  when. A driver who could not check uses *Could not deliver* (no ID, name did not
  match).
- **Delivered:** cash or card at exactly the amount to collect (a different
  amount is refused, not recorded), or nothing for an order already paid
  (recorded as $0, the one place a zero is a real answer: nothing was taken).
- **A delivery is marked delivered or could-not-deliver once.**
- **Blank is not zero:** a count of items or a "paid" the till did not give shows
  as *items not given*, never 0.
- **The customer's details are kept 7 days after the delivery ended**, then
  blanked by the nightly job (after the 3:00 copy): name, phone, street, unit,
  city and note. The order code, the postal code and the outcome stay. A later
  read never writes them back (the till also stops giving them after 7 days).
  "Ended" is our outcome recorded, or its day 7 days past whatever its state.
- **Who:** the *Deliveries* tick, read with the session (`can()`), never a role.
- **Every mark is in the audit log** (`delivery.eta`, `delivery.out`,
  `delivery.delivered` with what was collected, `delivery.failed` with the
  reason, `delivery.details_wiped`), naming the order code, never the customer.

## How it works

```mermaid
sequenceDiagram
    participant T as Till (GET /deliveries, 1.2.0)
    participant O as Operations app
    participant P as Person with the Deliveries tick
    P->>O: Read the till's deliveries now
    O->>T: yesterday to a week ahead
    T-->>O: order code, state, day, eta, name, phone, address, note, paid, to collect, units
    Note over O: an order no longer listed for its day: gone (changed to a pickup)
    P->>O: Set arrival time, Out for delivery
    P->>O: Delivered (cash / card at the total, or nothing) or Could not deliver (one of 4 reasons)
    Note over O: kept here with an audit row; sent to the till once it offers the marks
    Note over O: 7 days after it ended: name, phone, address and note blanked
```

## Data

Migrations 0029 and 0034, Operations only: `deliveries` (the order as last read,
and the marks: `eta_*`, `out_*`, `outcome_*`, `collected_*`) and
`delivery_customers` (the name, phone, address and note, wiped, never deleted).
A delivery read from the till gets its own id and is matched on `order_number`
(unique). The run tables
of 0029 (`delivery_runs`, `delivery_run_stops`) stay, no longer written. The app
may update only the columns `ops/src/db/app-updates.json` lists and may delete
nothing.

The till's call is frozen in `ops/contracts/till-api.v1.yaml` (1.2.0, Dec 15);
the fake till's answers are checked against it. It is not in production yet:
until the till offers the call, *Read* says *The till does not offer its
deliveries yet*, and the screen is tested against the fake
(`ops/src/till/fake.ts`, invented customers). The first read against production
waits for the owner's go-ahead.

## Code map

| Part | Where |
|---|---|
| The module | `ops/src/deliveries/deliveries.ts` |
| Calls | `ops/src/rpc/handlers/deliveries.ts`: `rpcGetDeliveries`, `rpcRefreshDeliveries`, `rpcSetDeliveryEta`, `rpcMarkDeliveryOut`, `rpcMarkDelivered`, `rpcMarkDeliveryFailed` |
| The till read | `ops/src/till/client.ts` `listDeliveries` (GET /deliveries, 1.2.0) |
| The wipe | `wipeOld`, run by `wipeDeliveryDetails` in `ops/src/index.ts` after the nightly copy |
| Screen | `src/Index.html`: `loadDeliveriesTab`, `deliveryCardHTML_`, `deliveryTel_`, `openDeliveryEta_`, `openDeliveryCollected_`, `openDeliveryFailed_` |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/deliveries.test.ts` | the read, matched on the order code (written, updated, never duplicated; the customer's name and phone; the call not offered yet, the link off or the till down write nothing; an unreadable row left out; a unit count not given is blank; an order no longer listed is gone, and comes back); the four marks under the till's rules (accepted or out only; delivered at the order's total, cash or card, or nothing when paid; the four reasons; the arrival-time window), with who and when; waiting, cancelled, Office-done and gone refused; the tick, not a role; nothing leaves the app and no audit row holds the customer's details; the 7-day wipe of name, phone, address and note; ops_app may not delete or write a run |
| `ops/test/till-fake.test.ts` | the fake till's deliveries validate against the frozen contract |
| `tests/suites/ui-deliveries.js` | the screen: one Deliveries item by the tick and no My deliveries; a card's name, phone (Call, digits only), address, note, what to collect and items, escaped; the buttons each state offers; Delivered names whom to hand it to and asks only cash or card; Could not deliver offers the four reasons; the calls each tap sends |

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
- **Dec 15, 2026: the frozen 1.2.0** (not live). The till side agreed to send the
  customer's name and phone (the owner asked for them, so the driver can check
  who receives the order and call). The screen shows the name, the phone and a
  **Call** button. A delivery is named by its order code; an order no longer
  listed is *gone* (changed to a pickup). The marks follow the till's rules:
  accepted or out only, delivered at the order's total, four reasons for could
  not deliver. The name and phone are wiped with the address after 7 days.
  Delivered records the photo-ID check (the owner: Delivered implies ID checked).
