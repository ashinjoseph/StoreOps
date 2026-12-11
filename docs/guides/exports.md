# Downloads: the books, purchases, pay and sales by day

Three CSV files for the bookkeeper's month end, in the Operations app only. Each
is offered on the screen that already shows its rows, for a range of days you
choose, and holds exactly what that screen counts: the file's totals are the
screen's for the same range, to the cent. Why it is built this way:
[ADR-0043](../adr/0043-exports-are-plain-csv-through-single-use-tickets.md).

| File | Where the button is | Who can make it | Name |
|---|---|---|---|
| The books | Receipts → *On the books* of one business, beside *Show* | admin, manager, payroll admin | `books-cstore-2026-11-01-2026-11-30.csv` (`books-cstore-with-voided-…` with the voided ones) |
| Purchases | Receipts → the *Purchases* card of one store, *Download this month (CSV)* | admin, manager, payroll admin | `purchases-cstore-2026-09-01-2026-09-30.csv` |
| Pay | History, under *← More* | admin, payroll admin only | `pay-2026-11-01-2026-11-30.csv` |
| Sales by day | Sales, at the foot of the filters card | admin, manager, payroll admin | `sales-both-…`, `sales-cstore-…`, `sales-vape-…` |

A manager and an employee are never offered the pay file, and the server refuses
them if they ask. An employee is offered none of the three.

## Making one

1. Tap the button. A sheet opens with the first and last day filled in: the
   screen's own range (the books' *From* and *To*, the Sales screen's start and
   end dates and till), or the last 30 days on History, which has none.
2. Change the days if you like (at most 370 days in one file), and for the books
   tick *Add the voided and replaced receipts* if you want them too.
3. Tap **Download**. The file is made on the server and your browser saves it:
   - on a computer it goes to your Downloads folder;
   - on an iPhone, Safari asks *Download?* and puts it in *Files → Downloads*,
     from where it opens in Numbers or shares; Chrome shows a bar with *Open
     in…*. (Not yet tried on a real iPhone: say if it does something else.)
4. A small message says the file's name and how many rows it has.

Each tap makes one file. The address the browser uses works once, for two
minutes, for you only: if you see *This download has been used or has expired*,
go back to the app and tap Download again.

## Opening it

The files open in Excel, Numbers, Google Sheets and LibreOffice as they are:
UTF-8 (accents stay accents), one header row, commas between columns. Dates are
`YYYY-MM-DD`; a time is `YYYY-MM-DD HH:MM`, Toronto time. Money is a plain
number with two decimals, no `$` and no thousands separator, so a spreadsheet
adds it up. A **blank cell means nothing was recorded** (no HST on the receipt,
no rate set, cash not entered), never zero. A negative amount is a number
(`-45.20`). A piece of text that starts with `=`, `+`, `-` or `@` (a supplier
someone named `=cmd`, a note starting with a dash) is written with an apostrophe
in front (`'=cmd`), so the spreadsheet shows it as text and never runs it.

## The books

One row per receipt on the books of **one** business whose receipt date is in
the range, oldest first. The two businesses are never in one file. If the list
on screen is filtered by kind, so is the file.

| Column | What it holds |
|---|---|
| Date | the receipt's own date |
| Business | the business's name as the app calls it (Settings) |
| Supplier | the supplier as listed, else as printed |
| Invoice number | as printed; blank when it has none |
| Kind of purchase | Stock for resale, Supplies, Equipment, Licences and fees, Other |
| Document | Receipt, Invoice, Credit note, Statement, Other; blank when not said |
| How it counts | Counted · Credit note: counted as minus · Other currency: counted as the Canadian amount paid · Other currency: waiting for the Canadian amount paid, not counted · Statement: kept on file, not counted |
| Subtotal on the books (CAD) | what the subtotal adds to the books: as printed; minus for a credit note; blank when the receipt has none, for another currency (not known in Canadian dollars), and for one that does not count |
| HST on the books (CAD) | the same, for the HST |
| Total on the books (CAD) | what the receipt adds to the books' total: as printed; minus for a credit note; the Canadian amount paid for another currency; blank for a statement and for one still waiting for its Canadian amount |
| Other charges as printed | deposits, fees, duty and the like, added up, in the receipt's own currency; blank when none |
| Total as printed | the total as the receipt prints it, in its own currency |
| Currency as printed | blank for Canadian dollars, else its code (`USD`) |
| Paid how | Cash, Card, On account, Other; blank when not on the receipt |
| Confirmed by, Confirmed at | the person who put it on the books, and when |
| Reference | the receipt's reference in the app (`pr…`), to find it again |

