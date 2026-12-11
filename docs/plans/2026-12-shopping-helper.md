# The Shopping Helper: is this a good buy?

Status: step 1 and cards SH-2 to SH-6 built (Dec 11): see [Check a price](../components/shopping-helper.md) and [ADR-0049](../adr/0049-a-product-groups-supplier-items.md). SH-7 (offline) and SH-8 (insight) not started; barcode scanning with the camera (part of SH-5) not built: a barcode can be typed into the search. From the owner's
requirements document of Dec 7 ("Shopping Helper Implementation
Requirements"), which gives each requirement an id (CAP-, MAT-, BEN-, FLD-,
MCP-, NFR-). This page maps those ids onto what the Operations app already has
and the cards still to build. Invented names and figures only.

## The idea, in one line

Keep what the store pays for each product, per unit, from its own receipts, so
whoever is buying (in a supplier's aisle, or asking Muse or Claude) can tell at
once whether a shelf price is a good buy against the last price paid.

## What the app already has

| Requirement | Already there | Where |
|---|---|---|
| CAP-01 photo or upload a receipt | the camera, a file, an emailed invoice through an assistant; the original kept and linked | [receipts](../components/receipts.md) |
| CAP-02 lines read automatically | an assistant's reading can carry every line (description, code, quantity, unit price, total); step 1 makes it ask for them | [assistants](../components/assistants.md) |
| CAP-03 a person reviews; the total must add up | the review and the one-step sheet; the arithmetic checks stop a confirm until explained | [receipts](../components/receipts.md) |
| CAP-04 duplicates | the same file refused; the same supplier and invoice flagged | [receipts](../components/receipts.md) |
| BEN-01 a price history linked to its receipt | the cost history: each line's unit cost per supplier item, by date, linked to its receipt; a flag on a rise | [costs](../components/costs.md), [ADR-0030](../adr/0030-an-item-is-a-suppliers-own-line.md) |
| MCP-02 private, per-person keys, every call logged | the assistants' door: keys that expire and can be withdrawn, a call log, nothing without a key | [assistants](../components/assistants.md) |
| NFR-03 cost data private | Costs is admin, manager and payroll admin only | [costs](../components/costs.md) |

## Step 1 (built Dec 11): an assistant reads every line

On the live app on Dec 11 the assistant's 15 readings carried **no lines**, so
nothing reached the cost history. `receipt_propose` now asks for every product
line (rule 5 of its description) and answers `lines_for_costs { lines,
with_a_cost, note }`: how many lines it read and how many give a cost by the
cost history's own rule, with a sentence when none or not all do. The one-step
sheet shows *Lines: N read*, or *none read: adds nothing to the price
history*. The mailbox-scan guide asks for lines. An assistant can propose
again over its own reading, so the readings already waiting can be re-read
with lines before anyone confirms them.

## The cards still to build

| Card | Requirements | What | Size |
|---|---|---|---|
| SH-2 Products | MAT-01, MAT-03 | A product list across suppliers (brand, name, variant, size), each with aliases; a supplier item is linked to a product by a person, or proposed by an assistant and approved on the sheet. Extends, does not replace, [ADR-0030](../adr/0030-an-item-is-a-suppliers-own-line.md): an item stays a supplier's own line, and a product groups items. Needs an ADR. Seed from the vape till's catalogue (it has barcodes) and the old Sheet's product master | medium-large |
| SH-3 Pack sizes | MAT-02 | Units per pack and the unit (can, litre, kg, piece) on the product link; a normalised cost per unit on each cost; a verdict never compares a pack price to a unit price. A one-time list for the top sellers | medium |
| SH-4 Benchmark | BEN-01, BEN-02, BEN-03 | Last price paid per unit, the median of the last three, the best in six months, each with date and supplier; age, with *getting stale* at 60 days and *stale* at 120 (settings) | small-medium |
| SH-5 Check a price | FLD-01 (search, barcode), FLD-02 | A screen: find the product by name, alias or barcode, type the shelf price and pack, see GOOD BUY / NEUTRAL / SKIP at 5% (a setting) with the working shown; *Bought* / *Skipped* recorded. Barcode by a free open-source scanner in the page (iPhone browsers have none built in) | medium |
| SH-6 Assistant tools | MCP-01 | `search_products`, `get_benchmark`, `check_price`, `get_price_history` (read), `record_purchase_price` (a proposal, confirmed like a receipt line). A photo of a shelf is understood by the assistant itself and checked with `check_price`: no paid image service in the app | small-medium |
| SH-7 Offline | CAP-01 (queue), FLD-03 | A cached snapshot of benchmarks on the phone with its age; photos and outcomes queued until there is signal | medium-large |
| SH-8 Insight | Section 9 metrics | Lookups and outcomes, the estimated saving (labelled an estimate), stale products, the correction rate of readings | small-medium |

**Order and gate.** SH-2, SH-3 and SH-4 first: every verdict stands on them.
The document's own gate holds: no verdict (SH-5, `check_price`) until the top
sellers have two or more confirmed purchases each. Search ("what did we pay
last time") is useful from the first receipt.

## Cost

All of it is database reads and writes, the Worker and files already kept:
nothing new is paid for. The one thing that would cost money, recognising a
product from a photo inside the app, is left to the assistant the buyer is
already talking to (it sees the photo; the app supplies the store's figures).

## Questions for the owner

Built with the defaults below (Dec 11); each can change.

1. Who may check a price? The document's *lookup only* role: an employee seeing
   benchmarks but no receipts, or admin and manager only. Default: admin and
   manager, and an assistant key of theirs.
2. Seed the product list from the vape till's catalogue, the old Sheet's product
   master, both, or start empty? Default: start empty and add from receipts.
3. Test reading on about 20 real receipts (faded Costco slips included) before
   SH-2, as the document asks (CAP-02's 90% line target)? Default: yes.

## Out of scope (from the document)

Not a shopper-facing app; not stock or selling prices; no automatic ordering;
not accounting (the receipts are already the books' own, and the books keep
their own rules).
