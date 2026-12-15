# Delivery runs: first draft of the spec

Status: built on the working branch (Dec 12), against the fake website; not live.
The owner's flow of Dec 12 (below) changes two things this draft said: the
customer's details ARE stored (wiped 7 days after the delivery), and an
assistant proposes the run, which a person approves. See
[deliveries](../components/deliveries.md) and
[ADR-0052](../adr/0052-deliveries-are-copied-planned-by-an-assistant-and-approved.md).
Card P5-07 in the [task cards](2026-11-operations-app-tasks.md). The owner's
request (Nov 27): **see the deliveries, mark them delivered, and see the
delivery plan.**

This page says what that needs, what the till must be asked for, and what
is still to be decided. Each assumption is marked so it can be struck out.

## Where a delivery lives

A delivery order is placed on the website and lives in the **till's** system.
The till already knows when one is delivered: its daily figures count a
delivery "by the day delivered", and cash paid at the door goes into the
till shift that was open when the delivery was recorded
([what was agreed](2026-11-till-api-agreed.md)).

So the till is the record of a delivery, and the Operations app must not
keep a second version of the truth. Operations adds what the till does not
have: **the plan** (which deliveries go together, in what order, who
drives) and **the driver's screen**.

| | Kept by the till | Kept by Operations |
|---|---|---|
| The order, its items, the customer, the address | Yes | No. Shown when asked for, not copied |
| Whether it is waiting, out, delivered or failed | Yes | No. Read from the till |
| Door cash and the driver's handover | Yes | Read, and shown beside the cashier's variance (P5-03) |
| Which run it is in, its place in the run, the driver | No | Yes |

## What the till offers today, and what is missing

| Need | Today |
|---|---|
| How many deliveries a day, their sales and fees | Yes: the `delivery` line of the daily sales |
| Door cash per till shift | Yes: `door_cash` on a shift |
| A list of deliveries with their state | **No** |
| The address, the time window, what to collect at the door | **No** |
| Marking a delivery delivered, or failed, from outside the till | **No** |
| The driver's cash handover | Asked on Nov 23, not yet in the contract |

The till's own assistant tools do not cover it either: their order board
is pickup orders only.

## The request to the till side

Three additions, none of which rename anything in the contract.

**1. A list of deliveries.** `GET /deliveries` for a store, by state and
day. For each: its id and order number; when it was placed; the promised
window; the state (waiting, out for delivery, delivered, failed, cancelled);
how many items and whether anything is bulky; what is to be collected at the
door and how (already paid online, cash, card at the door); whether proof of
age is needed; the driver, when one is recorded; when it was delivered, or
why it failed.

**2. The customer's details, separately.** Name, address, phone and any
note for the driver, on a call of their own (`GET /deliveries/{id}/address`)
that needs a key allowed to see them. The list above carries only the
postal code. That keeps personal details out of every place that only needs
to count or plan.

**3. Recording the outcome.** `POST /deliveries/{id}/delivered` (when; which
driver; cash collected; proof of age checked) and
`POST /deliveries/{id}/failed` (why). Each with a key that makes a repeat
harmless, as proposals have. This is a real change of approach: until now
Operations only *proposes* to the till and a person approves in the Office.
A driver at a door cannot wait for an approval, so this would be the first
thing Operations writes to the till directly. The other way is that the
driver keeps marking deliveries where they do today and Operations only
shows the result. Which one depends on question 2 below.

## What Operations would build

**Deliveries (manager and admin).** Today's deliveries by state, with the
window and what is to be collected. Yesterday's and earlier by day.

**The plan (manager and admin).** Deliveries waiting to go out are put into
**runs**: a run has a day, a driver and its stops in order. A manager makes
the plan by hand, or asks for a suggested one and changes it (the
suggestion can come from an AI assistant; see
[Assistants through MCP](2026-11-assistants-through-mcp.md)). A delivery is
in at most one run. A run is planned, then out, then back.

