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
