# 0047. Purchases are read as one per-store summary: the old list before the switch day, confirmed receipts from it, never stored together

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [receipts](../components/receipts.md)

## Context

The owner asked to see purchases "separately for the two stores", "in the
dashboard": what each store spent in a month, with whom, against last month.
No screen answered it. *On the books* lists one store's confirmed receipts for
typed dates, and the old purchase list (card P5-16) pages the owner's workbook
rows; neither totals by supplier or compares months. A design reviewer took
about 24 taps and 80 typed characters to get a month's figures per store, and
"with whom" was not answered at all (the UI review handover, card UI-A1).

Two sources hold the store's purchases, and they cover different days. The
old list is the workbook the owner kept until the switch to the Operations app
on Dec 10, 2026 (309 rows on the live app, every one given a store by the
owner). Receipts, each with its original, begin on that day. The owner said
slips begin on the switch day.

## Decision

1. **One read answers it**: `rpcGetPurchaseSummary { month?, business? }`
   (admin, manager, payroll admin; the roles that read the books). For each
   store: the month's total, last month's total, the purchases counted,
   suppliers ranked by amount with counts, and, in the current month, last
   month to the same day. Four statements, whatever the month.
2. **One cut-over day, `CUTOVER_DAY` = Dec 10, 2026**
   (`ops/src/receipts/purchases.ts`). The old list counts for days **before**
   it (rows not superseded, with a store a person set). Confirmed receipts
   count for days **from** it. Nothing is counted from both.
3. **Receipts count by the books' one rule** (`BOOKS_JOIN_SQL`): a month's
   receipts equal *On the books* and the bookkeeper's file for the same days,
   to the cent. Voided receipts and statements are not counted; credit notes
   count as minus; a receipt in another currency counts by its Canadian amount
   and waits until it has one.
4. **Nothing is left out silently.** A receipt dated before the cut-over, an
   old row dated on it or after, a statement, a receipt waiting for its
   Canadian amount and an old row with no store are each counted and said in
   words. Originals not yet confirmed are counted as "to file".
5. **Suppliers group by the app's supplier** when there is one: an old row
   linked to a supplier joins that supplier's receipts. An old row not linked
   groups by its spelling's key (`spelling_key`), shown by its most common
   spelling.
6. **The two are only read side by side.** The old list stays in its own
   tables, never on the books, never in the bookkeeper's file (card P5-16
   holds).

## Alternatives rejected

- **Import the old rows as receipts.** Rejected by card P5-16 and again here:
  an old row has no original, no tax figure, no invoice number, and its store
  was set by hand after the fact. Putting it on the books would put it in the
  bookkeeper's file as if it were a receipt.
- **Count both sources for every day.** A purchase typed in the workbook and
  later photographed would be counted twice. One day keeps them apart.
- **A cut-over set in Settings.** A day that can be moved changes last month's
  figures after the fact. The day is a fact of the switch, so it is a constant
  with a test.
- **Count an early receipt anyway.** A slip dated Dec 5 and photographed on
  Dec 12 is a real purchase, but the old list may hold the same purchase. It is
  left out of the month and said, so the owner can see it and decide.

## Consequences

- The Purchases screen (card UI-A2) and the Today screen's "bought this month"
  line (card UI-E1) read one call.
- A purchase dated before Dec 10 that is only on a slip, not in the workbook,
  does not count in any month. The summary says how many there are in each
  month.
- If the cut-over day were ever wrong, changing the constant changes every
  month before it; the test pins Dec 10, 2026.

## Changed (Dec 11): the card's download

The card's button was *For the bookkeeper*: the books file of the month's days
from the cut-over. For September the owner got a file with no rows while the
card showed every purchase, because the books file never holds the old list
(decision 6). The button is now *Download this month (CSV)* and makes a
purchases file (`file: "purchases"`, `ops/src/exports/files.ts`): one row per
purchase the card counts, by the same rules, with a column saying where each
came from. Decision 6 still holds: the old list is never on the books or in the
books file; the books file is still under *On the books*.

Rejected: putting the old rows into the books file marked "no slip". The
bookkeeper's file would then hold rows with no original and no tax figure, the
reason the old list was kept apart.

