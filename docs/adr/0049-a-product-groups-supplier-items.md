# 0049. A product groups supplier items, with the units in each pack; the verdict is per unit, against the last price paid

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [shopping-helper](../components/shopping-helper.md), [costs](../components/costs.md)

## Context

The owner's Shopping Helper (requirements of Dec 7; [the plan](../plans/2026-12-shopping-helper.md)):
a buyer in a supplier's aisle wants to know whether a shelf price is a good buy
against what the store last paid. [ADR-0030](0030-an-item-is-a-suppliers-own-line.md)
made an item a supplier's own line and said the app has no product list and
never compares the same goods across suppliers. That keeps each cost honest, but
it cannot answer "is $30 for 30 cans at the club better than what we pay
Murray for 24?": the club's line and Murray's line are two items, and one is
priced per 30-pack, the other per 24-pack.

## Decision

1. **A product groups items; it does not replace them.** An item stays a
   supplier's own line, its costs stay as ADR-0030 keeps them. A product (per
   business) is linked to items by a person, each link saying how many of the
   product's units one of the item's units holds. A link on an item covers every
   receipt of that line.
2. **Per unit, always.** The benchmark and the verdict use `unit cost ÷ units per
   pack`; a pack price is shown beside it, never compared with a unit price.
3. **The last price paid decides.** It is the closest thing to "what we pay
   now"; the median of the last three and the best of six months ride along, with
   the age of the last purchase, and a caution when there is one purchase or the
   last is old. Integers only (ten-thousandths of a dollar); the threshold is a
   setting (5%).
4. **Links are replaced, never changed; nothing is deleted.** An unlink takes a
   reason. Every price check is kept, with what was then decided.
5. **An assistant proposes a link; a person approves it.** The assistant may see
   the products and check prices with its person's role (admin, manager).

## Alternatives rejected

- **Match lines to products automatically by their words.** Receipt lines are
  abbreviations ("FICTFIZZ 30PK"); a wrong match teaches buyers to ignore the
  verdict. A person, or an assistant's proposal a person approves, links them.
- **A product across both stores.** The two are separate companies whose costs
  are never in one list (ADR-0030); each store has its own products.
- **Average price as the benchmark.** An old average can make a current price
  look good against a market that has moved; the last price paid is what the
  store pays now.
- **Recognise the product from a photo in the app.** It needs a paid image
  service. The assistant the buyer is already talking to sees the photo and asks
  the app (`check_price`).

## Consequences

- ✅ "Good buy or skip" with its working, from the store's own receipts, in the
  app or through an assistant.
- ✅ ADR-0030's guarantees stand: costs are still a supplier's own line's, kept
  exactly, and the stores never mix.
- ⚠️ A product's history is only as good as its links: a wrong units-per-pack
  gives a wrong per-unit price for every receipt of that line until a person
  relinks it (the old link is kept and the history follows the new one).
- ⚠️ Verdicts need receipts with lines; the first weeks have few purchases per
  product, and the screen says so.
