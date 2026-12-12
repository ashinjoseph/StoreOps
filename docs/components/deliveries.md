# Deliveries and the driver's run

> The website's delivery orders, a plan for the driver that an assistant
> proposes and a person approves, and the driver's screen at each door.

<!-- No screenshot: these screens exist only in the Operations app (ADR-0023), and the
     docs runtime (scripts/docs/runtime.js) runs the Apps Script server, which has no
     delivery calls. Nothing in scripts/docs/screens.js can render them. -->

## What it does

The owner's flow (Dec 12, 2026; card P5-07,
[the spec](../plans/2026-11-delivery-runs-spec.md),
[ADR-0052](../adr/0052-deliveries-are-copied-planned-by-an-assistant-and-approved.md)):

1. **The website's deliveries are copied in**, each with its items, what to
   collect at the door, whether ID is needed, the customer's name, phone,
   address and note, and where the address is. A manager taps **Read the
   website's deliveries now** on *Deliveries*; an assistant's
   `deliveries_to_plan` reads them fresh too. It reads yesterday to a week
   ahead.
2. **An assistant plans the run** when asked in its own app (Muse, Claude):
   `deliveries_to_plan` gives the deliveries still to go out, the people who
   can drive and where the driver starts (`delivery_start_address`).
3. **It proposes the run** with `delivery_plan_propose`: a driver and the stops
   in order, with planned times. A newer proposal for the same day and driver
   replaces one still waiting.
4. **The driver, a manager or an admin approves it** (or rejects it, with a
   reason): on *Deliveries* (manager, admin) or *My deliveries* (the driver).

Then on **My deliveries** the driver sees the run: **Open the route** (Google
Maps with every stop still to do, in order, from a plain link), and for each
stop the customer, the address (**Open in Maps**), the phone (**Call**), the
items, what to collect, and:

