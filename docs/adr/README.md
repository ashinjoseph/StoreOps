# Architecture decision records

An ADR records **one decision**: the situation that forced it, what was chosen,
what was given up, and what was rejected. They exist so that someone reading
the code a year from now (a new developer, a reviewer, an interviewer) can tell
a deliberate trade-off from an accident, and doesn't undo the first by
mistake.

Most of these were written after the fact, from the changelog, the pull
requests and the code. Their dates are when the decision took effect.

## Index

| # | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-apps-script-and-sheets-as-the-platform.md) | Apps Script and a Google Sheet as the platform | Accepted | 2026-05 |
| [0002](0002-pin-login-with-server-side-sessions.md) | PIN login with server-side sessions | Accepted | 2026-05 |
| [0003](0003-public-pages-inline-their-data.md) | Public pages inline their data; no public RPC | Accepted | 2026-08 |
| [0004](0004-blank-is-not-zero.md) | Blank is not zero | Accepted | 2026-09 |
| [0005](0005-card-shapes-are-mutually-exclusive-columns.md) | Card shapes are mutually exclusive columns; schema changes append | Accepted | 2026-09 |
| [0006](0006-lotto-payouts-are-netted-into-cash-sales.md) | Lotto payouts are netted into cash sales | Accepted | 2026-08 |
| [0007](0007-message-shape-follows-the-template.md) | A message's shape follows its template, and a failed send says why | Accepted | 2026-09 |
| [0008](0008-lotto-reserve-is-derived-from-two-counts.md) | What the lotto pot fed the drawer is derived from two counts | Accepted | 2026-08 |
| [0009](0009-staging-imports-are-header-driven.md) | Staging imports are header-driven and refuse a stale header | Accepted | 2026-09 |
| [0010](0010-bulk-import-reads-once-writes-once.md) | Bulk work reads once and writes once | Accepted | 2026-08 |
| [0011](0011-commissions-are-proposed-then-approved.md) | Commissions are proposed, then approved by a person | Accepted | 2026-05 |
| [0012](0012-product-core-plus-per-type-detail.md) | Product core plus per-type detail tables | Accepted | 2026-08 |
| [0013](0013-fixed-amount-rules-record-their-source-rule.md) | Every bonus records the rule that produced it | Accepted | 2026-09 |
| [0014](0014-append-only-audit-log.md) | An append-only audit log; void, never delete | Accepted | 2026-05 |
| [0015](0015-needs-detail-is-a-stored-flag.md) | "Needs detail" is a stored flag, enforced on the server | Accepted | 2026-09 |
| [0016](0016-per-execution-caches-for-read-paths.md) | Per-execution caches on read paths, busted by writes | Accepted | 2026-08 |
| [0017](0017-tests-run-the-real-source.md) | Tests run the real source, and every assertion is seen failing | Accepted | 2026-09 |
| [0018](0018-docs-are-generated-from-the-running-code.md) | Screenshots and schema docs are generated from the running code | Accepted | 2026-10 |
| [0019](0019-agent-facing-docs.md) | AGENTS.md is the agents' entry point; their maps are generated | Accepted | 2026-10 |
| [0020](0020-operations-moves-off-sheets.md) | Operations moves to its own app and database | Proposed | 2026-11 |
| [0021](0021-till-figures-come-through-an-api.md) | Till figures come through an API, and Operations keeps its own snapshot | Proposed | 2026-11 |
| [0022](0022-llm-calls-go-to-the-free-model-first.md) | LLM calls go to the free model first, with Claude behind a flag | Proposed | 2026-11 |
| [0023](0023-the-operations-app-has-rpcs-and-screens-of-its-own.md) | The Operations app has RPCs and screens of its own, listed apart and hidden in Apps Script | Accepted | 2026-11 |
| [0024](0024-the-till-is-read-through-one-client.md) | The till is read through one client that never throws, and ships switched off | Accepted | 2026-11 |
| [0025](0025-assistants-come-in-through-mcp-and-only-propose.md) | Assistants come in through MCP, with a key per person, and only propose | Accepted | 2026-11 |
| [0026](0026-receipt-originals-are-kept-as-received.md) | Receipt originals are kept as received, and served back only to a signed-in session | Accepted | 2026-11 |
| [0027](0027-the-app-decides-the-business-and-checks-the-arithmetic.md) | A reader reports what is printed; the app decides the business and checks the arithmetic | Accepted | 2026-11 |
| [0028](0028-the-app-makes-its-own-nightly-copy.md) | The app makes its own nightly copy of every table, and a restore tool proves it | Accepted | 2026-11 |
| [0029](0029-a-confirmed-receipt-is-final-and-a-mistake-is-voided.md) | A confirmed receipt is final; a mistake is voided and done again | Accepted | 2026-11 |
| [0030](0030-an-item-is-a-suppliers-own-line.md) | An item is a supplier's own line; a cost is kept only when known exactly; a rise is a flag for a person | Accepted | 2026-11 |
| [0031](0031-a-day-with-no-rate-is-not-a-day-at-zero.md) | A day worked with no pay rate is "no rate set", not a day at $0 | Accepted | 2026-11 |
| [0032](0032-one-receipt-form-for-every-kind.md) | One receipt form for every kind of document: optional facts and checks that adapt; one rule of what counts | Accepted | 2026-11 |
| [0033](0033-an-updated-invoice-replaces-the-one-it-updates.md) | An updated invoice replaces the one it updates, in one step: the old one voided and set aside, the update confirmed | Accepted | 2026-11 |
| [0034](0034-sign-in-limits-and-known-devices.md) | Sign-in limits per name, per address and overall; known phones are never locked out | Accepted | 2026-12 |
| [0035](0035-the-report-pages-need-a-secret-in-the-link.md) | The report pages need a secret in the link: closed by default, one button makes a new link, a message carries only this app's | Accepted | 2026-12 |
| [0036](0036-closing-someone-elses-till-is-its-own-call-with-a-reason.md) | Closing someone else's till is its own call, `rpcCloseTillFor`: a manager or admin, a reason of 3 to 300 characters, the till and its cash stay the cashier's; `rpcCloseShift` is unchanged | Accepted | 2026-12 |
| [0037](0037-a-day-can-reopen-and-a-manager-can-correct-it.md) | A worked day reopens when a till opens again (a gap over 30 minutes is not worked), and a manager can correct an employee's day | Accepted | 2026-12 |
| [0038](0038-a-recalculated-week-replaces-proposals-and-adjusts-what-was-paid.md) | A recalculated commission week replaces its proposals and proposes the difference on what was paid; nothing is edited, deleted or taken back | Accepted | 2026-12 |
| [0039](0039-the-app-role-may-update-only-the-columns-it-updates.md) | The app's database role may update only the columns the app's code updates; amounts, people and days of money records are refused by the database | Accepted | 2026-12 |
| [0040](0040-a-tap-is-answered-by-the-page-before-the-server.md) | A tap is answered by the page before the server, and the Worker runs next to its database | Accepted | 2026-12 |
| [0041](0041-reconcile-reports-each-cashier-and-uses-the-closes-thresholds.md) | Reconcile reports each cashier, by the close's own thresholds: a till's status is the worst of its cashiers', minor is a status, the message keeps its parameter count, the no-login page shows a day's latest result once | Accepted | 2026-12 |
| [0042](0042-an-assistants-key-sees-what-its-person-sees.md) | An assistant's key sees what its person sees in the app, by the person's role at each call; someone else's receipt answers as one that does not exist | Accepted | 2026-12 |
| [0043](0043-exports-are-plain-csv-through-single-use-tickets.md) | Exports are plain CSV made by the server, fetched once with a ticket bound to the person and the export; no cell can run as a formula; every download audited | Accepted | 2026-12 |
| [0044](0044-the-old-app-is-frozen-by-one-setting.md) | The old app is frozen by one setting (`app_read_only`), every write call refused first with one sentence, no message or Monday run, proved by a snapshot of every tab after every call | Accepted | 2026-12 |
| [0045](0045-the-database-says-which-environment-it-is.md) | The database says which environment it is (staging, production or local), written only by the owner role; workflows, the seed and every scheduled job check it before acting; production deploys from main only, with its own secrets | Accepted | 2026-12 |
| [0046](0046-hours-from-tills-stop-at-the-days-midnight.md) | Hours counted from tills stop at the end of the day's own Toronto date (each till stretch clipped, the day's end no later); `actual_end` is that midnight; the till still needs a person's count; a typed correction is not capped; nothing stored rewritten | Accepted | 2026-12 |
| [0047](0047-purchases-are-read-as-one-per-store-summary.md) | Purchases are read as one per-store summary: the old list before Dec 10, 2026, confirmed receipts from it (by the books' rule), never stored together; what either leaves out is counted and said | Accepted | 2026-12 |
| [0048](0048-a-slip-typed-and-confirmed-in-one-step.md) | A slip typed and confirmed in one step (`rpcQuickPurchase`): the long path's three steps in one transaction; the person's choice of store decides on this path only (the exception to ADR-0027 point 2); a failed check stops it with nothing written, a reason lets it on; a photo is required | Accepted | 2026-12 |
| [0049](0049-a-product-groups-supplier-items.md) | A product groups supplier items, with the units in each pack; the benchmark and the verdict are per unit, against the last price paid (median and best ride along); links are replaced, never changed; an assistant proposes a link and a person approves it | Accepted | 2026-12 |
| [0050](0050-pdf-pages-are-drawn-by-the-page.md) | A PDF original's pages are drawn by the page, with pdf.js from the app's own files; anything that fails puts the browser's frame back | Accepted | 2026-12 |
| [0051](0051-the-vape-close-reads-the-tills-own-close.md) | The vape close reads the till's own close: the cash is counted once, on the till; one tap records the till's figures to the cent; anything else is typed by hand | Accepted | 2026-12 |
| [0052](0052-deliveries-are-copied-planned-by-an-assistant-and-approved.md) | Deliveries are copied in from the website, planned by an assistant and approved by the driver, a manager or an admin; customer details wiped 7 days after; Delivered needs the ID check | Superseded in part by 0056 | 2026-12 |
| [0053](0053-access-is-ticked-per-person-and-the-role-is-a-label.md) | Access is ticked per person (twenty abilities, rows never deleted, rails); the role is a label; the router, every inside check and assistant keys ask the ticks | Accepted |
| [0054](0054-setup-is-a-screen-of-its-own.md) | Setup is a screen of its own: the screens opened once in a while leave More for one Setup row; Report link, History in My Pay, Back to Setup | Accepted |
| [0055](0055-whatsapp-delivery-is-reported-by-meta.md) | What became of a WhatsApp message is Meta's report, kept by message (webhook, signed); a day's close message can be sent again, with a reason | Accepted |
| [0056](0056-deliveries-are-read-and-marked-not-planned.md) | Deliveries are read and marked, not planned: no assistant route, no customer names or phones, no ID tick (the till side's answer, Dec 15) | Superseded in part by 0057 | 2026-12 |
| [0057](0057-delivery-plans-and-marks-go-to-the-till.md) | Deliveries are worked in Operations: marks and plans are sent to the till, which emails the customer; AI route planning with a planning-only key and the driver's approval; Delivered means ID checked (contract 1.3.0, Dec 29) | Accepted | 2026-12 |

## When to write one

Write an ADR in the same pull request as the change when the change:

- picks between two or more reasonable designs;
- accepts a known cost (a number that will look wrong, a check that no
  longer runs);
- adds or repurposes a column, a sheet, a config key or an integration;
- would look like a mistake to someone who didn't see the discussion.

A bug fix doesn't need one, unless the fix *is* a rule others must follow
from now on (0004 began as a bug fix).

## How

1. Copy [_template.md](_template.md) to `NNNN-short-title-in-kebab-case.md`,
   using the next number.
2. Fill in Context, Decision, Consequences and Alternatives. Short is fine;
   being specific matters more than length.
3. Add it to the index above. The docs guard fails the build if an ADR file is
   missing from the index.
4. Link it from the component pages it affects.

ADRs are **not edited to change the decision**. If a decision is reversed,
write a new ADR, set the old one's status to `Superseded by NNNN`, and leave
its text as it was.
