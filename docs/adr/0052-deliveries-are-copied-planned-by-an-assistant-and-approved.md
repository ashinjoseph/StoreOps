# 0052. Deliveries are copied in, planned by an assistant, approved by a person

- **Status:** Superseded in part by [ADR-0056](0056-deliveries-are-read-and-marked-not-planned.md) (Dec 15): no planning by an assistant, no ETA message, no ID check
- **Date:** 2026-12
- **Components:** [deliveries](../components/deliveries.md)

## Context

The owner asked (Dec 12, 2026) for delivery planning in four steps: copy the
website's delivery orders and addresses in, let an assistant read them and
propose the run, and have the driver or staff approve it. The driver's screen
needs the products, the delivery details, the ETA, the ID check and
"delivered". The November spec had said not to store addresses and to order
the stops in the app itself.

The owner also decided: 1 to 5 deliveries a day in one trip, vape website
orders only, ID checked on every delivery, details kept 7 days after a
delivery is done, the customer told the ETA, and the driver, a manager or an
admin may approve.

## Decision

1. **Copy, then plan.** The website's deliveries, with the customer's details,
   are copied into `ops.deliveries` and `ops.delivery_customers` from a draft
   `GET /deliveries` (the agreed till contract is unchanged). An assistant's
   read refreshes first.
2. **The assistant plans; a person approves.** `delivery_plan_propose` keeps a
   proposed run. Nothing reaches the driver until the run's driver, a manager
   or an admin approves it.
3. **Details wiped after 7 days.** A nightly step after the copy blanks the
   name, phone, address and note of every delivery done more than 7 days ago,
   and a refresh never writes them back.
4. **Delivered needs the ID check.** The server refuses "delivered" on an order
   that needs proof of age until the ID is ticked.
5. **The ETA reaches the customer only through an approved template**
   (`whatsapp_template_delivery_eta`, three parameters), to the customer's own
   number, through the same Meta-only address and token. A failed or unset
   message is said to the driver, never a reason to refuse the ETA.
6. **Nothing is written to the website yet.** Its "mark delivered" call is a
   later request; until then the back office is marked as today.

## Alternatives rejected

- **Read the customer's details on demand, never store them** (the November
  spec). The owner wants them with the delivery, and the assistant needs them
  to plan. Instead they are kept short, separately, and wiped.
- **Order the stops in the app.** With 1 to 5 stops either works. The owner
  asked for the assistant to propose it, and the person still approves.
- **A text message (SMS) for the ETA.** A paid service; WhatsApp is already set
  up.

## Consequences

- Customers' names, phones and addresses are in the Operations database for up
  to 7 days after a delivery, and in the nightly copies made in that time
  (kept 90 days).
- The screens work against the fake website now and go live with the
  website's call.
- An ETA message needs a template approved by Meta, and the customer's consent
  to be messaged belongs to the website's terms.
