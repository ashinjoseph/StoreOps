# 0051. The vape close reads the till's own close; the cash is counted once, on the till

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [shifts-and-close](../components/shifts-and-close.md), [till-link](../components/till-link.md)

## Context

The vape cashier closes the till's shift on the till and counts the drawer
there. Then they open the app's close sheet and type the till's figures again.
On Dec 10, 2026 the two systems held: cash $104.15 on the till, $104 typed;
credit $116.10 / $116; debit $143.81 / $143; the same $170 counted twice. The
whole week looked the same: the vape close was done twice, and the app's copy
was rounded to the dollar.

The till's API (contract 1.1.0) already returns a shift's open and close times,
its takings by payment method, the delivery cash the driver put in the drawer,
the float, the till's expected cash (door cash included), the count and the
difference. Card P5-03 planned to use it.

## Decision

1. **Count once, on the till.** In the Operations app the vape close sheet asks
   the till (`rpcGetTillClose`) for the cashier's shift of that day: the matched
   till store, the till login matched to the cashier, not already used by
   another close. When it is closed and counted there, the sheet shows its
   figures to the cent and one button, **Close with the till's figures**
   (`rpcCloseFromTill`). Nothing is typed.
2. **The close's own arithmetic, unchanged.** Cash sales are the till's cash
   takings net of refunds; credit and debit its card takings; the delivery cash
   at the door goes in as misc cash with a note saying so; the count is the
   till's. The close is made only when that arithmetic gives the till's own
   expected cash to the cent.
3. **Anything else is refused in words, and typed by hand as before.** That
   covers a till shift still open, one closed without a count, an e-transfer or
   "other" payment (the sales row has no column for them yet), money paid in or
   out of the drawer, a float that differs, a cashier not matched to a till
   login, or the till not answering. The typed form stays under the box in
   every case.
4. **Hours end at the till's close.** The session's end time is the till's
   close time, not the moment the app's close was made (23:01, not 23:07).
5. **What the till said is kept.** `ops.till_close_snapshots` holds the shift
   as the till sent it, once, never changed or deleted by the app. The audit
   row says the figures came from the till (shift id, Z number, close time).
6. **Nothing is written to the till.**
7. **A fourth caller of the till client** (`modules/till-close.ts`, one
   `listShifts` read), added on purpose to the list ADR-0024 keeps.

## Alternatives rejected

- **Count only in the app.** The till's own close would go uncounted: the till
  closes the shift by itself after 24 hours, and its Office reports show it as
  never counted. Or the drawer would be counted twice.
- **Prefill the typed form and let the cashier change it.** A changed figure
  would no longer be the till's, and the sheet couldn't say which it was.
- **Add e-transfer and door-cash columns to the sales row now.** Needed for
  shifts that have them, but it changes a table every report reads. It waits
  for its own card. Until then such a shift is typed.

## Consequences

- On a normal shift the vape close is one tap, to the cent.
- Delivery cash at the door now counts in the vape day's sales, as misc cash.
  Before, it was in the drawer but not in any figure typed.
- A void on the till after the close is not applied. The snapshot keeps what
  was recorded, and the sheet says when the till has a later correction. A
  check that flags it afterwards is still to be built (card P5-03).
- The till's hosting is asked once per look and once per close: a few calls
  a day.

## Changed (Dec 12): e-transfer is recorded

The owner: "etransfer is also recorded in till". A shift with e-transfer is no
longer refused. Its takings go in `sales.etransfer_sales` (migration 0030):
counted in the day's total everywhere a total is made (`totalForRow`, so the
Sales screen, reconcile's totals, commissions and the sales file, which gains an
**E-transfer** column), never in expected cash, never as card. A typed close
leaves it blank. The old-app comparison leaves the column out: the old app can't
make a close from the till.

## Changed (Dec 13): the open reads the till too

The owner: "update opening for vape also as one tap since float is entered in
till". The vape open sheet asks the till for the person's shift that is open
there today (`rpcGetTillOpen`) and opens with its float in one tap
(`rpcOpenFromTill`). The till's open time is the till's start and the day's
clock-in, so the day's hours run from the till's open to the till's close. A
float that is not the expected one still needs a note. Anything else is typed
as before. The open adds one more `listShifts` read to the caller this ADR
added (`modules/till-open.ts` shares `till-close.ts`'s reader).
