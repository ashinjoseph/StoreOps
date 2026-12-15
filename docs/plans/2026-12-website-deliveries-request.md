# What Operations needs from the website for deliveries — API 1.2

> **Status: sent to the website/till side (2026-12-12); answered Dec 15 (read and mark only; no names, phones,
> location; no AI route). Operations' answer: [2026-12-website-deliveries-answer.md](2026-12-website-deliveries-answer.md).**
> The rest of this page is the request as sent.
> It is the request: what Operations will ask, what it needs back, and the
> rules the answers must follow. The website team turns it into an addition to
> the till's contract (`/ops/v1/`, a minor version: nothing renamed or removed)
> and shares it back; Operations then checks it against the draft it was built
> on, `ops/contracts/till-api-deliveries.draft.yaml` (since retired: the frozen
> 1.2.0 is in [`ops/contracts/till-api.v1.yaml`](../../ops/contracts/till-api.v1.yaml)).
> Why: [the delivery spec](2026-11-delivery-runs-spec.md) and
> [ADR-0052](../adr/0052-deliveries-are-copied-planned-by-an-assistant-and-approved.md).
> What it is for, as built: [deliveries](../components/deliveries.md).

The owner's flow (Dec 12, 2026): Operations copies the website's delivery
orders in with the customer's details, an AI assistant plans the run, a
driver, manager or admin approves it, and the driver works it from a phone.
Operations is built and tested against a fake that answers exactly the draft.
**Nothing goes live until the real call exists.**

## Ground rules

The same as API 1.1.0 ([the first request](2026-11-till-api-for-operations.md#ground-rules)),
with one change:

| Rule | Detail |
|---|---|
| **Caller** | The existing Operations key, `Authorization: Bearer <key>`. |
| **Reach (the change)** | This call returns **customers' names, phone numbers and addresses**. The owner has allowed the Operations key to see them (Dec 12). No other key gets this call unless the owner says so. |
| **What Operations keeps** | The details are kept with the delivery and **wiped 7 days after it is done** (the owner's decision); the order number, postal code and outcome stay. They are in Operations' nightly copies made in that time. |
| **Logging, rate, errors, versioning** | As 1.1.0. Operations reads at most a few times an hour: when a manager taps "Read the website's deliveries now", and when an assistant plans a run. |
| **Money, time** | As 1.1.0: numbers in dollars to the cent; moments in UTC ISO 8601; `business_day` as `YYYY-MM-DD` in America/Toronto. |

## The call

### `GET /ops/v1/deliveries?store_id=…&from=YYYY-MM-DD&to=YYYY-MM-DD`

Every **website delivery order** of the store whose delivery day is in the
range, whatever its state. At most **14 days**, both ends counted (Operations
asks yesterday to a week ahead). A range with none is `200` with an empty list.

```json
{ "store_id": "…", "from": "2026-12-11", "to": "2026-12-19", "deliveries": [ { … } ] }
```

Each delivery:

| Field | Type | Notes |
|---|---|---|
| `delivery_id` | uuid | Stable for the life of the order. |
| `order_number` | string | What the customer and the back office see (e.g. `W-1041`). |
| `business_day` | date | The Toronto day it is **to be delivered**. |
| `placed_at` | moment | When the order was placed. |
| `window` | `{from, to}` or null | The promised delivery window, when the customer picked one. |
| `state` | `waiting` · `out` · `delivered` · `failed` · `cancelled` | The website's own state. |
| `items` | `[{name, quantity, barcode}]` | What goes in the bag; `barcode` may be null. |
| `order_total` | number | What the customer pays in all, HST and fee included. |
| `to_collect` | `{amount, method}` | `method`: `none` (paid online, amount 0), `cash` or `card` (at the door). |
| `id_required` | boolean | Proof of age needed at the door. Operations refuses "delivered" until the driver ticks the ID check. |
| `customer` | `{name, phone, address_line, unit, city, postal_code, note}` | `unit` and `note` may be null. `note` is the customer's note for the driver. |
| `location` | `{lat, lng}` or null | Where the address is. The website prices delivery by distance, so it should already know. Used to order the stops and open the route. Null when it doesn't. |
| `delivered_at` | moment or null | When the website recorded it delivered. |
| `failed_reason` | string or null | When the website recorded it failed. |

The exact schema is the draft file above. Adding a field later is fine.

## Asked for later (not needed to go live)

1. **Mark a delivery from Operations.** `POST /ops/v1/deliveries/{id}/delivered`
   (when, which driver, cash collected, ID checked) and `…/failed` (why), with
   an idempotency key as proposals have. Until then the back office is marked
   as today. The driver's taps are kept in Operations either way.
2. **The driver's cash handover** on a till shift's `door_cash`
   (`collected_total`, `handed_over_total`, `driver`, `handed_over_at`), asked
   on Nov 23: so Operations can show the driver's gap beside the cashier's
   variance.

## Things to decide on the website side

- **Which deliveries count:** website delivery orders only, or phone orders
  delivered too? Operations takes whatever the call returns.
- **A changed address after it is read:** fine; Operations reads again before
  planning and overwrites the copy (until the 7-day wipe).
- **Cancelled orders:** keep returning them in their day with `cancelled`, so a
  run that holds one can't be approved.

## How to check it before Operations uses it

On staging, with invented customers:

1. The call answers the draft's shape exactly: Operations' fake and the real
   answer for the same orders should be field for field the same.
2. A day with no deliveries is `200` and an empty list; a range over 14 days,
   `from` after `to`, or another store's id are refused with the 1.1.0 error
   shape.
3. A key other than the Operations key can't read it.
4. Then Operations switches its own test to the staging answer, reads one day,
   plans a run with an assistant, and walks it on a phone, before anything
   reaches production.
