# 0054. Setup is a screen of its own, not headings in More

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [app-shell-and-auth](../components/app-shell-and-auth.md), [access](../components/access.md)

## Context

By Dec 12 an admin's More drawer had 18 rows: two phone screens of scrolling,
most of them screens opened once in a while (Settings, Staff, Access,
Assistants, Businesses, Commission Rules, the Audit log). The owner asked to
put the one-time things into a setup tab to cut the clutter. The earlier UI
review (card F) had proposed headings inside More instead.

## Decision

1. In the Operations app, an item of `MORE_ITEMS` marked `setup: true` is not a
   row of More; one **Setup** row, last, opens a screen listing them. The row
   shows only if the person would see at least one of them (their ticks).
2. **Report link** is a row of its own in More (it opens Settings at the report
   link); **History** opens from the foot of My Pay (`inMyPay: true`);
   **Commission Rules** is also one tap from Commissions; **Businesses**
   follows the "edit the businesses" tick.
3. Back from a Setup screen returns to Setup, from History to My Pay.
4. Inside Apps Script nothing changes: every item by role, no Setup.

## Consequences

- ✅ An admin's More has 12 rows (11 and Setup), a manager's 9, an
  employee's 3.
- ⚠️ A rarely used screen is one more tap away.
- ⚠️ Deliveries and My deliveries stay in More although they show nothing
  until the website sends deliveries (the owner's choice).

## Alternatives considered

- **Headings inside More** (card F): still about 18 rows to scroll.
- **A separate list of setup items:** two lists to keep in step; one list with a
  flag stays the single source.
