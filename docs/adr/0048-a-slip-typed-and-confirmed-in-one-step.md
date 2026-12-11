# 0048. A slip typed and confirmed in one step: the person's choice of store decides, the checks still stop it

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [receipts](../components/receipts.md)

## Context

Filing one $82.14 supermarket slip took a design reviewer 22 taps across six
sheets: add the photo, open it, enter the figures by hand, open the review,
correct the store and the supplier, confirm (the UI review handover, card
UI-B1). The owner said Receipts did not feel useful, and wants first of all to
see what each store spent, and never to lose a slip.

Two decisions stand in the way of a short path.
[ADR-0027](0027-the-app-decides-the-business-and-checks-the-arithmetic.md)
point 2: the app decides the store from the live signs, and a store a person
set at upload is kept beside it, "never as the decision". And
[ADR-0029](0029-a-confirmed-receipt-is-final-and-a-mistake-is-voided.md): a
reading counts for nothing until a person confirms it. On the long path the
review already lets the person confirming choose the store (the correction's
`business`, decided by "person").

## Decision

1. **One call, `rpcQuickPurchase`** (admin and manager, the roles that
   confirm): `{ originalId, business, supplierId | supplierName, total, hst?,
   date, reason? }`, for an original that is waiting (not read yet).
2. **It takes the long path's three steps, in one transaction, through the
   same code**: a person's reading (`drafts.propose`), a correction with the
   store and the supplier (`review.saveCorrection`), the confirm
   (`review.confirm`). So the rows, the checks and the audit actions are the
   long path's, in the same order. A test compares them.
3. **The person's choice of store decides, on this path only.** The person who
   types the figures and the person confirming are one person, so this is the
   correction the long path already allows, made at once. It is the exception
   to ADR-0027 point 2 for this call; every other path keeps the rule.
4. **The checks still run and still stop it.** A failed check (a possible
   duplicate, a date in the future, the signs pointing at the other store)
   stops the call: everything it wrote is undone (a savepoint), a new supplier
   included, and the failed checks are answered in words. The same call with a
   reason goes on, and the reason is kept as on the long path.
5. **The rest is the long path's defaults.** The supplier is matched by its
   name or any live spelling (case and spaces ignored), else created; two
   matches are refused. The kind of purchase is that supplier's last, else
   stock. HST not typed is NULL, never 0
   ([ADR-0004](0004-blank-is-not-zero.md)).
6. **A photo or PDF is required.** The call files an original that was added
   first: every receipt hangs off its original, and "never lose a slip" is the
   owner's own wish.
7. **Undo is a void**, with its reason, as for any receipt on the books.

## Alternatives rejected

- **A new kind of receipt with fewer fields.** Two kinds of receipt on the
  books would need two rules for what counts, and the bookkeeper's file would
  have to tell them apart.
- **Keep the store as "a person said" and let the signs decide.** A
  supermarket slip rarely prints a sign of either store, so it would stop at
  "business not known" every time, which is today's 22 taps.
- **Confirm a failed check without a reason.** A duplicate typed twice by
  mistake would go on the books in five taps. The reason costs one line, only
  when a check fails.
- **A purchase with no photo.** It would need a receipt with no original,
  which only the old list has (migration 0013). That waits for the owner.

## Consequences

- The quick add screen (card UI-B2) files a slip in about five taps.
- Fewer HST figures reach the bookkeeper unless they are typed: the screen
  offers the box but does not ask for it.
- A sign added later that points at the other store does not change a receipt
  already confirmed; it shows on the next one as a failed check.

## Changed (Dec 11): a reading confirmed as read

The owner found the review too many steps for an assistant's reading that is
right, and asked that the person who opens it can confirm it in the same go.
`rpcConfirmReading` does for a reading what `rpcQuickPurchase` does for a
typed slip: one transaction, the same code, the same checks and confirm rules,
nothing written when something stops it. The difference is that it changes
none of the figures: it takes the reading as read and settles only what the
review itself pre-chooses (the supplier for the printed name, made when it is
not on the list; the store; the kind). A reading that may be an updated invoice
of one on the books always goes to the full review, where the person says
whether it replaces it.

It also remembers the printed name as a spelling of the supplier, as the
review offers by default. With the assistant's `supplier.id` (the `suppliers`
tool), a reading can be on a supplier of the list under another name; the
sheet then shows both names, and the person's tap is the approval of that
match.

Rejected: confirming from the list without opening anything. The person has
to see the original and the figures once; the sheet shows both, and the full
review is one button away.

