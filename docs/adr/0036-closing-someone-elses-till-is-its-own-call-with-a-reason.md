# 0036. Closing someone else's till is its own call, and it asks why

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [shifts and close](../components/shifts-and-close.md)

## Context

A cashier who left without closing their till blocked it: the page showed
every role a disabled "In use by another". The server already let a manager or
admin close another person's till (`rpcCloseShift` checks the caller's role,
not the till's owner), but no screen offered it, and when it is done the record
should say who did it and why: the cash counted becomes the cashier's, their
day's hours are completed by someone else, and nobody asked them.

The first idea was an optional `reason` on `rpcCloseShift`, required when the
till is not the caller's. The comparison harness pins `rpcCloseShift` against the
old app, and two of its cases have a manager or admin close another's till with
no reason (the old app's rule): a required reason there fails them, and the
harness may not be changed for one card.

## Decision

- **The screen closes someone else's till through `rpcCloseTillFor`**, an
  Operations-app call of its own ([ADR-0023](0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)):
  admin or manager only, a till that is not the caller's, a reason of 3 to 300
  characters (the check till corrections use, `checkReason`). It runs the same
  close as `rpcCloseShift`, with the reason kept on the `till.close` audit row
  (`details`), and `closedForStaffId` in its `after`.
- **`rpcGetOpenTillsToClose`** (admin, manager) answers which sessions someone
  else holds, with the owner's name and the opening float, so the card can offer
  **Close for <name>** and the sheet can work out the expected cash.
- **The till stays the cashier's.** The session keeps its cashier, the sales row
  is theirs, their attendance for the day is completed; the manager is the
  audit actor and the one named on the completed attendance.
- `rpcCloseShift` is unchanged. A manager calling it directly can still close
  another's till with no reason; the page never does.

## Consequences

- ✅ A till left open can be closed from My Shift, with the reason on record.
- ✅ The comparison harness is untouched: the old call is exactly what it was.
- ⚠️ The reason is required by the new call, not by the old one. Anyone calling
  `rpcCloseShift` directly for another's till still needs no reason; tightening
  it means changing the two harness cases and is the owner's call.
- ⚠️ Two calls close a till, and they share one module function
  (`tillSessions.close`) and one input mapping, so a field added to the close
  reaches both.

## Alternatives considered

- **An optional `reason` on `rpcCloseShift`, required for someone else's till:**
  the card's first choice. It fails the two parity cases above.
- **Always ask the reason on the page only:** nothing on the server would stop a
  later screen forgetting it.
- **Close it in the cashier's name (act as them):** the audit row would name the
  wrong person.

## Changed (Dec 12, 2026)

`rpcCloseShift` no longer closes someone else's till for a manager or an admin:
it refuses, naming whose till it is and pointing to **Close for**. The rule this
record left in place for the comparison harness was a way round the reason; the
page never used it, so nothing a person does changes. The two comparison cases
that pinned the old rule are retired, and `ops/test/close-for.test.ts` pins the
new one.
