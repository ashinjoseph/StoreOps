# Deliveries

> The till's delivery orders of a day, with whom to hand each to, what is in the
> bag and its bill, and the driver's marks sent to the till. An assistant can plan
> the run; the driver uses its plan or dismisses it.

<!-- No screenshot: this screen exists only in the Operations app (ADR-0023), and the
     docs runtime (scripts/docs/runtime.js) runs the Apps Script server, which has no
     delivery calls. Nothing in scripts/docs/screens.js can render it. -->

## What it does

Deliveries are worked in Operations, and the till is their source (contract
1.3.0, the owner's decision of Dec 29;
[ADR-0057](../adr/0057-delivery-plans-and-marks-go-to-the-till.md)).

**More → Deliveries** (whoever holds the *Deliveries* tick: the admin and the
manager on day one; a driver given the tick too):

- **Read the till's deliveries now** reads yesterday to a week ahead.
- Each delivery of the day shows the **customer's name** (the driver hands the
  order only to this person), the order code and phone with a **Call** button,
  its state, the address (**Open in Maps**), the customer's note, what is **in the
  bag** with the till's prices and the **bill** (subtotal, discount, delivery,
  HST, total and how it is paid), what to collect at the door, and the time the
  till expects it at the door. Operations shows the till's numbers and never
  works them out again.
- **A plan for today's run**, when an assistant proposed one, sits above the run:
  each stop in the plan's order with its time now and its new time. **Use this
  plan** sends it to the till, which sets each time and emails each customer whose
  time changed, and says how many were set, already right or skipped. **Dismiss**
  sends nothing.
- The marks, only for a delivery the shop **accepted** or that is **out** (the
  till's rule; accepting a waiting order stays in the Office), each sent to the
  till as the person who pressed it (their own till login), and the till emails
  the customer:
  - **Set arrival time**: in 10, 20, 30 or 45 minutes, or a time (Toronto), today.
    It goes to the till as a plan of one stop.
  - **Out for delivery**, from accepted (an order to be paid by e-Transfer must be
    paid first: the till says so).
  - **Delivered**, from accepted or out. It says whom to hand it to, and that it
    records the photo-ID check (19 or older, the name matches: the till's meaning
    of Delivered). For an order paid at the door it shows the amount and asks only
    cash or card; the till records the order's total. Nothing is collected for one
    already paid.
  - **Change the order** (contract 1.4.0), only while an order to be paid at the
    door is out: the customer does not want part of it. Quantities go down only;
    nothing is added or swapped. **Show the new bill** asks the till for the bill as
    it would be and changes nothing; **Make the change** makes it. Delivered then
    records the new total. No email goes out for the change: the till's Delivered
    email is the receipt. An order paid by e-Transfer cannot be changed.
  - **Could not deliver**: one of the till's four reasons (nobody home, no ID,
    the name did not match, other), with a note kept in Operations; *Other* needs
    the note. An unpaid door order then becomes a pickup and leaves the list.

**AI route planning** (Setup → Assistants → *Make a key* → *Delivery planning
only*): an assistant with that key sees exactly two tools,
`deliveries_to_plan` and `delivery_plan_propose`, and nothing else.

## Rules it must not break

- **The till is the order's record.** Every mark and every arrival time goes
  through the till's own steps; Operations keeps one time, the till's, read again
  after each plan. A delivery is named by its **order code**.
- **Who:** the *Deliveries* tick, read with the session (`can()`), never a role. A
  person must be matched to a till login (Setup, Staff, Till logins) to mark or
  approve; otherwise they are told so and nothing is sent.
- **Delivered means ID checked**, with no extra tick (the owner, Dec 15 and Dec
  29). A driver who could not check uses *Could not deliver*.
- **A door order is collected at its total:** cash or card only, no amount sent;
  what is recorded is the total in the till's answer, not the one last read.
- **A change at the door is the till's price, shown first.** Nothing here works a
  price out. An unanswered change may have been made: the person is told so, and
  the same tap again never changes it twice. The audit row (`delivery.changed`)
  holds line numbers, quantities and totals, never what was bought.
