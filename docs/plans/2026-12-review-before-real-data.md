# Review before real data (Dec 5, 2026)

Status: **sections A and B are fixed** (Dec 5 and 6, cards R1 to R10 and S1
to S6; what each did, and what was left as found, is in the
[task ledger](2026-11-operations-app-tasks.md)). Section C (after the
switch) is not started. The findings below are as reported, before the
fixes. Six independent reviewers each ran the Operations app locally at
commit `875d25d`, with the same fictional store the hosted staging app
uses, and reported. None changed the code. This page is their findings
combined, with duplicates merged and ranked by what must happen before the
real Sheet data is imported (card P4-04).

| Reviewer | Verdict |
|---|---|
| Security | **Not ready** for real pay and takings on a public address. The server enforces every role (95 calls tried as every role), no injection or script hole found. Sign-in is the weak point |
| Money modules | **Every figure right to the cent**; no double writes under two people at once; backup and restore matched. Not ready for a real day: dates a day early, two things a till cannot do |
| Receipts and assistants | **Not ready**: one way to count an invoice twice; filing by hand is slow. Void, redo, updated invoices, costs and the assistants' tools worked |
| Mobile view | A cashier **can** open and close a till on a 320-wide phone today. Three faults before real data |
| UI design and wording | Nothing blocks real data. **Not yet one app**: old and new screens differ in build, words and confirm steps |
| Functional | **Not one coherent app yet**: a ported Sheet app with about twelve new screens beside it |

Not reviewed by anyone: the payroll admin role (the fictional store has
none), a real phone and iOS Safari, the hosted app itself (CPU limits, real
storage), foreign-currency receipts, the till link, and a real midnight
shift.

## A. Before real data

| # | What | Found by | Size |
|---|---|---|---|
| A1 | **Sign-in can be guessed and can be used to lock staff out.** The lockout is per name only (5 tries an hour), the names are listed to anyone on the sign-in page, and the address is public: about 120 guesses a day per person, enough to break a 4-digit PIN in weeks; and anyone can lock any named person out for an hour, again and again. Needs a limit per address and overall, and a lockout an outsider cannot hold on a person | Security, UI | medium |
| A2 | **A cashier can hand their cash to themselves** (or any colleague): what they are shown as holding drops to $0 and nobody is shown holding it. The old app allows it too (`cash-handling.ts:521`) | Security | small |
| A3 | **A manager sees everyone's pay** on History (`rpcGetPaymentHistory`), though the Staff screen hides pay from managers | Security | small |
| A4 | **The two no-login pages are open to anyone who guesses the address**: a year of takings and who holds how much cash. The old app's address is long and unguessable; the new one is not. *Owner decision:* a secret in the link, or sign-in | Security | small |
| A5 | **Dates show a day early on a phone** (`fmtDate`, `src/Index.html:1435`): a till closed Dec 5 is listed as Dec 4 in recent shifts, the lotto log and the close sheet. The no-login 7-day report files each lotto count under the day before, copied from the old app on purpose (`public-report.ts`) | Money | small |
| A6 | **Nobody can close a till someone else left open.** The server lets a manager or admin; no screen offers it. A cashier who leaves without closing blocks that till for the day | Money | medium |
| A7 | **One person cannot open a second till after closing the first** the same day (`attendance.ts:514`; the old app is the same). *Owner decision:* is working both tills in a day wanted | Money | medium |
| A8 | **A copy of an invoice with the same figures can be confirmed** by an admin with a reason, though the sheet says to set it aside: counted twice on the books and in the cost history (`review.ts:548`) | Receipts | small |
| A9 | **An expired session during a till close is a dead end:** "rpcCloseShift: NOT_LOGGED_IN", every retry fails, and leaving the sheet loses the figures | Mobile | small |
| A10 | **Money is hard to read and sometimes wrong to read:** no thousands separator ($238076.51); the Sales totals are cut off on a phone ("$238076.5…"); a blank amount can show as $0.00 (`money(null)`; cash sales on the Sales day rows) | UI, Mobile, Money | small |
| A11 | **After a till correction, nothing in the app fixes the commission** it says is now stale: "Force re-run" covers last week only and creating a bonus has no screen | Functional | medium |
| A12 | **The close message would still link to the old app's report page** (`public_report_url` is imported as the old address and no guide says to change it) | Functional | small |
| A13 | **The database lets the app's own role rewrite money columns** (payment amounts, handover amounts, cash removed, a person's role). Deletes are refused and the audit log is append-only; receipts are already guarded column by column | Security | medium |

## B. Should, before or soon after

