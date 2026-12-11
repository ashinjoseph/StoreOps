# Check a price (the Shopping Helper)

> Standing in a supplier's aisle: is this shelf price a good buy, against the
> last price the store actually paid, per can, per bottle, per bag?

<!-- No screenshot: this screen exists only in the Operations app (ADR-0023), and the
     docs runtime (scripts/docs/runtime.js) runs the Apps Script server, which has no
     product calls. Nothing in scripts/docs/screens.js can render it. -->

## What it does

Built in cards SH-1 to SH-6 ([the plan](../plans/2026-12-shopping-helper.md)),
in the Operations app only. **More → Check a price**, for admin and manager;
nobody else sees it, and an assistant's key reaches it only through its person's
role. One store at a time (cstore or vape): the two are separate companies and
their prices are never in one list.

**Check.** Find a product by name, another name or barcode (one hit opens
straight away). The product shows what the store paid **per unit**: the last
price (with the date, the supplier, and the pack price and size it came from),
the median of the last three, the best of the last six months, how many
purchases it rests on, and how old the last one is (*getting stale* after 60
days, *stale* after 120: settings). Type the shelf price of the pack and the
units in it, optionally how many packs you would buy, and press **Check**:

| Verdict | When (setting `buy_verdict_percent`, default 5) |
|---|---|
| **GOOD BUY** | the shelf price per unit is 5% or more below the last price paid |
| **NEUTRAL** | within 5% either way |
| **SKIP** | more than 5% above |
| **NO PRICE ON RECORD** | nothing is linked to the product yet |

with its working: the shelf per unit against the last price, the difference
per unit and for the pack, and for the packs typed the total (an estimate).
**Bought** and **Skipped** record what was decided. Below: what was paid,
newest first, and the supplier lines read as this product (each can be
unlinked, with a reason). **Edit** renames the product, changes its unit or
barcode, adds or removes another name, or marks it not in use (kept, never
deleted). **+ New product** adds one.