The sums of the three *on the books* columns are the totals line of *On the
books* for the same range. **Voided and replaced receipts are not rows**: they
are not on the books. With *Add the voided and replaced receipts* they are rows
too, with five more columns: *Status* (On the books, Voided, or Replaced by an
updated invoice), *Voided by*, *Voided at*, *Why voided* and *Replaced by* (the
newer receipt's reference). Their *on the books* columns are blank, so the
totals do not change.

Not in it: the receipt's lines (a later card), the original file, the checks
and what was changed at review, receipts still waiting to be read or confirmed,
the old purchase list.

## Purchases

What the *Purchases* card counts, one row per purchase, for one store and the
days chosen (the card's month by default). Before Dec 10, 2026 the rows come
from the old purchase list; from that day, from receipts on the books, counted
as the books count them. Its sum is the card's total to the cent. The old list
is never in the books file, which is for the bookkeeper: that is why a month
before Dec 10 gave a books file with no rows
([ADR-0047](../adr/0047-purchases-are-read-as-one-per-store-summary.md#changed-dec-11-the-cards-download)).

| Column | What it holds |
|---|---|
| Date | the purchase's date as typed in the old list, or the receipt's own date |
| Store | the store's name as the app calls it (Settings) |
| Supplier | the supplier on the app's list when linked, else as typed or printed |
| Amount (CAD) | as typed in the old list (a refund is minus); for a receipt, its total on the books |
| From | *Old list (no slip)* or *Receipt* |
| Invoice or note | a receipt's invoice number, or the old list's note; blank when none |
| Reference | the old row's (`lp…`) or the receipt's (`pr…`) reference in the app |

Not in it, as the card leaves them out: rows of the old list nobody gave a
store, rows replaced by a later import, old rows dated Dec 10 or later,
receipts dated before Dec 10, statements, voided receipts, and receipts still
waiting for their Canadian amount.

## Pay

One row per thing a payment paid (a worked day, or a bonus), for **everyone**,
by the day it was paid, oldest first. Payments that were undone are included
and marked.

| Column | What it holds |
|---|---|
| Paid on | the day the payment was recorded |
| Person | who was paid |
| Paid for | Worked day, or the bonus's kind (Bonus, Commission, Incentive, Tip, Adjustment, Deduction) |
| Day | the day worked, or the bonus's date |
| Hours | the hours of the day worked; blank for a bonus, and when none were recorded |
| Rate | the rate of that day; blank for a bonus, and when no rate was set |
| Amount | what this payment put against that day or bonus (part of a day can be paid) |
| Method | Cash, Bank, e-Transfer, Other |
| Paid by | who recorded the payment |
| Note | the bonus's reason and any note on the item |
| Voided | Yes when the payment was undone, else No |
| Voided at, Why voided | when it was undone, and the reason given |
| Payment reference | the payment's reference (`P_…`); one payment can be several rows |

The *Amount* of the rows with *Voided* No adds up to the payments History lists
for those days. Not in it: what is still owed (Payroll), commissions proposed
or approved but not paid, the hourly rates on file today.

## Sales by day

One row per close: a till's day as the cashier closed it (the cstore's morning
and evening shifts are two closes, so two rows), oldest first. Both tills, or
the one chosen.

| Column | What it holds |
|---|---|
| Date, Till, Cashier | the day, `cstore` or `vape`, who closed it |
| Cash sales | as entered at the close; blank when nobody entered it; can be negative on the cstore (a lotto payout) |
| Credit, Debit | a till that records cards split: as entered; blank on a till that records one card total |
| Card total | a till that records one card figure: as entered; blank on a split till |
| Misc cash, Misc credit, Misc debit, Misc card | the miscellaneous sales, in the close's own card shape (the other shape's are blank) |
| Total | cash + every card figure + the misc figures: the row's total on the Sales screen |
| Cashback paid | as entered |
| Cash counted, Expected cash, Variance | from the close |
| Variance status | OK, Minor, Investigate, Waiting for validation |
| Close reference | the close's reference (`CST-…`, `VAP-…`) |

The sums of *Total*, *Cash sales*, *Credit*, *Debit*, *Card total* and the misc
columns are the Sales screen's for the same range and till. Not in it: the
till's own figures (*From the till*), the HST, deposits and round-off, the
reconcile against the card terminal, and the staff filter (the file is every
cashier).

## What is recorded

Every file is written in the audit log twice: when it is asked for
(`export.ticket`) and when it is sent (`export.download`), each with who, which
file, the range, the business and the number of rows. Never what was in it.
