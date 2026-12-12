# 0043. Exports are plain CSV, made by the server and fetched once with a ticket

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [receipts](../components/receipts.md), [payroll](../components/payroll.md), [sales dashboard](../components/sales-dashboard.md)

## Context

The review before real data (item B2), from the functional reviewer: *"Bookkeeper's
month end: no export or download anywhere (no CSV, no QuickBooks file, no payroll
report)."* The QuickBooks layout waits on the bookkeeper's answers. A plain file
of what three screens already show does not: the books (Receipts, *On the
books*), pay (History) and each day's sales (Sales).

Three things made this more than a button:

- **Pay leaves the app in a file.** Only an admin or a payroll admin may see
  everyone's pay (card R2's one rule, `viewerCanSeePay`: see
  [payroll](../components/payroll.md)); a file must not widen that, and a file,
  once out, cannot be taken back.
- **A spreadsheet runs formulas.** A supplier name, a bonus reason or a note is
  typed by a person or read from a document; `=HYPERLINK(...)` or `@SUM(...)` in
  a cell is code to the bookkeeper's spreadsheet.
- **The page signs in with a token held by the page**, sent as a header on every
  call ([ADR-0034](0034-sign-in-limits-and-known-devices.md)); a plain link to a
  file cannot carry a header, and a token in a URL ends up in history, logs and
  screenshots. The receipt originals' route already refuses a token in the URL
  ([ADR-0026](0026-receipt-originals-are-kept-as-received.md)).

## Decision

**One function writes every file as plain CSV; the server makes the file; the
browser fetches it once, with a single-use ticket made by a signed-in call.**

1. **Three files, Operations app only**, each offered by a button on the screen
   that already shows its rows, for a range of days (at most 370, both ends
   counted) and, where the screen has it, a business: the books of one business
   (*with voided and replaced* adds those receipts, with a status), pay for
   everyone (admin and payroll admin only), sales by day (one row per close).
   Column by column in [the owner's guide](../guides/exports.md).
2. **The file's figures are the screen's.** The books are read through the same
   rule the totals use (`BOOKS_JOIN_SQL`); a sales row's total is
   `sales.totalForRow`; pay is the payment items. The tests prove each file's
   sums equal the screen's for the same range, to the cent.
3. **The CSV** (`ops/src/exports/csv.ts`, one function, tested as a table):
   UTF-8 with a BOM, CRLF, RFC 4180 quoting, a header in plain English, dates
   `YYYY-MM-DD`, times `YYYY-MM-DD HH:MM` in Toronto, money as plain numbers with
   two decimals (no sign of currency, no separator), a blank as a blank (never
   0: [ADR-0004](0004-blank-is-not-zero.md)). Every column has a type and a
   cell is written by its column's type: a **text** cell that begins with `=`,
   `+`, `-`, `@`, a tab or a CR gets an apostrophe in front (OWASP's defence
   against CSV injection); a negative **number** stays a number. A value that is
   not its column's type is refused, never written as something else.
4. **How the file is fetched.** `rpcStartExport` (a signed-in call: who may make
   this file, the range, the row count) makes a ticket: 32 random bytes,
   answered once. The page then submits a hidden form,
   `POST /files/export/<file>`, with the ticket and its session token in the
   **body**. The route refuses a request from another site (the page is served
   with `Referrer-Policy: no-referrer`, under which a browser sends a form's
   POST with `Origin: null`; so an Origin must be the app's own, or `null` with
   `Sec-Fetch-Site: same-origin`, and Fetch Metadata, when sent, must say
   `same-origin`), resolves the session as the router does, and takes the ticket only when it is the same person's, for the file in
   the path, unused, and under two minutes old; the person's role is checked
   again. The answer is `text/csv` with `Content-Disposition: attachment` and a
   plain name (`books-cstore-2026-11-01-2026-11-30.csv`), `no-store`, `nosniff`
   and the headers every answer carries. Because it is an attachment the page
   stays where it is and the browser saves the file or offers to share it.
5. **The ticket lives in the audit log.** Its SHA-256 is the target of two rows:
   `export.ticket` (who asked, when, the exact export, the rows then) and
   `export.download` (who, the exact export, the rows sent). Single use is "no
   `export.download` row names it", checked under an advisory lock on the hash,
   so two presentations at once give one file. The audit log is append-only for
   the app ([ADR-0014](0014-append-only-audit-log.md)), so a ticket's rows can
   never be changed. This is also decision 6's audit: who, which file, the
   range, the business and the number of rows, never the contents.
6. **Limits.** At most 20,000 rows: more is refused in words by the call and by
   the route, never a cut file. The rows are read in one read-only transaction
   at one snapshot, one statement per file; the download is recorded in a second
   transaction, and the file is sent only after that commits, so no file leaves
   unaudited.

## Consequences

- **Round trips.** The call: the router's fixed part, then two statements (the
  count, the audit row). The download: the session (as the receipt routes
  resolve it), then a read-only transaction of five (begin, the ticket, the
  settings, the rows, commit) and a write of five (begin, the lock, the check,
  the audit row, commit).