**Link items.** The supplier lines with a cost on the books and no product yet
(a line is a supplier's own item: [costs](costs.md)). An assistant's suggestion
comes first, with **Approve** (a new product is made then) and **Reject**. Any
other line has **Link…**: find the product or type a new one, and say how many
of the product's units one of the line's packs holds (a line priced per 24-pack
of cans: 24). A link covers every receipt of that line, before and after.

**Through an assistant.** Six tools on [the assistants' door](assistants.md):
`search_products`, `get_benchmark`, `get_price_history`, `check_price` (the
same verdict and words, kept as a check made through that key),
`unlinked_items`, and `product_link_propose` (a proposal for a person to
approve here). A photo of a shelf is understood by the assistant itself; the
app supplies the store's own figures, and needs no paid image service.

## How it works

```mermaid
flowchart LR
    R["A receipt confirmed<br/>(its lines)"] --> C["item_costs<br/>a cost per supplier item"]
    L["A person links an item<br/>(or approves a proposal)<br/>units per pack"] --> IP["item_products"]
    C --> B["benchmark: cost ÷ units per pack<br/>newest first"]
    IP --> B
    B --> V["check: shelf price ÷ units<br/>against the last price paid"]
    V --> K["price_lookups<br/>(and bought / skipped)"]
```

A **product** belongs to one business: a name (unique among its active
products), a unit (can, bottle, pack, piece, box, bag, litre, kg), an optional
barcode and other names. A **link** reads a supplier item as a product with the
units one of the item's units holds. Links are never changed: a new link marks
the old one *unlinked* (replaced by a new link) and adds a row; an unlink takes a
reason. A joined item cannot be linked (link the item it was joined into), and
its costs count through the item it was joined into.

The **benchmark** reads every counted cost of the items linked now (a voided
receipt's costs no longer count), per unit: `unit cost ÷ units per pack`,
rounded half up to four decimals, newest first by receipt date, then
confirmation. The last price paid decides the verdict; the median of the last
three (two: their average) and the best of 183 days ride along. With one
purchase, or an old last purchase, a caution says so plainly.

The **verdict** is worked in integers (ten-thousandths of a dollar), never in
floating point. With N in hundredths of a percent, shelf `s` and last price `b`
per unit: GOOD BUY when `s ≤ b` and `(b − s) × 10000 ≥ b × N`; SKIP when
`s > b` and `(s − b) × 10000 > b × N`; else NEUTRAL. *Worked example (the owner's
document):* 30 cans at $30.00 is $1.00 a can; against $1.10 a can, `(11000 −
10000) × 10000 = 10,000,000 ≥ 11000 × 500 = 5,500,000`: **GOOD BUY**, 10¢ a can
(9%) below.

An assistant's **proposal** (`product_link_propose`) is a row of
`product_link_proposals`, pending until an admin or a manager approves it (the
units can be corrected) or rejects it; a newer one for the same item replaces
it, and a person's own link replaces it too.

## Data

| Table | Reads | Writes |
|---|:-:|:-:|
| `products`, `product_aliases` | ✓ | ✓ |
| `item_products` | ✓ | ✓ |
| `product_link_proposals` | ✓ | ✓ |
| `price_lookups` | ✓ | ✓ |
| `supplier_items`, `item_costs`, `suppliers` | ✓ | |

Migration `ops/migrations/0027_products.sql`. Nothing is deleted: the app role
may update only the columns listed in `ops/src/db/app-updates.json`. Settings:
`buy_verdict_percent` (5), `buy_stale_days` (60), `buy_old_days` (120).

## Rules it must not break

- **Per unit, always.** A verdict never compares a pack price with a unit
  price; a link without its units per pack does not exist.
- **The two stores never mix**: a product, its links and its benchmark are one
  store's ([ADR-0030](../adr/0030-an-item-is-a-suppliers-own-line.md)).
- **Show the working.** Every verdict comes with the last price, its date and
  supplier, the difference and the percent, and a caution when the figures are
  thin or old.
- **An assistant only proposes** a link; a person approves it
  ([ADR-0025](../adr/0025-assistants-come-in-through-mcp-and-only-propose.md)).
- **Nothing is changed in place** and nothing is deleted
  ([ADR-0049](../adr/0049-a-product-groups-supplier-items.md)).

## Code map

| What | Where |
|---|---|
| Server | `ops/src/products/products.ts`: `searchProducts`, `getProduct`, `listItems`, `createProduct`, `updateProduct`, `addAlias`, `removeAlias`, `linkItem`, `unlinkItem`, `proposeLink`, `decideProposal`, `benchmarkOf`, `verdictOf`, `checkPrice`, `setOutcome` |
| RPC | `ops/src/rpc/handlers/products.ts`: `rpcSearchBuyProducts`, `rpcGetBuyProduct`, `rpcGetBuyProductItems`, `rpcCreateBuyProduct`, `rpcUpdateBuyProduct`, `rpcAddBuyProductAlias`, `rpcRemoveBuyProductAlias`, `rpcLinkItem`, `rpcUnlinkItem`, `rpcDecideProductLink`, `rpcCheckPrice`, `rpcSetPriceCheckOutcome` |
| Assistant tools | `ops/src/mcp/tools.ts`: `search_products`, `get_benchmark`, `get_price_history`, `check_price`, `unlinked_items`, `product_link_propose` |
| UI | `src/Index.html`: `loadBuyTab`, `buyProductHTML_`, `buyVerdictHTML_`, `buyItemsHTML_`, `openBuyLinkSheet_`, `openBuyProductSheet_` |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/products.test.ts` | products per store, links and their units, the benchmark per unit, the verdict in integers (the document's worked example and the 5% edges), checks kept with what was decided, proposals approved or rejected, admin and manager only |
| `ops/test/mcp-shopping.test.ts` | the six assistant tools: candidates, the screen's figures, the same verdict kept as an assistant's check, a proposal that waits, an employee's key refused |
| `ops/test/mcp-lines.test.ts` | step 1: an assistant's reading says how many lines give a cost, and the count is what the cost history records |
| `tests/suites/ui-buy.js` | the screen: who is offered it, Find, the product's figures, the check and its working, the packs helper in cents, Bought, Link items with Approve |

## History

- **Dec 11, 2026 (cards SH-2 to SH-6, the owner's Shopping Helper document of
  Dec 7):** products, links with units per pack, the benchmark, the price check,
  the assistant tools and the Check a price screen. Step 1 (an assistant reads
  every line) the same day. Not built yet: barcode scanning with the camera,
  working offline, the savings report (SH-7, SH-8).