**The driver's run (the driver, on a phone).** Their stops in order. For
each: the address with a link to open it in a map, the window, what to
collect, whether to check proof of age, and two buttons: **Delivered** and
**Could not deliver** (with a reason). The customer's details are fetched
when the stop is opened and are not stored on the phone.

**Back at the shop.** The run shows the cash the deliveries say was
collected. The handover is counted at the till, as agreed on Nov 23; the
run then shows collected, handed over, and the driver's gap. A gap is shown
to a manager and never taken from pay.

### Rules

- A run cannot start while one of its deliveries is no longer waiting (the
  till says it was cancelled or already delivered).
- "Delivered" is refused when proof of age is needed and not ticked.
- A failed stop stays in the day's list and can go into a later run.
- If the till cannot be reached, the driver's screen says so and keeps the
  tap to send again; it never shows "delivered" before the till has said
  yes.
- Every plan change and every outcome is in the audit log with who did it.
- Operations stores the delivery's id, its postal code, its place in a run
  and its outcome. It does not store names, addresses or phone numbers.

### What can be built before the till answers

The fake till (card P5-02a) can be given deliveries in the shape requested
above, and the plan and the driver's screen built and tested against it.
They go live only when the real calls exist.

## Route planning (added Dec 12)

The owner's request of Dec 12: plan the deliveries **and the route** for the
driver. With the owner's numbers (1 to 5 deliveries a day, one trip, vape
website orders only) the route is a small problem, and it can be solved
exactly and for nothing.

**What the route needs from the till: a place for each stop.** The till
quotes a delivery fee by distance, so it already knows where each address
is. Request 1 gains two fields on each delivery: its latitude and longitude
(rounded to about 10 m), next to the postal code. They stay out of anything
that only counts. Without them Operations would have to send customers'
addresses to an outside service to find them on a map. It won't do that:
the fallback is the postal code's centre, good enough to order five stops in
one part of the city.

**Ordering the stops: every order tried.** From the shop, through every stop,
and back. Five stops have 120 orders; the app tries them all and keeps the
shortest by straight-line distance, in the page, in a few milliseconds. No
outside service is asked, so it costs nothing and sends no address anywhere.
A manager can drag a stop to another place in the order, and a stop with a
promised window is never put after its window closes. Straight-line distance
is not road distance; across a few kilometres of city streets it puts the
stops in the same order almost every time, and the manager sees the map
before the driver leaves.