- **Size.** On the fictional store (`scripts/docs/fixtures.js`): sales by day
  is 360 rows and 44 KB for 120 days, so about 1,100 rows and 135 KB for a
  year; pay is 332 rows and 37 KB for 120 days, about 115 KB a year; the books,
  at 60 receipts a month, about 720 rows and 180 KB. All far under the limit;
  the 20,000 rows is several years of either.
- **On an iPhone** (not tried on one; from what each browser documents): Safari
  (iOS 13 and later) answers an attachment with its *Download* prompt and puts
  the file in *Files → Downloads*, from where it opens in Numbers or shares;
  Chrome on iOS shows a bar with *Open in…*, the share sheet. Neither leaves the
  app's page. An answer that is not a file (a used ticket, a role changed) is
  shown as a page of plain words; *Back* returns to the app, still signed in.
- **The session token travels in a form body** to the app's own origin. It is
  not in a URL, history, or a log line; a page elsewhere cannot submit the form
  (Origin and Fetch Metadata are checked) and does not know the token.
- **An `export.ticket` row with no `export.download`** is a file asked for and
  never fetched (closed, offline, or refused). The audit screen shows both.

## Alternatives rejected

- **A file built in the page** (a `Blob` or `data:` URL from the screen's
  rows): the page holds only a page of rows; the server would have to send
  everything anyway; iOS Safari's handling of `blob:` downloads has changed from
  version to version; and every rule about a cell would live in two places.
- **A link with the ticket in the URL and no session** (`GET
  /files/export/<ticket>`): the ticket alone would be the credential, so a
  ticket that leaked, or one for someone else, would work. Binding it to the
  person needs the session, and the session never goes in a URL.
- **A table of tickets** (a migration, an UPDATE grant, a line in the nightly
  copy's exclusions): the audit log already records who asked for what and
  when, append-only; two rows per export say everything a table would.
- **Fetching with the session header and saving with a `download` link**: the
  same as a file built in the page, once the bytes are in the page.
- **Cutting the file at the limit**: a file that silently ends is a set of books
  that silently does not add up.
- **QuickBooks or another accounting layout**: waits on the bookkeeper's
  answers; a later card. So do receipt lines, attendance and scheduled emails.

## Changed (Dec 11): a fourth file

`purchases`, made from the *Purchases* card, through the same tickets, limits
and audit ([ADR-0047](0047-purchases-are-read-as-one-per-store-summary.md#changed-dec-11-the-cards-download)).


## Changed (Dec 12): the page fetches the file

The hidden form put the file in the app's place. On the owner's iPhone, in the
app added to the home screen, that left a preview of the CSV with no way back
into the app. The page now POSTs the same ticket and token in the body with
`fetch` and keeps the answer:

- **On a phone** (a touch screen that can share files) a sheet says the file
  is ready, and its button opens the phone's own share sheet (Save to Files,
  Numbers, Excel). Sharing needs a fresh tap, so it is a button, not automatic.
- **Elsewhere** the browser saves it through a `download` link to the
  fetched bytes.
- **A refusal** (used or expired ticket, ended session, the role) is the
  server's words in the sheet, not a page of text in the app's place.

The alternative rejected above is taken in part: the file is still made only by
the server, with one ticket, one download recorded, the same limits and the
same headers. The token still travels only in a POST body to the app's own
origin. The page never builds a file; it hands the server's bytes to the phone
or the browser.