- **Set ETA**: in 10, 20, 30 or 45 minutes, or a time. When the template
  `whatsapp_template_delivery_eta` is set, the customer is sent it on WhatsApp
  ([the template](../guides/whatsapp-templates.md#delivery_eta--3-parameters)).
  The driver is told whether it was sent; a failed message never stops the ETA.
- **ID checked**: every order that needs proof of age shows it, and
  **Delivered** stays off until it is ticked (the owner's rule).
- **Delivered**, or **Could not deliver** with a reason.

## How it works

```mermaid
sequenceDiagram
    participant W as Website (draft GET /deliveries)
    participant O as Operations app
    participant A as Assistant (its own app, MCP key)
    participant P as Driver, manager or admin
    participant C as Customer
    O->>W: read yesterday to a week ahead (Refresh, or the assistant's read)
    W-->>O: deliveries with items, customer details, location
    A->>O: deliveries_to_plan
    O-->>A: deliveries still to go out, drivers, start address
    A->>O: delivery_plan_propose (driver, stops in order)
    P->>O: approve (or reject with a reason)
    P->>O: Set ETA
    O->>C: WhatsApp template (when set)
    P->>O: ID checked, then Delivered (or Could not deliver)
    Note over O: 7 days after done: the customer's details are blanked
```

## Rules it must not break

- **The website is the order's record.** Its state (waiting, out, delivered,
  failed, cancelled) is shown beside what the driver recorded here. Nothing is
  written to the website yet: its "mark delivered" call is a later request, so
  the back office is still marked as today.
- **Customer details are kept 7 days after the delivery is done**, then wiped
  by the nightly job (after the 3:00 copy): name, phone, address, unit, city and
  note are blanked; the order, the postal code and the outcome stay. A later
  read from the website never writes them back. "Done" is our outcome
  recorded, or the website's delivered, failed or cancelled with its day past.
  An order nobody closed (still waiting or out) is wiped once its delivery day
  is 7 days past, so no customer's details stay forever.
- **An order the website has cancelled** takes no ETA, no ID check and no
  Delivered; *Could not deliver* is still allowed, to close the stop.
- **A website row that can't be read** (no real date, a field missing) is left
  out and the refresh says how many; a quantity not given shows as *Quantity
  not given*, never as 0.
- **A typed ETA is the store's time** (Toronto), whatever clock the phone keeps.
- **The ETA is saved before the customer is messaged**, so a message never goes
  out for an ETA that was not kept; the stop then says whether it was sent.
- **A stop is in at most one approved run.** A run can't be approved when one
  of its stops is no longer waiting.
- **Who:** a run's driver may approve or reject it and act on its stops; a
  manager or admin may do either on any. Another employee may do neither.
  Identity is the session's.
- **Every decision and action is in the audit log** (`delivery.run_proposed`,
  `delivery.run_approved`, `delivery.run_rejected`, `delivery.eta`,
  `delivery.id_checked`, `delivery.delivered`, `delivery.failed`,
  `delivery.details_wiped`).
- **An assistant only proposes.** Its key's right and role decide which tool it
  sees: both tools follow *Deliveries* (admin, manager).

## Data

Migration 0029, Operations only: `deliveries` (the order as last read, and the
driver's ETA, ID check and outcome), `delivery_customers` (the details, wiped,
never deleted), `delivery_runs` and `delivery_run_stops`. The app may update
only the columns `ops/src/db/app-updates.json` lists and may delete nothing.

The website's call is a **draft**: `ops/contracts/till-api-deliveries.draft.yaml`
(`GET /deliveries`). The agreed till contract (1.1.0) is unchanged. Until the
website offers the call, the screens are built and tested against the fake
(`ops/src/till/fake.ts`, invented customers).

## Code map

| Part | Where |
|---|---|
| The module | `ops/src/deliveries/deliveries.ts` |
| Calls | `ops/src/rpc/handlers/deliveries.ts`: `rpcGetDeliveries`, `rpcRefreshDeliveries`, `rpcGetMyDeliveryRuns`, `rpcDecideDeliveryRun`, `rpcSetDeliveryEta`, `rpcCheckDeliveryId`, `rpcMarkDelivered`, `rpcMarkDeliveryFailed` |
| Assistant tools | `ops/src/mcp/tools.ts`: `deliveries_to_plan`, `delivery_plan_propose` |
| The website read | `ops/src/till/client.ts` `listDeliveries` (draft endpoint) |
| The wipe | `wipeOld`, run by `wipeDeliveryDetails` in `ops/src/index.ts` after the nightly copy |
| Screens | `src/Index.html`: `loadDeliveriesTab`, `loadMyRunTab`, `deliveryStopHTML_`, `deliveryRunHTML_`, `deliveryRouteUrl_` |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/deliveries.test.ts` | the refresh (written, updated, never duplicated; the link off or the website down writes nothing); proposals (order kept, replaced, each refusal); approval (driver, manager, never another employee; a reason to reject; a stop no longer waiting); the driver's ETA with and without the template (three parameters, the customer's own number), the ID check before Delivered, Could not deliver; the 7-day wipe and that a refresh never brings details back; no delete |
| `tests/suites/ui-deliveries.js` | both screens: who sees them; a stop's fields, escaped; Delivered off until the ID is ticked; the route in order without done stops; the calls each tap sends; reject and could-not-deliver need a reason |
| `ops/test/mcp-person-sees.test.ts`, `mcp-door.test.ts` | the two tools: on the allowlist, their screen and roles |

## History

- **Dec 12, 2026: built** (card P5-07, P5-07a to P5-07d with the owner's
  flow; not live). Against the fake website; goes live when the website offers
  `GET /deliveries`. ADR-0052.
- **Dec 12, 2026: review fixes** (not live): unreadable website rows left out
  and counted; stale waiting orders wiped by day; cancelled orders refused;
  approval locks the orders it checks; the ETA saved before the message.
- **Dec 12, 2026: found running it** (not live): a cancelled order's stop
  offers only *Could not deliver* and is left out of the route; the planned
  time stays on a stop until an ETA is set; a typed ETA is Toronto time
  whatever the phone's clock; the refresh counts every order the website gave;
  "1 stop"; the driver approving their own run is told it is theirs.
