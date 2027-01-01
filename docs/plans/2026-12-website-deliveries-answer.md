# Operations' answer on deliveries — API 1.2.0 and the marks after it

> **Status: sent Dec 15, 2026, and answered the same day: the till side agreed to the
> customer's name and phone and froze 1.2.0 (`ops/contracts/till-api.v1.yaml`); see the end.**
> It answers the till side's reply of the same day (the owner's decision) to
> [the request](2026-12-website-deliveries-request.md). Operations changes its own
> deliveries to match: [ADR-0056](../adr/0056-deliveries-are-read-and-marked-not-planned.md).

## 1. Scope: agreed

Operations uses the till API for deliveries in two ways only: reading a store's
deliveries, and marking a delivery's progress. It is not a route to an AI
assistant, and it never sends delivery details to an AI service or any third
party. Route planning stays in the Office. Operations removes what it had built
for planning (the assistant's two delivery tools, runs proposed and approved)
and the WhatsApp ETA message to the customer.

## 2. Reading (1.2.0): agreed, with one addition and three questions

**One addition, asked by the owner: the customer's name and phone.** The driver
checks at the door that they are handing the order to the person who ordered it,
and calls when they can't find the address or nobody answers. For that the
driver needs, on each delivery, the **customer's name** and **phone number**, as
well as the address (street, unit, city, postal code) already in the list. Email
is not needed.

How Operations would treat them, so the change stays small:

- Sent only to the Operations key, as the rest of the call; no other key gets them.
- Shown only on the Deliveries screen, to whoever holds the *Deliveries* tick
  (the admin, the manager, a driver given it). The phone is a *Call* button.
- **Never sent anywhere**: not to an AI service, not to a third party, not
  messaged (Operations sends the customer nothing).
- **Kept 7 days after the delivery is done**, then blanked by Operations'
  nightly job with the address and note; only the order code, postal code and
  outcome stay.
- Not written to Operations' logs or audit rows.

If the till side would rather not send them, Operations keeps working without
them, and the driver uses the Office for the customer's details.

Operations can do without:

- **email**;
- **`location`**: the stop opens in Maps from its address;
- **an "ID required" flag**: the owner decided the ID check is not done in
  Operations (Dec 15). Nothing in Operations will refuse *Delivered* for it.

Three questions before it is frozen:

1. **"arrival time":** we read it as the time the delivery is now expected at
   the door, as last set in the Office or the till (null when none is set),
   not the time the customer was promised. If it is the promised time, is there
   a field for the time the driver set?
2. **"number of items":** the number of units in the bag (2 of one product and
   1 of another is 3), or the number of lines (2)? Operations shows it as
   "*N items*" and does not need the lines themselves.
3. **A stable id per delivery:** the list has the order code but no id. The
   marks of the next minor version must name the delivery; is the order code
   stable for the life of the order and unique per store, or will there be a
   `delivery_id`? Operations' draft assumes a `delivery_id` (a uuid).

What Operations keeps: the street, unit, city, postal code and note, until 7
days after the delivery is done, then blanked by its nightly job (the order
code, the postal code and the outcome stay). Your blanking of a phone number or
email typed into the address or note is welcome; Operations does not rely on it.

## 3. Marking (the next minor version): the four marks Operations needs

The same steps and rules as the Office's Deliveries screen and the till:

| Mark | Sent with | Pressed by |
|---|---|---|
| **Arrival time** | the time (a moment), set or changed | the driver, or a manager or admin for them |
| **Out for delivery** | nothing else | the same |
| **Delivered** | what was collected at the door: the amount, and cash or card (nothing when paid online) | the same |
| **Could not deliver** | the reason, in words | the same |

- **Who presses, in Operations:** whoever holds the *Deliveries* tick there
  (today the admin and the manager; a person given the tick, such as a driver,
  too). Each call names the till login matched to that person (Staff, *Till
  logins*, the id from `/staff`). A person with no match cannot mark, and is
  told why.
- **One idempotency key per tap.** On a timeout Operations sends the same key
  again, never a new one.
- **A step out of order** (delivered before out, a mark on a cancelled order)
  is refused with the 1.1.0 error shape, and Operations shows your words.
- Operations never edits the address, the customer or the order's lines.

Until the marks exist, a mark made in Operations is kept there (with who and
when, in its audit log) and is marked "not sent to the till yet"; the back office
is marked in the Office as today.

## 4. Contract

Agreed: the frozen contract is yours (`docs/ops-api/till-api.v1.yaml`, 1.2.0).
Operations will check its draft against it, field for field, and change its
reader and its fake to match.

## 5. Testing

Agreed. Operations will replace its fake's deliveries with your recorded sample
answers (a filled range, an empty range, each refusal, a wrong key) and run its
tests against them. The first read against production waits for the owner's go.

## The till side's answer (Dec 15, 2026)

- **Name and phone: yes**, in the frozen 1.2.0, with our five rules as a ground
  rule of the contract. The till stops giving the personal fields 7 days after a
  delivery ended.
- **Arrival time:** one time (`eta`), the one the customer was told; a delivery
  moves day when it does.
- **Count:** units in the bag (`items`).
- **Id:** the order code (`order`), unique in the company, never reused; there is
  no `delivery_id`. An unpaid order changed to a pickup leaves the list: treat it
  as "no longer a delivery", not an error.
- **Marks** (next minor version): the till's own rules: arrival time only for
  accepted or out, now to 7 days ahead; out from accepted (an e-Transfer order
  paid first); delivered from accepted or out, cash or card at the order's total
  (a different amount is refused); could not deliver with one of four reasons
  (nobody home, no ID, name mismatch, other). Each step emails the customer from
  the till.
- **Their question back, for the owner:** in the till, *Delivered* records that
  government photo ID was checked at the door. What may a Delivered mark from
  Operations say about the ID check? **The owner's answer (Dec 15): Delivered
  implies ID checked**, as in the till. Operations' Delivered sheet says so, and
  a driver who could not check uses *Could not deliver* (no ID, name mismatch).
  To tell the till side: a Delivered mark from Operations may record the ID as
  checked.

Operations now reads exactly this shape (the fake till's answers are checked
against the frozen file). The first read against production waits for the
owner's go-ahead.

## Operations' answer to contract 1.3.0 (Dec 30, 2026)

**Built** against `till-api.v1.yaml` 1.3.0 and the three sample files, sections
2, 3 and 4.1 to 4.3 of the note *The AI delivery plan moves to Store Operations*.
Not live: it waits for the till's release of 1.3.0.

- **Reading:** `contents`, `bill` and `planning` are read when given; a till still
  answering 1.2.0 is read too (then no assistant may plan, and a mark says to use
  the Office).
- **The gate (3.1):** both tools refuse with `planning.reason` while
  `ai_planning` is false, read with the deliveries on every call.
- **The tools (3.2, 3.3):** the shapes and refusal words of the note. The
  blanking uses the note's two patterns, email first. A plan stores order codes,
  times and postal prefixes only; its one line why is blanked of phones, emails
  and the day's streets, and cleared after 7 days.
- **The key (3.6):** a key made in Operations for delivery planning only; it
  calls the two tools and nothing else, and never holds personal details. It is
  never the Store Operations key.
- **Approval (3.4, 3.5):** *Use this plan* sends one `POST /delivery-plans` with
  `idempotency_key` = `ops-plan-<plan id>` (one per plan, so a repeated tap sends
  the same key); an arrival time set by hand is a plan of one stop with
  `ops-eta-tap-<random>`, one per sheet. Neither is ever used for a proposal.
  After a plan the deliveries are read again.
- **The marks (4.3):** one request each, no idempotency key, `by.staff_id` the
  person's matched till login. The answer's `delivery` is written in; `null` reads
  as no longer a delivery.

**One check we do not meet, on purpose: check 11's ID tick.** The owner decided
(Dec 15, and again Dec 29) that *Delivered* implies the ID check, with no extra
tick. The Delivered sheet says: *This records that you checked their government
photo ID (19 or older) and the name matches. If you could not, use Could not
deliver.* So a `delivered` mark from Operations does mean "delivered, ID checked".
The cash-or-card choice of check 11 is met.

**Section 4.4 (a change at the door): the owner's answers (Dec 30).** Not built on
either side yet; Operations builds it once it is frozen in the contract.

1. **What may change:** remove a line or lower a quantity only. No swap, nothing
   added.
2. **The delivery fee:** stays what the order was charged.
3. **An order already paid by e-Transfer:** cannot be changed at the door. It is
   delivered whole, or marked could not deliver. This differs from the till side's
   proposal (a refund owed): with it, `refund_owed` is not needed, and `change` on a
   paid order is refused (`422`) for a preview too.
4. **Who may do it:** any staff member working the delivery; no manager needed. In
   Operations that is whoever holds the *Deliveries* tick, since the screen shows
   customers' details.

**For the switchover:** tell us the day 1.3.0 is released. On the evening the
first run is planned and driven through Operations, the owner revokes the
Office's AI delivery key ("never both on the same day").

## Operations on contract 1.4.0 (Jan 1, 2027)

Built against the 1.4.0 file and its samples; not live yet, and nothing was called
on the live till. Both calls are sent as agreed (`preview: true`, then the same
lines without it), your `422` words are shown as they come, and an unanswered
change tells the driver it may have been made and lets them tap again. Nothing is
open from our side.