| # | What | Found by | Size |
|---|---|---|---|
| B1 | Reconcile adds two cashiers on one till together (a $12.40 shortage and a $15.00 overage read "+$2.60"), and it ignores the "minor" threshold the close uses (the same −$2.00 is *minor* at close, *investigate* in reconcile). The no-login page lists each re-run as its own row | Money, Functional | medium |
| B2 | Nothing can be exported: no CSV, no payroll report, no file for the bookkeeper. (The QuickBooks layout waits on the bookkeeper; a plain CSV of the books and of payroll does not.) | Functional | medium |
| B3 | On a phone the schedule's name column scrolls away, so rows cannot be matched to people | Mobile | small |
| B4 | The PIN shows in plain digits as it is typed. Tapping outside any form closes it and loses what was typed. In long forms Save is at the end of the scroll | Mobile | small to medium |
| B5 | Paying, undoing a payment and voiding a handover on the older screens are one tap on the browser's own OK box, with no reason asked; newer screens use a confirm sheet with a reason. Four different rules for a void's reason | UI, Functional | medium |
| B6 | Settings: three keys nothing reads, one label that reads as the opposite of what it does (`cstore_card_split`), pairs that must agree with nothing checking, and no warning that messages are on with no token; the cashier is then shown "WhatsApp NOT sent … FAILED not_configured" | Functional, Money | small to medium |
| B7 | An assistant key made for an employee reads every waiting receipt, though that employee sees only their own in the app | Security, Receipts | small |
| B8 | Filing a receipt by hand is slow: a 23-field sheet then the review; the supplier and business are not pre-chosen when they could be; "kind of purchase" is required but only said at the last step; a statement is asked for a reason like a failed receipt; the tax-inside wording misleads; sentences show raw ids; the old purchase list's empty state points at a file in the repository | Receipts | medium |
| B9 | A till correction and a handover for the same cashier at the same moment deadlock (one answers SERVER_ERROR; the data stays right). The schedule-mismatch guard on paying never fires, though the docs say it does | Money | small |
| B10 | Raw codes reach people ("NETWORK_ERROR", JavaScript error text); "Account is inactive" is said before the PIN is checked; a PIN typed into the name box is stored in the audit log | Mobile, Security | small |
| B11 | Docs that are no longer true (about eight statements in the component pages) | Functional, Money | small |

## C. After the switch: making it one app

- **One "fix a past day" place.** Today it is spread over eight screens (till
  correction, missed shift, schedule correction, reconcile again,
  commissions) with notes saying "now go elsewhere".
- **One design:** three button styles, one card, one title and one note in
  place of 21 button classes, 10 card classes, 108 colours and 588 inline
  styles; contrast fixes for the grey text and the green and amber toasts;
  tap targets of 44 px; the More drawer grouped (Money, Pay, People and
  setup).
- **One vocabulary:** Save, Record, Cancel, Close; *Turn off* for
  deactivate, set aside and withdraw; one date form; one spelling of the
  store names; no developer words ("idempotent", `S_002`, key names).
- **Rename History to Payments;** give receipt suppliers their own screen;
  move the business names from Settings to Businesses; approve and pay a
  bonus in one place; fold "Reconcile today" into the automatic one.
- **Hide what is switched off** (till link, assistants) from people who
  cannot act on it; remove six server calls no screen uses.
- **Split the page** once the old app is retired: one 10,800-line, 582 KB
  file serves both apps and is downloaded on every open.
- Schedule: copy last week. Photos over 10 MB. Landscape.

## What held up

The contract is enforced for every call and role; a role change takes effect
on the next call; file uploads are decided by their bytes; planted HTML was
escaped everywhere tried; no secret reached a log. Close arithmetic, lotto,
variance, payments, raises and commissions were right to the cent;
simultaneous writes were refused cleanly; corrections keep before and
after; "not verified" and "no rate set" are shown, not zero. A nightly copy
restored to an empty database matched all 33 tables. No screen scrolls
sideways at any phone width; the open and close sheets are short with the
right keyboards.

## Questions only the owner can answer

1. The no-login report pages: a secret link, or sign-in? (A4)
2. Should one person be able to work both tills in a day? (A7)
3. May a cashier hand cash to anyone, or only to named people such as the
   cash manager? (A2)
4. The database is in `us-west-2`; the store is in Toronto. Keep, or make a
   new project in Canada before real data?
5. Cloudflare's paid plan (US$5 a month) if sign-in or the nightly copy
   exceeds the free plan's limit, and to run staging and production together.
6. Is the nightly Google Sheet copy still wanted, or is a CSV export enough?

Answered on Dec 5: (1) a secret link, sent in the WhatsApp message; (2) yes;
(3) to anyone but themselves; (4) the region does not matter, keep it.
Questions 5 and 6 are open.
