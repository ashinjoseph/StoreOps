# 0057. Deliveries are worked in Operations: the till is their source, marks and plans go to it

- **Status:** Accepted (supersedes "not planned" in ADR-0056; the rest of 0056 stands)
- **Date:** 2026-12
- **Components:** [deliveries](../components/deliveries.md)

## Context

ADR-0056 (Dec 15) had Operations read a store's deliveries and keep the driver's
marks to itself; route planning stayed in the Office. The same day the owner told
the till side: "delivery plan from ai agent should ideally go to storeops since
thats the delivery engine. office will only serve as source but delivery activity
itself is storeops." On Dec 29 the owner said go, and the till side built
contract 1.3.0 (`ops/contracts/till-api.v1.yaml`, with recorded answers in
`ops/contracts/samples/`):

- each delivery carries what is in the bag and its bill (`contents`, `bill`), for
  the driver only ("show prices and details too");
- `planning` beside the deliveries says whether an AI assistant may plan the
  store's run now (the owner's switch in the Office, behind the shop's privacy
  notice);
- `POST /delivery-plans` sets the arrival times of a plan a person approved, and
  emails each customer whose time changed;
- `POST /deliveries/{order}/mark` is the driver's three marks (out, delivered,
  could not deliver), with the till's own rules.

## Decision

1. **The till is the record; Operations presses its buttons.** Out, delivered and
   could not deliver are sent to the till as the person who pressed them (their
   own till login, `by.staff_id`); the till emails the customer, and Operations
   writes in the delivery the till answers. A mark is also kept in Operations with
   who and when, and an audit row that names the order code only.
2. **One arrival time.** Setting a time by hand is a plan of one stop, made and
   approved by the person in the same tap (today only, later than now). After any
   plan the deliveries are read again: the till's time is the truth.
3. **Delivered means "delivered, ID checked"**, as in the till, with no extra
   tick: the sheet says so, and a driver who could not check uses *Could not
   deliver* (no ID, name did not match). The owner kept this implied on Dec 15
   and again on Dec 29, so Operations does not meet the till side's check 11
   (a required tick before Delivered) on purpose. For a door order the driver
   says cash or card only: the till records the order's total.
4. **AI route planning, with its own key.** A third kind of assistant key,
   *delivery planning only*, sees exactly `deliveries_to_plan` and
   `delivery_plan_propose`; no other key sees them. Both refuse with the till's
   reason while `planning.ai_planning` is false, read with the deliveries on every
   call. An assistant gets today's accepted and out stops: street, unit, city,
   postal code and note with any email and phone number blanked, times, paid,
   what to collect, item names and quantities. Never a name, phone, price, bill or
   line code.
5. **A plan waits for the driver.** It is stored as order codes, times and postal
   prefixes only (its one line why is blanked of phones, emails and the day's
   streets, and blanked itself after 7 days). *Use this plan* sends one
   `POST /delivery-plans` with the plan's own idempotency key; *Dismiss* sends
   nothing; a refusal (a time has passed) is kept with the till's words, and the
   assistant makes a new plan. Never automatic, never by the assistant.
6. **Contents and bill** are kept with the customer's details and wiped with them
   7 days after the delivery ended. Operations shows the till's numbers and never
   works them out again.

## Alternatives rejected

- **Keep planning in the Office** (ADR-0056): the owner moved the delivery work to
  Operations; two planners would mean two plans and customers emailed twice.
- **A planning tool on the existing read or propose keys:** those keys can reach
  tools that return people's details; a planning key must reach nothing else.
- **A required ID tick before Delivered** (the till side's check 11): the owner's
  decision is that Delivered implies the check.
- **Keeping a second, private arrival time in Operations:** the customer is told
  the till's time, so only the till's time is shown.

## Consequences

- The till client gains its first two writes (ADR-0024's "GET only" ends here,
  for these two paths only; a test pins them).
- A person who marks must be matched to a till login (Setup, Staff, Till logins);
  otherwise they are told so and nothing is sent.
- Until the till answers 1.3.0, a mark says *The till does not take this step from
  Operations yet: mark it in the Office*, and no assistant may plan.
- Switching over: the owner revokes the Office's AI delivery key on the day the
  first run is planned and driven through Operations ("never both on the same
  day"); a later till release removes the Office's two tools.
- A change at the door (the till side's section 4.4) came with contract 1.4.0:
  see the amendment below.

## Amended Jan 1, 2027: a change at the door (contract 1.4.0)

The owner decided on Dec 30: remove a line or lower a quantity only, no swap; the
delivery fee stays; an order already paid by e-Transfer cannot be changed; any
staff member working the delivery may do it (in Operations, whoever holds the
*Deliveries* tick). The till side froze it as `POST /deliveries/{order}/change`.

- **The till prices it, and the driver sees the new bill first.** A discount that
  needed two of something can fall away, so the change is asked for twice: once as
  a preview, which changes nothing, and once for real. Operations works nothing
  out.
- **An unanswered change is not a "no".** The till may have made it. The driver is
  told so and the sheet stays open; the same tap again is safe, because an order
  already as asked is only answered. What moved is read from what Operations held,
  so a change whose answer was lost is still kept and audited.
- **The audit row** (`delivery.changed`) holds the order code, line numbers,
  quantities and the two totals: never what was bought or who bought it.
- **Delivered records the till's total**, not the amount last read: the Office will
  get the same change button, so an order can change between two reads.
- Rejected: working the new total out on the phone (it would miss a promotion);
  changing in one tap without the bill (the customer agrees to a price, not to a
  quantity).
