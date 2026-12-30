# 0056. Deliveries are read and marked, not planned; the customer's name and phone for the driver only

- **Status:** Superseded in part by [ADR-0057](0057-delivery-plans-and-marks-go-to-the-till.md) (planning moved to Operations, marks sent to the till); it superseded the planning, the ETA message and the ID check of ADR-0052
- **Date:** 2026-12
- **Components:** [deliveries](../components/deliveries.md)

## Context

ADR-0052 (Dec 12) had Operations copy the website's delivery orders in with the
customer's name, phone, address and location, let an AI assistant read them and
propose the driver's run, have a person approve it, message the customer an ETA
on WhatsApp, and refuse *Delivered* until the driver ticked the ID check.

The till side answered on Dec 15 with the owner's decision: Operations reads a
store's deliveries and marks a delivery's progress, nothing else. It is not a
route to an AI assistant; route planning already exists in the Office, with the
driver's own AI key and the driver's approval. The answer leaves out the
customer's name, phone and email, and the location (the shop prices delivery by
postal-code area and stores no map position). The owner chose (Dec 15) that the
ID check is not done in Operations.

## Decision

1. **Read:** the 1.2.0 call `GET /ops/v1/deliveries` (order code, state, day,
   arrival time, placed at, street, unit, city, postal code, note, paid, what to
   collect, number of items). Operations keeps the address and note until 7 days
   after the delivery is done, as before; it no longer has a name or a phone.
2. **Mark:** arrival time, out for delivery, delivered (with what was collected),
   could not deliver, by whoever holds the *Deliveries* tick. Kept in Operations
   with its audit row; sent to the till once its next minor version offers the
   marks (named by the matched till login, with an idempotency key).
3. **Removed from Operations:** the assistant's delivery tools
   (`deliveries_to_plan`, `delivery_plan_propose`), runs and their approval, the
   *My deliveries* screen, the WhatsApp ETA message to the customer and its
   template setting, the ID check, and the driver's start address.

## Alternatives rejected

- **Keep the assistant planning in Operations with its own copy of the
  addresses.** The till side and the owner ruled it out: delivery details never
  go to an AI service from Operations.
- **Keep the ID tick with every delivery needing it.** The owner chose to leave
  the check to the store's practice at the door.

## Consequences

- One Deliveries screen instead of two; fewer tables in use (the run tables of
  migration 0029 stay, unused, never deleted).
- The customer gets no ETA message from Operations; the Office or the till
  handles the customer.
- Until the till offers the marks, the back office is marked in the Office too.

## Amended the same day: the customer's name and phone

The owner then asked for the customer's name and phone after all, so the driver
can check at the door that the order goes to the person who ordered it, and call
when needed. The till side agreed and froze them in 1.2.0
(`ops/contracts/till-api.v1.yaml`), with Operations' five rules as a ground rule
of the contract: shown only on the Deliveries screen to people with the
*Deliveries* tick; never sent to an AI service or a third party; not in logs or
audit rows; the customer never messaged from them; wiped 7 days after the
delivery ended (the till also stops giving them then). Everything else above
stands: no planning here, no ETA message, no location.

The frozen answer also settled three things: the arrival time is one time (the
one the customer was told); the count is units; a delivery's id is its order
code. The marks follow the till's rules (accepted or out only; delivered at the
order's total; four reasons for could not deliver).

**The ID check (the owner, Dec 15):** in the till, *Delivered* means "delivered,
ID checked" (government photo ID). A Delivered mark from Operations means the
same, with no extra tick: the Delivered sheet says *This records that you checked
their government photo ID and the name matches*, and the mark records who and
when (`id_checked_by`, `id_checked_at`). A driver who could not check uses
*Could not deliver* with *No ID* or *Name did not match*. This replaces "no ID
tick" above only in that the check is now recorded, as part of Delivered.