**Driving it: the phone's own maps.** The driver's screen has **Open the
route** (Google Maps with every stop in order, from a plain link: no key, no
charge) and, on each stop, **Open in Maps** for that one address (Apple Maps
or Google Maps, the phone's choice). The link is made when the driver taps
it, from the address fetched for that tap, and is not stored.

**Not in this version:** live tracking of the driver, arrival times sent to
customers, more than one driver at once, and road distances from a routing
service. Each would need an outside service, and with one trip a day none
earns its cost. They are listed so the design does not shut them out: a run
already has one driver and an order of stops.

### The build, in cards

| Card | What | Needs |
|---|---|---|
| P5-07a | The fake till gains deliveries in the requested shape (with latitude, longitude and window) and the customer's details call | nothing from the till side |
| P5-07b | **Deliveries** screen (manager, admin): today's deliveries by state, the window, what to collect, the postal code; earlier days by date | P5-07a |
| P5-07c | **Plan**: a run for the day, its driver, its stops; **Suggest the order** (every order tried, windows kept), drag to change; the audit log | P5-07b |
| P5-07d | **The driver's run** on a phone: stops in order, the address fetched on tap and not kept, Open the route, Open in Maps, the ID check, the door amount | P5-07c |
| P5-07e | **Delivered / Could not deliver** from the driver's screen, written to the till; refused without the ID check | the till's request 3 |
| P5-07f | Back at the shop: cash collected, handed over and the driver's gap, beside the cashier's variance | the till's handover fields; P5-03 |

P5-07a to P5-07d can be built and tested against the fake till now, and go
live when the till's `GET /deliveries` exists. Until P5-07e, deliveries are
marked delivered in the till's back office as today, and the driver's screen
shows what the till says.

## Questions for the owner

1. **Who drives?** Staff who already sign in to the app, or outside
   drivers? An outside driver would need a sign-in limited to their own run.
2. **How is a delivery marked delivered today**, and where: by the driver on
   a phone, or by someone at the till afterwards? This decides whether
   Operations must write to the till (request 3) or only read.
3. **Proof of age at the door:** is it checked on every delivery, and should
   the app refuse "Delivered" without it?
4. **Windows and runs:** do customers pick a time window? How many runs go
   out on a normal day, and does one driver ever carry both stores' orders?
5. **Paying at the door:** cash only, or a card machine too?
6. **A failed delivery:** what happens to the order: tried again the same
   day, the next day, cancelled with the fee kept?
7. **Which store:** the vape website only, or does the cstore deliver too?
8. **A suggested plan from an AI assistant:** may it see customers' names
   and addresses, or only the postal code and the window? (The same
   question as in the assistants plan.)

## The owner's answers so far (Nov 27)

- **Who drives (1):** staff who sign in with a PIN, for now. Outside drivers
  are a later step, so no separate sign-in is built yet.
- **How a delivery is marked delivered today (2):** in the till's back
  office app. So the first version of Operations **reads** deliveries and
  holds the plan, and deliveries go on being marked delivered in the back
  office. Marking one delivered from Operations is still wanted; it starts
  when the till side offers the call (request 3 above).
- **An assistant and customers' details (8):** it may see all of them.
  Request 2 to the till side stays as written (details on a call of their
  own), and the assistant's key is given that right.

## The owner's answers of Dec 12

- **Proof of age (3):** checked on every delivery. **Delivered** is refused
  until the driver ticks that ID was checked.
- **Runs (4):** 1 to 5 deliveries on a normal day, in one trip. One driver;
  no store mix.
- **Which store (7):** the vape website only. The cstore does not deliver.

Questions 5 (paying at the door: cash only, or a card machine too) and 6 (a
failed delivery: tried again, or cancelled with the fee kept) are still
open, and so is whether customers pick a time window (part of 4). None of
them blocks P5-07a to P5-07d.

## The owner's flow of Dec 12, as built

1. Get the delivery and address details from the website and store them with
   the delivery (the draft `GET /deliveries`; details wiped 7 days after the
   delivery is done).
2. An AI assistant pulls them through MCP when triggered from its app
   (`deliveries_to_plan`).
3. It submits a delivery plan back (`delivery_plan_propose`).
4. The driver, a manager or an admin approves it.

The driver's screen has the products, the delivery details, **Set ETA** (the
customer is messaged when the template is set), **ID checked** (required
before **Delivered**), **Delivered** and **Could not deliver**.

The request to the website side is [its own page](2026-12-website-deliveries-request.md).

Built: P5-07a to P5-07d in this shape. Waiting on the website side: its
`GET /deliveries` (the draft), then a call to mark a delivery delivered from
here (P5-07e), and the driver's cash handover (P5-07f).


## The till side's answer and the owner's decision (Dec 15)

The till side answered (the owner's decision): Operations reads a store's
deliveries and marks a delivery's progress, nothing else; it is not a route to an
AI assistant (route planning stays in the Office), and the answer has no
customer name, phone, email or location. The owner chose Operations to **read and
mark** (not read only, not removed) and **no ID tick** in Operations. What was
built for planning, runs, the ETA message and the ID check above is removed:
[ADR-0056](../adr/0056-deliveries-are-read-and-marked-not-planned.md).
Operations' answer, with the four marks it needs and who presses them:
[2026-12-website-deliveries-answer.md](2026-12-website-deliveries-answer.md).