- **The customer's details go nowhere** but this screen (the contract's ground
  rule): not to a third party, a log or an audit row (audit rows name the order
  code only), and the customer is never messaged from Operations.
- **An assistant is given only** today's accepted and out stops: street, unit,
  city, postal code and note with any email and phone number blanked (the
  contract's two patterns, email first), times, paid, what to collect, item names,
  flavours and quantities. **Never** a name, phone, price, bill or line code.
- **The gate:** both planning tools refuse with the till's reason while
  `planning.ai_planning` is false, read with the deliveries on every call and never
  remembered. A till that does not say (1.2.0) lets no assistant plan.
- **A plan changes nothing until the driver uses it.** It is stored as order
  codes, times and postal prefixes only; its one line why is blanked of phones,
  emails and the day's streets (whole, without the number, abbreviated, any case). A newer plan from the same key replaces a waiting
  one; a plan expires at the end of its day. *Use this plan* sends one request with
  the plan's own idempotency key, so a repeated tap sets nothing twice.
- **Waiting, cancelled, done in the Office, or gone:** no mark at all, refused in
  words. *Gone* is an order the till no longer lists for its day (changed to a
  pickup): not an error, and it comes back if listed again.
- **Blank is not zero:** a count of items the till did not give shows as *items
  not given*, never 0.
- **The customer's details, contents and bill are kept 7 days after the delivery
  ended**, then blanked by the nightly job (after the 3:00 copy); a plan's line why
  goes after the same 7 days. The order code, postal code and outcome stay. A later
  read never writes them back.

## How it works

```mermaid
sequenceDiagram
    participant T as Till (contract 1.3.0)
    participant O as Operations app
    participant A as Assistant (planning-only key)
    participant P as Person with the Deliveries tick
    P->>O: Read the till's deliveries now
    O->>T: GET /deliveries (yesterday to a week ahead)
    T-->>O: deliveries with contents and bill; planning
    A->>O: deliveries_to_plan
    O->>T: GET /deliveries (the gate: ai_planning, every time)
    O-->>A: today's stops, blanked: no name, phone or price
    A->>O: delivery_plan_propose (order codes and times)
    Note over O: stored as codes, times, postal prefixes; nothing sent
    P->>O: Use this plan
    O->>T: POST /delivery-plans (one request, the plan's idempotency key)
    T-->>O: set, unchanged, skipped; the till emails each changed customer
    P->>O: Change the order (out, paid at the door): the quantities to keep
    O->>T: POST /deliveries/{order}/change, preview: the new bill, nothing changed
    P->>O: Make the change (the customer has seen the bill)
    O->>T: the same request without preview
    P->>O: Out / Delivered (cash or card) / Could not deliver (one of 4 reasons)
    O->>T: POST /deliveries/{order}/mark, as the person
    T-->>O: the delivery as it now stands
    Note over O: 7 days after it ended: name, phone, address, note, contents, bill blanked
```

## Data

Migrations 0029, 0034 and 0035, Operations only:

- `deliveries`: the order as last read (matched on `order_number`) and the marks
  made here (`eta_*`, `out_*`, `outcome_*`, `collected_*`, `id_checked_*`).
- `delivery_customers`: the name, phone, address, note, contents and bill, wiped,
  never deleted.
- `delivery_plans` and `delivery_plan_stops`: plans waiting for the driver, used,
  dismissed, replaced or refused; stops hold order codes, times and postal
  prefixes only.
- The run tables of 0029 (`delivery_runs`, `delivery_run_stops`) stay, no longer
  written.
- `assistant_keys.key_right` takes `plan` (delivery planning only, never personal
  details).

The app may update only the columns `ops/src/db/app-updates.json` lists and may
delete nothing.

The till's contract is `ops/contracts/till-api.v1.yaml` (1.4.0), with the till
side's recorded answers in `ops/contracts/samples/`; the fake till's answers are
checked against both. Until the till answers 1.3.0, a mark says *The till does not
take this step from Operations yet: mark it in the Office*, and no assistant may
plan.

## Code map

| Part | Where |
|---|---|
| Reading and the marks | `ops/src/deliveries/deliveries.ts` (`refresh`, `writeDelivery`, `markOut`, `markDelivered`, `markFailed`, `changeAtTheDoor`, `wipeOld`) |
| Plans sent to the till | `ops/src/deliveries/plans.ts` (`setArrivalTime`, `sendPlan`, `plansOn`) |
| AI planning | `ops/src/deliveries/assistant.ts` (`deliveriesToPlan`, `proposePlan`, `decidePlan`, `blank`) |
| The two tools | `ops/src/mcp/tools.ts`: `deliveries_to_plan`, `delivery_plan_propose` (right `plan`) |
| Calls | `ops/src/rpc/handlers/deliveries.ts`: `rpcGetDeliveries`, `rpcRefreshDeliveries`, `rpcSetDeliveryEta`, `rpcMarkDeliveryOut`, `rpcMarkDelivered`, `rpcMarkDeliveryFailed`, `rpcChangeDelivery`, `rpcDecideDeliveryPlan` |
| The till client | `ops/src/till/client.ts`: `listDeliveries`, `sendDeliveryPlan`, `markDelivery`, `changeDelivery` |
| The wipe | `wipeOld`, run by `wipeDeliveryDetails` in `ops/src/index.ts` after the nightly copy |
| Screen | `src/Index.html`: `loadDeliveriesTab`, `deliveryCardHTML_`, `deliveryBagHTML_`, `deliveryPlanHTML_`, `openDeliveryEta_`, `openDeliveryCollected_`, `openDeliveryFailed_`, `openDeliveryChange_` |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/deliveries.test.ts` | the read, matched on the order code (contents and bill as given, no sku; the customer's name and phone; gone and back; unreadable rows left out); the marks sent to the till as the person, one POST each, the till's refusals in its words, Delivered cash or card with no amount, the four reasons, an unpaid door order becoming a pickup; the arrival time as a one-stop plan with its tap key; waiting, cancelled, Office-done and gone refused with nothing sent; not matched to a till login; a 1.2.0 till; a change at the door (the preview changes nothing, the till's price and refusals, a lost answer, the audit row without what was bought, Delivered at the till's total); no audit row holds the customer's details; the 7-day wipe of name, phone, address, note, contents and bill |
| `ops/test/delivery-planning.test.ts` | the till side's checks 1 to 9: the gate refuses without an address; the answer holds no name, phone, email or price, the note blanked; waiting counted, never a stop; refusals in the contract's words; a newer plan replaces the waiting one; proposing sends nothing, using sends one POST with the plan's key, a second tap nothing; the till's times read again; nothing of an address stored, logged or audited. A planning key sees exactly the two tools; other keys never do |
| `ops/test/till-client.test.ts`, `ops/test/till-fake.test.ts` | the client's three writes (GET plus exactly three POST paths); the recorded samples and the fake's answers validate against the contract; a 1.2.0 till |
| `tests/suites/ui-deliveries.js` | the card's name, phone (Call, digits only), address, note, bag and bill, escaped; the buttons each state offers; Delivered names whom to hand it to, says it records the ID check, asks only cash or card; the four reasons; the plan card, Use this plan and Dismiss; the arrival time's tap key; Change the order (when it is offered, quantities between 0 and ordered, the bill before the change, an unanswered change); the calls each tap sends |
| `tests/suites/ui-assistants.js` | the key form offers *Delivery planning only* |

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
- **Dec 30, 2026: contract 1.3.0** (live the same day). Deliveries are worked in
  Operations: the marks and arrival times are sent to the till as the person, the
  till emails the customer; each delivery shows what is in the bag and its bill;
  an assistant with a planning-only key proposes the run and the driver uses or
  dismisses it. Delivered still means ID checked, with no extra tick. Migration
  0035. [ADR-0057](../adr/0057-delivery-plans-and-marks-go-to-the-till.md).
- **Jan 1, 2027: a change at the door** (contract 1.4.0, not live): *Change the
  order* while a door order is out, with the till's new bill shown first. Delivered
  now records the total in the till's answer.
  [ADR-0057, amended](../adr/0057-delivery-plans-and-marks-go-to-the-till.md).
