# UI review handover: what the six reviewers recommended, as cards

> Written Dec 11, 2026, at c2aedbb, for the owner and for the session that will brief one builder per card. The reviewers' own notes are in [2026-12-ui-review-findings.md](2026-12-ui-review-findings.md); their mock-ups are in [2026-12-ui-review/mockups](2026-12-ui-review/mockups/). Nothing in this plan is built yet, and nothing is built until the owner picks.

## 1. For the owner, in one screen

**What this is.** On Dec 11 six reviewers used the app on a phone with an invented store and said what is slow or confusing. You were shown their ideas lettered A to L. This page turns each letter into build steps, so whoever builds it next starts without this conversation.

**What would change, if you pick it.** You would open the app on a **Today** screen that says what needs you (a till still open, cash not handed over, pay owed, commissions waiting). **Purchases** would show what each store spent this month, with whom, against last month, using the old list you loaded; adding a slip would take about 5 taps instead of 22. The **More** menu would be in groups with plain names, and the phone's Back button would stay in the app. **Settings** would start with what needs fixing, each with its button. Cashiers would get a **check before a close is saved**, which catches a slipped digit. Staff keep every screen they use today; names change, and the old name shows in brackets for a month.

**Suggested order** (section 11): Purchases first (A, B), then Today and the More menu (E, F), then Settings and Staff (G), then the till day (H, and the small parts of I and J), then the money screens (K) if you want them. The small fixes (L) go with whichever build touches the same screen.

**What we need from you:**

1. **Your picks**, by letter (for example "A, B, E, F, G, H, L").
2. **The privacy question first:** the no-login 7-day report page shows each person's name and how much shop cash they hold. Anyone with the link can read it. Should it show figures only? (The plan assumes yes, figures only.)
3. **The other questions** in section 9: each takes one word, and each has a default we use if you skip it.
4. **After each build goes live, try it on your iPhone** (section 11 lists what to try). Nobody has tested on a real iPhone; there is no test copy of the app online any more, so your phone check is on the live app.
5. **Approve each production run in GitHub**, as now. Related fixes ship together, as you asked.

## 2. Where things stand at handover

- **The live app** is the Operations app (`ops/`), since the evening of Dec 10. The old Apps Script app is frozen read-only but is still served from the same page, `src/Index.html`, and every merge to `main` that changes `src/` still pushes it (`.github/workflows/deploy.yml`). That is why every change here must leave the Apps Script page exactly as it is.
- **`main`** is at 21fad23 with cards K7, K8 and K9. The owner approved its production run on Dec 11 and it finished green (the app answered healthy), so K6 to K9 are all live. The working branch (`claude/branch-divergence-merge-analysis-p4lsfm`) is at c2aedbb (docs on top of 21fad23).
- **There is no hosted staging.** It was retired at the switch (ledger, "The switch"). A builder sees the page on a local database; the owner sees it only after a production run.
- **Checks at c2aedbb:** root suites 6,443 assertions in 66 suites, all green (run while writing this). At K9's landing: ops tests 7,489 passed and 1 skipped in 125 files; parity 1020 passed, 0 failed; docs guard 485.

**What the reviewers measured** (their numbers, against 41e70e4, in Chromium at 390 wide; not re-measured here):

| Job | Today |
|---|---|
| File one $82.14 slip (admin) | 22 taps, 6 sheets, about 35 characters |
| Type an 8-line invoice PDF (manager) | about 75 fields; the sheet is 4,968 px (6 screens) |
| Month end per store, with whom, against last month | about 24 taps and 80 characters; "with whom" not answered on any screen |
| Open the old purchase list | one tap, then 9,600 px (12 screens): 39 spelling cards, then 300 rows |
| Get a first "last price paid" from Costs | one receipt with lines: about 41 taps and 20 fields |
| Settings | about 6,400 px (nine phone screens), 42 settings in code names; the report link is group 9 of 11, at 4,485 px |
| Report link made | its "shown once" links landed off screen in 4 of 6 tries |
| Learn what needs the owner today | 5 screens and about nine taps (reviewer 5's summary; their table says ~10 taps) |
| A new owner finding ten things by the labels alone | four yes, three partly, three no |
| Approve 7 proposed commissions | 14 taps |
| Pay three people with bonuses | about 20 taps |
| A count typed with one digit too many | closes at +$11,205.00 on one tap, no pause |
| A $4.50 short close | ends in a 3-second toast and an amber pill |
| Schedule three people for a week | about 90 actions |
| Fix a wrong close (manager) | Sales, scroll about 2,200 px, Correct this till |
| Yesterday's takings (manager, admin) | the last bar of a chart about 2,700 px down Sales |

**Already done since the review (do not plan again):**

| Reviewer item | Done by | What is true at c2aedbb |
|---|---|---|
| Keep the draft / Set aside sends the browser out of the app (reviewers 1, 2) | K8 (aefde5d) | One history entry under any open sheet (`sheetPushHistory_`, `sheetDropHistory_` in `src/Index.html`); suite `ui-sheet-history`. Not tried on a real iPhone. |
| Schedule: free-text times, "Saved" when nothing was saved, a blank Save cancelling a shift, a replace losing the shift (reviewer 4) | K7 (3d71820) | Time pickers, `scheduleTime_`, `scheduleSaveCheck_`, `scheduleSaveHandler_`; one `rpcScheduleShift` call changes a shift in place. |
| Schedule unreadable on a phone | K6 (41e70e4) | Whole days, opens on today. |
| A till left open overnight | K9 (21fad23, [ADR-0046](../adr/0046-hours-from-tills-stop-at-the-days-midnight.md)) | Paid hours stop at the day's midnight; My Shift says "Open since …. Paid hours stopped at midnight. Count the cash and close it." |

**Still open from reviewer 4's Schedule list:** copy last week (card UI-I1), give a future shift (UI-I2), the till on a shift (section 10), "Status: in_progress" and "use admin tools" in the cell sheet (L-D).

## 3. How to work this plan

**Who does what** (`CLAUDE.md`, "Who does the work"). When the session's model is Fable, it orchestrates: it reads the owner's picks, writes one brief per card from this plan and the common brief, hands the card to a sub-agent on the model the tier below names, reviews what comes back, lands it and reports to the owner. Each sub-agent works in its own git worktree and makes one commit. The orchestrator does the review, merge conflicts, small fixes found in review, the ledger, and anything too small to brief.

**Card names.** The ledger already has cards K1 to K9 and R1 to R10. To keep the owner's letters and avoid a clash, every card here is named `UI-` plus the letter and a number: UI-A1, UI-K2, and so on. The small fixes are groups L-R, L-C, L-A, L-D, L-M and L-N.

**Tiers** ([migration plan, section 5](2026-11-operations-app-migration.md#5-how-the-work-is-run)): T1 mechanical, one right answer, a small model (Haiku class); T2 a module with rules and an oracle, a mid model (Sonnet class); T3 money, security, contracts, or nothing to check against, a large model (Opus class). A card marked money or security gets a T3 review of its diff whatever wrote it.

**The landing routine**, per card: read the diff against the card; rebase or merge onto the working branch; run every check again on the combined branch (`npm --prefix ops run typecheck`, `npm --prefix ops test` with a local database, `npm --prefix ops run parity`, `npm test` under `TZ=UTC` and `TZ=America/Toronto`, `npm run docs:generate` then `npm run docs:check`); look at the builder's screenshots at 390 and 320 wide; check the docs (component page, History, CHANGELOG at the end, ADR index and counts); write the ledger entry (what changed in the owner's words, the checks with their numbers); push the working branch; when a wave is complete, tell the owner what to try, and merge to `main` only on the owner's word. The owner approves the production run in GitHub.

**Which cards can run at the same time.** Almost every card edits `src/Index.html` (12,803 lines at c2aedbb). Two builders may run together only when their regions below do not overlap. The shared functions (`switchTab`, `tabLoaders_`, `MORE_ITEMS`, `renderMoreTab`, `moreBack`, `enterApp`, `prefetchTabs`, `setupRoleVisibility`, the bottom-bar markup near line 1560, `fmtDate`, `fmtTime`, `money`, `toast`) belong to one card at a time.

| Card | Regions and functions of `src/Index.html` | Server files |
|---|---|---|
| UI-A1 | none | new `ops/src/receipts/summary.ts` (name free), `ops/src/rpc/handlers/receipts.ts`, `ops/src/rpc/registry.ts`, `ops/contracts/rpc-ops.json` |
| UI-A2 | Receipts region (`loadReceiptsTab`, `renderReceiptsTab`, new summary renderers); reuses `salesSegButtons_` | none |
| UI-B1 | none | `ops/src/receipts/` (new quick path over `drafts.writeReading`, `review.confirm`), handlers, registry, rpc-ops.json |
| UI-B2 | Receipts region (`receiptAddHTML_`, `receiptPickHTML_`, `wireReceiptAdd_`, `submitReceipt_`) | none |
| UI-C1 | none | `ops/src/receipts/` (new list read), handlers, registry, rpc-ops.json |
| UI-C2, UI-C3 | Receipts region (`renderReceiptsTab`, `receiptBooksHTML_`, `legacyHTML_`, `receiptEmailsHTML_`, `receiptRowHTML_`) | none (C3 reuses `rpcConfirmReceipt`) |
| UI-C4 | `openReceiptDraftEntry_`, `drawReceiptReview_`, `showReceiptReviewOriginal_` | none |
| UI-D1 to D3 | Costs region (`loadCostsTab` to `askCostReason_`), `receiptDraftLineHTML_` (D3) | `ops/src/receipts/costs.ts`; D2 a migration |
| UI-E1 | new Today view; `switchTab`, `tabLoaders_`, `setupRoleVisibility`, `enterApp`, bottom-bar markup | none |
| UI-E2, UI-E3 | `renderShiftTab` (below the till cards) | none |
| UI-F1 | `MORE_ITEMS`, `moreItemsFor_`, `renderMoreTab`, `moreBack`, the `titles` map in `switchTab` | `ops/tools/build-ui.mjs` only if its `MORE_ITEMS` rules must change |
| UI-F2 | `switchTab`, `enterApp`, `moreBack`, the popstate listener beside K8's sheet code | none |
| UI-F3 | new helpers near `fmtDate`; call sites everywhere | none |
| UI-F4 | `renderMyPayTab`, `renderHistoryTab` | none |
| UI-G1 | Settings region (`loadSettingsTab` to `openSettingSheet`) | `ops/src/modules/settings.ts` (a `fix` on each warning) |
| UI-G2 | `reportLinkHTML_`, `confirmReportLink_` | none |
| UI-G3 | Staff region (`staffRowHTML_`, `staffSheetHTML_`, `openStaffSheet_`, `staffAllowSignIn_`) | `ops/src/modules/staff-admin.ts` |
| UI-G4 | Audit log region (`auditWords_` to `loadOlderAudit_`) | none |
| UI-H1 | `closeShiftForm` (its submit handler and `recalcClose`) | none |
| UI-I1, UI-I2 | Schedule region (`renderScheduleTab`, `scheduleCellOffers_`, `openGiveShift_`) | I1 new call; I2 `ops/src/modules/attendance-corrections.ts` (`give`) |
| UI-J1 | Cash Handling region (`renderCashTab`, `openHandoverSheet`) | none |
| UI-K1 | Commissions region (`renderCommissionsTab`, `askApproveCommission_`) | none |
| UI-K2 | Reconcile region (`renderReconPanel`, `reconGroupDetail_`, `renderWhatsAppCheck_`) | none |
| UI-K3 | Sales functions (`renderSalesScaffold`, `renderSalesInsights`, `renderSalesBody`) | none |
| UI-K4 | Payroll region (`renderPayrollTab`, `renderPayShiftsForm`, `askPayShifts_`) | none |
| UI-L1 | none | `ops/src/modules/public-report.ts`, `ops/parity/deliberate.ts` |

So, for example: UI-A1, UI-B1 and UI-C1 (server only) can run with any page card; UI-G1, UI-G3, UI-G4 and UI-H1 can run together; UI-E1 and UI-F2 cannot (both own `switchTab`); UI-F3 runs alone and last.

**Grouping into production deploys.** The owner prefers related fixes in one build. Section 11 groups the cards into waves; each wave is merged to `main` once, after every card in it has landed on the working branch, so it is one production run and one phone check.

## 4. The fixed rules a UI card must keep

| Rule | Where it is enforced |
|---|---|
| **Operations app only.** Every script change is behind `isOpsApp_()` (`src/Index.html`); every new style is under `html.ops-app`. Inside Apps Script the page renders and behaves byte for byte as at c2aedbb. | A frozen copy of each function the card changes, under `tests/suites/_lib/` (named `<thing>-before-<card>.txt`, as `schedule-save-before-k7.txt`), and a suite that runs both. `deploy.yml` pushes `src/` to Apps Script on every `main` merge. |
| **The two public templates** (`src/Public.html`, `src/PublicSales.html`) are served by both apps. No card here changes them (UI-L1 changes only what the Operations app puts in the page). | `template-guard`, `public-render`, `ops-ui-build` |
| **The page build.** `ops/tools/build-ui.mjs` removes the shopping, suppliers and products entries from `MORE_ITEMS` by matching single-line entries, and removes two warm-up lines of `prefetchTabs` by their exact shape. Keep both shapes, or change the build and its suite in the same card. | `ops-ui-build` |
| **Parity.** `ops/parity/` runs 1,020 cases against the old app; a deliberate difference is one named rule in `ops/parity/deliberate.ts` (today `REPORT_LINK_RULE`, `PAY_RULE`, `SELF_HANDOVER_RULE`, `MIDNIGHT_CAP_RULE`). Changing the words of a ported call (`rpcCheckWhatsApp`, `rpcLogin`'s "Invalid name or code") is a parity difference: do it on the page instead. | `npm --prefix ops run parity` |
| **Contracts.** `ops/contracts/rpc.json` is generated from the old app and frozen. A new call is a hand-written entry in `ops/contracts/rpc-ops.json` with its roles, a handler registered in `ops/src/rpc/registry.ts`, and a place in `ops/test/app-role-writes.test.ts` (WRITES, READ or COVERED). Role from the session only. | `rpc-contract.test.ts`, `app-role-writes.test.ts` |
| **Round trips.** Do not add a statement to every call or to sign-in. Today's and any new screen's reads load after sign-in, each on its own. | `ops/test/rpc-round-trips.test.ts` |
| **Update grants.** A new UPDATE or column needs a migration (next free number: 0027) and an entry in `ops/src/db/app-updates.json`; an INSERT or UPDATE of `ops.staff` calls `actAs` first. | `app-update-grants.test.ts`, `staff-change-log.test.ts` |
| **Blank is not zero** ([ADR-0004](../adr/0004-blank-is-not-zero.md)): "not recorded", never "$0.00". | the card's tests |
| `esc()` on every interpolated string, `money()` for amounts, no new `<?` anywhere. | `syntax`, `template-guard` |
| **Toronto dates:** today is `torontoToday_()`; a `YYYY-MM-DD` goes through `dayDate_`/`fmtDate`, never `new Date(text)`. | `ui-dates` |
| **A manager sees no one else's pay and no commissions** (`viewerCanSeePay`, `PAY_VIEWER_ROLES` = admin, payroll_admin, in `ops/src/auth/roles.ts`; `opsRoles` on the commissions entry of `MORE_ITEMS`). | server tests per module; the card's page tests |
| **Report pages need the secret link** ([ADR-0035](../adr/0035-the-report-pages-need-a-secret-in-the-link.md)); a link with its key is never stored in browser storage or logged. | `review-r2.test.ts`, `ui-review-r2` |
| **Suites that pin today's layout and wording** will need changing; name each in the card and say why. | listed per card below |
| **Screenshots.** `scripts/docs/screens.js` photographs the Apps Script page only; no card here should change any of them. A changed docs screenshot means Apps Script changed: a bug. The builder's own Playwright screenshots of the Operations app go in the report, not in `docs/images/`. | `docs-guard` |
| **Docs in the same change:** the component page (rules, Tests table, History), `CHANGELOG.md` (one entry at the end), a new suite in `tests/suites/README.md`, an ADR where the card says, with the counts in `README.md`, `docs/README.md` and `docs/showcase.md` raised. Next free ADR number: 0047 (the orchestrator assigns numbers at landing when cards run in parallel). | `docs-guard`; [docs-process](../guides/docs-process.md) |
| **Fictional data only** in tests, fixtures and screenshots. | review |

## 5. The cards, A to L

Each card lists what it needs from the common brief (the local database, the browser run, "Done when"); this plan does not repeat it. "Exists" means the name was found at c2aedbb; "new" means it must be written. Sizes are the reviewers' unless marked corrected.

### A. Purchases per store (reviewer 1 P1, reviewer 2 P3)

**Goal, in the owner's words:** "separately for the two stores", "in the dashboard": what each store spent this month, with whom, against last month.

#### UI-A1 · The purchase summary read · T3 large · money · M

- **Today:** no read answers per-store spending by supplier. `rpcGetReceiptBooks` (exists) lists one business's confirmed receipts for typed dates; `rpcGetLegacyPurchases` (exists) pages the old list; neither totals by supplier or compares months.
- **Build:** new `rpcGetPurchaseSummary { month: 'YYYY-MM', business?: 'cstore' | 'vape' }`, roles as `rpcGetReceiptBooks` (admin, manager, payroll_admin). For each business: the month's total, the previous month's total, suppliers ranked by amount with counts, and the count of originals not yet counted (drafts and photos waiting). Two sources, one cut-over day:
  - confirmed receipts through `BOOKS_JOIN_SQL` (exists, `ops/src/receipts/review.ts`), the same rows the bookkeeper's CSV counts, dated on or after the switch day;
  - old-list rows (`ops.legacy_purchases`, `superseded_at is null`, `business` set) dated before it.
  The cut-over is Dec 10, 2026 (the owner: slips begin on the switch day). Default: one named constant in the new module, stated in the ADR, with a test. A confirmed receipt dated before Dec 10 is not added to a month (the old list covers those days) but is counted in a line "N receipts dated before Dec 10, not added". Suppliers group by `supplier_id` (receipts, and old-list rows linked to a supplier), else by the old list's `spelling_key`, shown with its most common spelling.
- **Decisions:** calendar month (question 12's default); amounts summed in cents; an old-list row with no business is not counted and is reported as "N rows not sorted" (none at handover: the owner sorted all 309). No new table, no migration.
- **Tests first:** server tests over the real database: a month's total per business equals the sum of that business's CSV rows for the month (`ops/src/exports/files.ts` is the oracle); no row is counted from both sources across the cut-over; a manager is answered, an employee refused; a voided receipt is out; a credit note counts as the books count it. **Mutations:** count receipts before the cut-over; drop the `superseded_at` filter; group by spelling when a supplier link exists.
- **Docs:** `docs/components/receipts.md` (a Purchases section); a new ADR: "Purchases are read as one per-store summary: the old list before the switch day, confirmed receipts from it; never stored together" (it records the alternative of importing old rows as receipts, rejected by P5-16).
- **Depends on:** nothing. **Blocks:** UI-A2, the "Bought this month" line of UI-E1.
- **Risk:** a purchase counted twice or not at all; contained by the single cut-over and the CSV oracle test.
- **Done when:** the read answers the reviewer's job 4 for any month in one call, and its totals match the CSV to the cent.

#### UI-A2 · The Purchases screen · T2 mid · M

- **Sees:** the Receipts entry of More opens on the summary (mock-up [mock-2-overview.png](2026-12-ui-review/mockups/mock-2-overview.png): a "Both stores / Cstore / Vape" switch, "‹ November 2026 ›", one card per store with its total, last month and the change, suppliers ranked with counts; a "Not counted yet: 3 slips to file" card; buttons "+ Add a purchase" and "For the bookkeeper"). Admin and payroll admin: as drawn. Manager: as drawn (purchases are not pay). Employee: unchanged (add a slip, their own last 7 days). The inbox, On the books and the old list stay one tap below.
- **Today:** job 4 took about 24 taps and 80 characters; "with whom" was not answered.
- **Needs:** `rpcGetPurchaseSummary` (UI-A1). "+ Add a purchase" opens today's add (or UI-B2's when built); "For the bookkeeper" opens today's export sheet (`openExportSheet_`, exists); a supplier row opens today's On the books list filtered to that business (or UI-C2 when built). The tab key stays `receipts`; the label "Purchases" is UI-F1's.
- **Decisions:** the store switch remembered per viewer in `localStorage` (wrapped in try/catch); "this month" is the calendar month; a pilot line under the cards: "Purchases are a pilot until the new year."
- **Tests first:** page suite over the real client code with stubbed calls: the summary renders both stores, a store with no purchases says so (not $0.00 for an unknown month), manager and employee views, Apps Script mode unchanged (frozen copy of `renderReceiptsTab`). Existing suites to change: `ui-receipts` (the screen's first view), `ui-exports` if the export entry moves.
- **Browser:** 390 and 320 wide as admin, manager, employee; the switch, the month arrows, a supplier tap.
- **Owner's iPhone check:** More → Purchases: this month for both stores, then last month with the arrow.
- **Depends on:** UI-A1. **Done when:** two taps answer "what did each store spend this month, with whom".

### B. Add a purchase in 5 taps (reviewer 1 P2)

**Goal:** file a slip as fast as taking its photo.

#### UI-B1 · One call that files a slip · T3 large · money · M

- **Today:** a slip goes upload → original → by hand → review → confirm: 22 taps, 6 sheets.
- **Build:** new `rpcQuickPurchase { originalId, business, supplierId | supplierName, total, date, hst?, note?, duplicateReason? }`, roles admin and manager (the roles that may confirm today). One transaction over the existing paths: the reading through `drafts.writeReading` (exists) as a person's reading with the business the person chose (the "chosen by a person" path that `review.saveCorrection` already supports), the supplier matched by any known spelling or created (`review.createSupplier`, exists), then `review.confirm` (exists). HST blank when not typed, never 0. Every check still runs; a possible duplicate returns the match instead of confirming, and the call is made again with `duplicateReason` to add it anyway.
- **Decisions:** **a photo or PDF is required.** Every receipt hangs off an original (`purchase_receipts.original_id` is NULL only for the old list, migration 0013), and "never lose a slip" is the owner's second wish. A purchase with no photo needs a decision (section 10). Kind of purchase: the supplier's last, else stock. Undo is a void with the reason "Undone right after adding" (`rpcVoidReceipt`, exists).
- **ADR:** yes. On this path the person's choice of store decides the business; [ADR-0027](../adr/0027-the-app-decides-the-business-and-checks-the-arithmetic.md) point 2 says a business set at upload is kept beside, "never as the decision". The new ADR states the exception (a person who types and confirms in one step is the person confirming, [ADR-0029](../adr/0029-a-confirmed-receipt-is-final-and-a-mistake-is-voided.md)) and that the signs still run and a disagreement is still shown.
- **Tests first:** server tests: a quick purchase lands on the books exactly as the long path would for the same figures (same CSV row); HST absent stays NULL; a duplicate is not confirmed without a reason; an employee is refused; the audit rows are the long path's. **Mutations:** write HST 0 for blank; skip the duplicate check; let the store choice override a sign conflict without saying so.
- **Depends on:** nothing. **Blocks:** UI-B2.
- **Risk:** fewer HST figures for the bookkeeper (question 2); a rubber-stamped duplicate (contained by the reason).

#### UI-B2 · The quick add screen · T2 mid · M

- **Sees:** mock-up [mock-1-quick-add.png](2026-12-ui-review/mockups/mock-1-quick-add.png): photo first, two store buttons (last choice remembered), Supplier with chips of that store's frequent suppliers, Total paid, a date defaulting to today, links "+ HST on the slip", "+ Note", "Invoice with lines…" (today's full form), and one button "Add $82.14 to cstore", then a toast with Undo. A possible copy stops it with "It is a copy, drop it" / "Add it anyway". Employee: today's 5-tap add is unchanged.
- **Needs:** `rpcQuickPurchase` (UI-B1); the upload as today (`sendReceiptOriginal_`, exists); suppliers by `rpcGetReceiptSuppliers` (exists; the "frequent" order may need a small read change: say so in the report).
- **Tests first:** page suite: what is sent for each input; nothing sent without a photo, store, supplier and total; Undo calls the void; Apps Script mode unchanged. Suites to change: `ui-receipts`.
- **Browser:** 390 and 320; a full add, a duplicate, an Undo.
- **Owner's iPhone check:** add one real slip from the camera; it shows on Purchases.
- **Done when:** the reviewer's job 1 takes 5 taps on a phone.

### C. One list per store, old and new together (reviewer 1 P3, P4, P5)

#### UI-C1 · The one-list read · T2 mid · M

- **Build:** new `rpcGetPurchaseList { business, month | from,to, q }` (admin, manager, payroll_admin): confirmed receipts (with a thumbnail id or PDF mark), old-list rows (tagged "old list · no slip"), and originals still to file, merged by date, with a text filter over supplier, amount and note. The two tables stay apart; an old row is never on the books or in the CSV.
- **Tests first:** rows of both sources in date order; the filter; the cut-over as UI-A1.
- **Depends on:** UI-A1 (the cut-over constant). **Size:** M.

#### UI-C2 · The list screen · T2 mid · M

- **Sees:** mock-up [mock-3-one-list.png](2026-12-ui-review/mockups/mock-3-one-list.png): search, month chips, rows by day; a tap opens the original (today's `openReceiptOnBooks_`). The 39 spelling cards and the per-row store dropdown of the old list go behind "Sort the old list" (today's `legacyHTML_`).
- **Suites to change:** `ui-receipts`. **Depends on:** UI-C1, UI-A2.

#### UI-C3 · One "To file" pile · T2 mid, T3 review (it confirms money) · S–M

- **Sees:** one pile replaces the headings Waiting, Read, Set aside and Emails: photos with no figures, assistant drafts, anything needing attention. An assistant draft with every check passed and a known supplier gets "Looks right: file it", photo shown first, which confirms through `rpcConfirmReceipt` (exists). Set aside and Emails checked fold under "Also on file".
- **Risk:** rubber-stamping; the narrow condition (all checks passed, supplier on the list) contains it.

#### UI-C4 · The original on screen while typing · T2 mid · S (photo), M (PDF)

- The photo above the by-hand sheet (`openReceiptDraftEntry_`); a PDF shown inline from its blob with "Open full size". **Owner's iPhone check:** a PDF invoice shows beside its form in Chrome on the iPhone (WebKit); if it does not, the card keeps today's "Open the PDF" button.

### D. Prices inside Purchases (reviewer 2) · only if the owner answers yes to question 10 or 11

**Goal:** "is my wholesaler creeping prices?" and "what did we pay last time?". Costs learns only from invoice lines, and the old list has none, so for this store it stays empty until invoices are typed with lines or read by an assistant.

- **UI-D1 · Prices as a tab of Purchases** · T2 · M. Mock-up [mock-b-lots-of-data.png](2026-12-ui-review/mockups/mock-b-lots-of-data.png) (and [mock-a-little-data.png](2026-12-ui-review/mockups/mock-a-little-data.png) for a new store): "What did we pay for…", "Changed since you last looked", last paid cheapest first. Includes reviewer 2's quick wins: the business remembered, item history newest first, an item named by its latest wording, an Invoice button on each flag and history row, the confirm result's "1 price rise flagged" as a link, chips shown only above zero. "Last looked" per person in `localStorage` (default; a server-side mark is not needed for one phone each). Server: `ops/src/receipts/costs.ts` for latest wording and search over every wording. Suites: `ui-costs`.
- **UI-D2 · Pack changed and new wording** · T2, T3 review · M. One new column on `ops.price_flags`, appended, migration 0027, an `app-updates.json` entry. Word-overlap match within one supplier; "Same item" uses today's join (`rpcJoinItems`, exists).
- **UI-D3 · Prices-only line entry** · T2 · S. One compact row per line (description and unit price), not hidden under More details (`receiptDraftLineHTML_`).

### E. A Today screen (reviewer 5 P1, reviewer 6 P2 and P4)

**Goal:** open the app on what needs you, with no taps.

The two reviewers disagree on the manager and on the admin's tabs. Defaults taken: the admin and payroll admin open on **Today**; the manager keeps **My Shift** first with a "To do today" block under the tills (reviewer 6's manager mock-up), because a manager works the tills; the employee keeps My Shift and gains their next shift.

#### UI-E1 · Today for the admin and payroll admin · T2 mid, T3 review (who sees pay) · M

- **Sees:** mock-up [5-mockup-today-admin.png](2026-12-ui-review/mockups/5-mockup-today-admin.png) (and reviewer 6's [first-admin.png](2026-12-ui-review/mockups/first-admin.png)). "Needs you", one line each, each opening its screen: a till still open (who, since when; an earlier day's till says so, as K9 does), cash with staff (people, oldest day, amount), commissions to approve (how many, which week, total), owed to staff (people, shifts, oldest day, total). Nothing: one green line "Nothing needs you." Below, "How the store is doing": This week / This month, per store, against the same days before; yesterday's takings and whether every till matched; "Bought this month" per store, labelled a pilot. A "Tills" line opens My Shift.
- **Tabs:** for admin and payroll admin the first bottom tab is Today in place of My Shift; Schedule, My Pay and More stay (question 4 decides whether My Pay becomes "Pay staff").
- **Needs underneath (all exist, none new):** `rpcGetOpenTillsToClose` (admin, manager), `rpcGetCashPosition`, `rpcGetProposedBonuses` (admin, payroll_admin), `rpcGetPayrollOverview` (admin, payroll_admin), `rpcGetReconciliation`, `rpcGetSalesDashboard` called twice for the two periods, and `rpcGetPurchaseSummary` when UI-A1 has landed (the line is left out until then). **Corrected from reviewer 5:** they named `rpcGetOwedSummary`, which takes one `staffId`; the all-staff figure is `rpcGetPayrollOverview`. Reviewer 5 also asked for "a day not yet looked at"; nothing records that a day was looked at, so the default shows reconcile problems of yesterday and today only.
- **Roles of those reads:** `rpcGetOpenTillsToClose` answers admin and manager only, so a payroll admin's Today has no open-till line unless the card adds payroll_admin to that call's roles in `ops/contracts/rpc-ops.json` (default: leave it out, and say so on the screen).
- **Rules:** each line loads on its own and a failure shows "could not load" on that line; nothing is added to sign-in (`rpcLogin`, `rpcGetMe`); a payroll admin sees what the admin sees; a manager never reaches this view.
- **Tests first:** page suite: each line from stubbed answers, "Nothing needs you", one failing read leaves the others, roles, Apps Script mode unchanged (frozen copies of `setupRoleVisibility`, `switchTab`, `enterApp`). Suites to change: `ui-taps`, `ui-phone`, `ops-ui-build` (bottom bar), any suite that expects `shift` as the landing tab (grep `currentTab`).
- **Docs:** a new component page `docs/components/today.md` (index it; raise "21 component pages" in `README.md` and `docs/showcase.md`); an ADR: "The owner opens on Today; the manager and the employee keep My Shift", with the reviewers' disagreement and the reason.
- **Browser:** 390 and 320 as admin and payroll admin; one read failing.
- **Owner's iPhone check:** sign in: the first screen says what needs you; tap each line.
- **Depends on:** none (A1 for the purchases line). **Conflicts with:** UI-F2 (`switchTab`).

#### UI-E2 · "To do today" for the manager · T2 · S–M

- **Sees:** reviewer 6's [first-manager.png](2026-12-ui-review/mockups/first-manager.png): under the till cards on My Shift, "Collect cash" (people, amount, oldest day), "Who is in today" (from `rpcGetWeekSchedule`), "Yesterday" OK or not (from `rpcGetReconciliation`). No pay, no commissions, no purchases (reviewer 5's [5-mockup-today-manager.png](2026-12-ui-review/mockups/5-mockup-today-manager.png) shows the same limits). Region: `renderShiftTab`.

#### UI-E3 · The employee's next shift · T2 · S

- **Sees:** reviewer 6's [first-employee.png](2026-12-ui-review/mockups/first-employee.png): "Your next shift: Fri Dec 11 · 8:00 am – 3:00 pm" on My Shift, from `rpcGetWeekSchedule` (this week, then next). Question 6's default (yes).

### F. The More menu by job, plain names, Back keeps your place (reviewer 6 P1, P3)

#### UI-F1 · More in groups, with plain names · T2 mid · M

- **Sees:** mock-ups [more-admin.png](2026-12-ui-review/mockups/more-admin.png), [more-manager.png](2026-12-ui-review/mockups/more-manager.png), [more-employee.png](2026-12-ui-review/mockups/more-employee.png). Groups: Money (Sales, Daily check, Purchases, Supplier prices), Cash (Cash with staff), Pay (Commissions with its rules, Payments made), People (Staff), Store setup (Report link, Settings, Company details, Who changed what, AI helpers). The old name in brackets under each new one for one month (section 8). A count on a row only when it is already in the page's cache (no new call).
- **Needs:** `MORE_ITEMS` gains a `group` and new labels, each entry still on one line (`ops/tools/build-ui.mjs` matches them); `renderMoreTab`; the `titles` map in `switchTab`. "Report link" opens Settings at the report-link group (UI-G2's sheet when built). Commission Rules becomes a link inside Commissions. Businesses leaves the manager's drawer (the server still answers him).
- **Tests first:** the drawer per role (admin, manager, payroll admin, employee) in the Operations app; Apps Script's drawer unchanged; the built page still drops the three old entries. Suites to change: `ops-ui-build`, `ui-assistants`, `ui-audit-log`, `ui-costs`, `ui-receipts`, `ui-staff-admin` (all read `MORE_ITEMS`).
- **Owner's iPhone check:** More: find "Report link" and "Purchases".

#### UI-F2 · Back and reload keep your place · T3 large (history has broken twice; WebKit untested) · M

- **Today:** the phone's Back leaves the app from any screen; a reload lands on My Shift; "← More" always goes to More.
- **Build:** in the Operations app, one history entry per screen change (`switchTab`), a popstate that walks back through screens, the current screen kept in `sessionStorage` and reopened on reload, and the back link naming where you came from ("← Today"). It must sit under K8's one sheet entry (`sheetHistId_`): a sheet's entry is always the top one; a screen change never runs while a sheet is open; the K8 rules in [ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md) hold.
- **Tests first:** extend `ui-sheet-history`'s model of Chromium's and WebKit's timing: screen → sheet → Back closes the sheet; Back again goes to the previous screen; Back on the first screen leaves the app; reload reopens the screen. Suites to change: `ui-sheet-history`, `ui-phone`.
- **Mutations:** push on every `switchTab` including the popstate's own; drop the sheet-open guard.
- **Docs:** ADR-0040 gains a dated section.
- **Owner's iPhone check:** open Sales from More, then a sheet; press Back three times: sheet closes, More, then the first screen.
- **Conflicts with:** UI-E1. Run after it.

#### UI-F3 · One way to write stores, dates, times and rates · T2 mid · M · runs alone, last

- New helpers `storeName`, `dayLabel`, `timeLabel` (new; none exist), used on screen only, Operations app only: "Cstore" and "Vape"; "Wed Dec 9" (the year only when not this year); "8:02 am"; "$17.60/hr". CSV exports keep ISO dates. Date fields show the chosen day in words under the field. `fmtTime` today uses the device's zone, not Toronto: the new `timeLabel` uses Toronto.
- **Suites to change:** `ui-dates`, `ui-money-format`, and every suite that asserts a date or rate string (grep the old format in `tests/suites/`).

#### UI-F4 · My Pay says when you were last paid · T2 · S

- Reviewer 4 P5 and reviewer 6: "Last paid: Dec 10, $120.00 by e-transfer" at the top of My Pay (from `rpcGetPaymentHistory`, exists, already warmed); a "Paid" section in words ("Dec 2 to Dec 8: 7 shifts, $893.20"), not ids; History leaves the employee's and manager's drawer. The 70-word explainer behind "How is my pay worked out?". Region: `renderMyPayTab`, `renderHistoryTab`. Suites: `ui-no-rate`, `ui-review-r2`, `ui-confirm` (History).

### G. Settings, Staff and the Audit log (reviewer 3)

#### UI-G1 · Settings that start with what needs you · T2 mid · M

- **Sees:** mock-up [mock-settings.png](2026-12-ui-review/mockups/mock-settings.png): a search box; "Needs you (n)", each warning with its fix on the line ("Make it 1 day", "Make it", "Back up now", "What to do"); "Do something" (report link and share, back up now, check WhatsApp, who gets messages, who holds the cash, lockout), each with its value; the rest in folded topics with values in words ("$250.00", "1 day"), key names only inside a row's sheet; about 20 keys under "Set-up details". Every key stays reachable through search. The per-key verdicts are in reviewer 3's table, in the findings file.
- **Needs:** `rpcGetSettings` (exists) already answers `settings`, `other`, `secrets`, `reportLink`, `warnings`, `lastBackup`. **Corrected from reviewer 3:** a warning today is `{ group, text }` with no fix kind; the card adds an optional `fix` to `SettingWarning` in `ops/src/modules/settings.ts` (an Operations-app call: no parity), not text matching on the page. "Check WhatsApp" in the WhatsApp group calls `rpcCheckWhatsApp` (exists). "Kept by Cloudflare … wrangler secret put" becomes "Ask whoever set up the app to add it".
- **Suites to change:** `ui-settings-s5`, `ops-ui-build`, `ui-backups`, `ui-review-r2`, `ui-till-link` (all read the Settings functions).
- **Owner's iPhone check:** Settings: the lockout warning's "Make it 1 day" button; find "float" by search.

#### UI-G2 · The report link stays on screen, with Share · T2, T3 review (secret) · S

- After "Make the new link", the same sheet shows "Your new links" with Share (`navigator.share`, with Copy as the fallback) and Copy for each, and Done; it does not close by itself, and closing asks "Have you sent or copied them?". The links are never written to browser storage. Region: `reportLinkHTML_`, `confirmReportLink_`. Suites: `ui-review-r2` ("shown once"), `ui-settings-s5`.
- **Owner's iPhone check:** make a link, tap Share, pick WhatsApp. (This replaces the report link with a new one: the old link stops working.)

#### UI-G3 · The Staff person sheet around what is wrong now · T2, T3 review (staff, sign-in) · M

- **Sees:** mock-up [mock-staff-sheet.png](2026-12-ui-review/mockups/mock-staff-sheet.png): status chips in the header (locked out, till open, holds $X); a locked-out box with "Let her in now" and "New PIN"; pay as "$17.60/hr since Sep 1", a new rate "From: Today / An earlier day" (not "Next Monday": section 10); tills as two big buttons; rare fields folded; "Switch off" apart at the bottom, saying what blocks it (an open till) and what it leaves (cash held), with a confirm sheet holding the reason box; errors above the button bar; buttons on two rows below 400 px. "Let them sign in" only on locked-out rows and never on the viewer's own.
- **Needs (server, `ops/src/modules/staff-admin.ts`):** the manager's list gains `lockedOut` (today only the admin's `AdminView` has it; `ManagerView` has no pay and must stay so); the time of the lock (new field, from the sign-in failures `lockedOutKeys` already reads). An `ops.staff` write is unchanged.
- **Suites to change:** `ui-staff-admin`, `ui-signin-devices`, `ui-till-link`, `ui-staff-change-log`; server `staff-admin` tests.
- **Owner's iPhone check:** Staff → a person: the sheet fits; Switch off asks first.

#### UI-G4 · The Audit log in the owner's words · T2 · S–M

- Sign-ins hidden by default ("Show sign-ins"); the kind filter as 8 topics (Shifts, Tills, Pay, Cash, People, Settings, Receipts, Sign-ins); each row names the person and day ("Daniel moved Maya's Sat Dec 12 shift 09:00–17:00 → 13:00–21:00"); ids only inside the sheet; words for `login.allow`, `config.report_link`, `backup.*`, `product.created`, `shopping_list.add`, `attendance.reopen/give/take`, `till_link.*`. Region: `auditWords_` to `loadOlderAudit_`. Page only. Suites: `ui-audit-log`, `ui-staff-change-log`.

### H. Check before you close (reviewer 4 P1)

#### UI-H1 · A check step on the close sheet · T2 mid, T3 review (money) · S–M

- **Sees:** mock-ups [mock-close-check.png](2026-12-ui-review/mockups/mock-close-check.png) and [mock-close-check-big.png](2026-12-ui-review/mockups/mock-close-check-big.png). "Close shift" no longer saves; it shows "Check before you close": what was typed, one large line ("$4.50 short") with a sentence in plain words, and "You keep $995.50 to hand to <cash manager>". Buttons "Go back" and "Close CSTORE". A miss beyond the minor limit, or a count more than 3 times the expected cash, turns the line red, asks "Is a digit extra?", and makes "Fix the count" the dark button. The same for a manager closing for someone (`rpcCloseTillFor`).
- **Today:** a count with one digit too many closes at +$11,205.00 on one tap; a short close ends in a 3-second toast.
- **Corrected from reviewer 4:** they said the words come from `variance_ok_threshold` and `variance_minor_threshold`. The page does not receive those settings: `closeShiftForm`'s `recalcClose` colours the live variance with fixed $1 and $30, and `rpcGetMyShiftState` is a ported call (adding a field is a parity difference). Default: the check uses the same $1 and $30 the sheet uses today, and the card says so; carrying the settings to the page is a later card.
- **Decisions:** the words never mention pay (question 7's default); 3 times expected is the "far out" rule; nothing is sent until "Close" on the check view; the offline retry keeps every figure as today.
- **Tests first:** page suite: no call on "Close shift", one call on the check's Close; the red case; Go back keeps the figures; Apps Script unchanged (frozen copy of `closeShiftForm`). Suites to change: `ui-close-sheet`, `ui-close-for`, `ui-taps`, `ui-errors`, `ui-dates`, `ui-settings-s5`, `ui-missed-shifts`, `ui-till-corrections` (all lift `closeShiftForm`).
- **Mutations:** save on the first tap; drop the 3x rule; show OK for a minor miss.
- **Owner's iPhone check:** close a till, type a count with an extra digit: the red check appears and nothing is saved.

### I. Schedule: copy last week (reviewer 4 P3; K7 did the rest)

- **UI-I1 · Copy last week** · T2, T3 review · M. On an empty week, "Copy last week" shows last week's shifts to confirm, then saves them in one call. New Operations-app call `rpcCopyScheduleWeek { weekStart }` (admin, manager, as `rpcScheduleShift`), one transaction, never touching a day that already holds a record, one audit row per shift as `rpcScheduleShift` writes. Suites: `ui-schedule-save`, `ui-schedule-phone`, `ui-schedule-corrections`.
- **UI-I2 · Give a future shift** · T2 · S. "Give this shift to…" on a future scheduled day. **Corrected:** this is not page-only. `scheduleCellOffers_` offers nothing after today, and the server's `give` (`ops/src/modules/attendance-corrections.ts`) refuses a future date through its date check; the card allows a scheduled (not worked) future day there, with tests.
- **Not in this plan:** the till on a shift (section 10).

### J. A cash handover both people confirm (reviewer 4 P2)

The two-sided handover needs a new status and is in section 10. What can be done now:

- **UI-J1 · Receiving cash says so** · T2, T3 review (cash) · S. The manager's Receive opens a sheet titled "Receive cash from Sam Patel" (today `openHandoverSheet` titles every case "Hand over cash"); its amount box starts empty, to be counted; the "Handed to" list shows the cash manager first, then admins and managers, with everyone else behind "Someone else…"; the manager's own "Cash in your hands $0.00" card is hidden when it is zero; dates as "Mon Dec 7". Suites: `ui-review-r2`, `ui-confirm`.

### K. Money screens (reviewer 5 P2 to P5)

- **UI-K1 · Commissions: name the week, approve all** · T2, T3 review (money) · S. "Week Nov 30 – Dec 6" over the proposed list; "Approve all 7 · $360.73" with one confirm sheet listing names and amounts, made as one `rpcApproveBonus` call per bonus (exists; each is audited), stopping at the first refusal and saying which were approved; "Cancel" on a card renamed "Reject"; "engine" and "Idempotent" gone ("Work out last week's commissions (running it twice changes nothing)"). Whether the proposed answer carries the week was not checked: the builder reads `rpcGetProposedBonuses`'s answer first. Suites: `ui-confirm`, `ui-commission-recalc`, `ui-audit-log`.
- **UI-K2 · Reconcile: problems first** · T2 · S–M. "Needs a look (n)", one line per bad day; "All other days OK (57)" folded; a till's line shows the worst of its cashiers; "Correct this till" on the card (`openTillCorrection_`, exists; admin and manager); a line that stays after "Reconcile today" while a till is open; "Check WhatsApp setup" and "Run again for a past day" under a Tools fold; the first line shows yesterday's result, not "Not reconciled yet today." The WhatsApp check's advice ("Paste a permanent System User token into whatsapp_api_token") is server text of a ported call (`ops/src/modules/notifier.ts`, parity case `notifier`): reword it on the page in `renderWhatsAppCheck_`. Suites: `ui-recon`, `ui-recon-unverified`, `ui-reconcile-cashiers`, `ui-reconcile-past`.
- **UI-K3 · Sales: this month against last month first** · T2 · S. This week / This month / Last 60 days, per till, against the same days earlier, from two `rpcGetSalesDashboard` calls (no new read); the day bars and day of week folded; "window" in words ("the 59 days before", "Aug 13 – Oct 11"). Shares the comparison helper with UI-E1 (whichever lands second reuses it). Suites: `sales-insights`, `sales-cards`, `ui-dashboard`, `ui-sales-channels`.
- **UI-K4 · Payroll: a week, and the method remembered** · T3 large · money · S–M. A Week choice in the pay sheet (default the last full Monday–Sunday week; "Everything owed") with its total. **Corrected:** `payShifts` takes an amount and pays the oldest unpaid days first, so paying "last week's total" pays older days first when any are owed; the sheet must say so ("Older days come first: $X of this pays days before Nov 30"). The method starts on the one this viewer used last (per viewer, browser storage). The admin's own row hidden when she has no rate and nothing owed. One payment for shifts and bonuses together is section 10 (question 9). Suites: `ui-pay-sheet`, `ui-confirm`, `ui-no-rate`.

### L. The small fixes

The checklist is section 6. One card per group; the privacy card is UI-L1.

#### UI-L1 · Figures only on the no-login 7-day page · T3 large · security · S

- **Today:** the 7-day page names each person holding cash and the handovers between people ("Sam Patel $1,615.97"); anyone with the link reads it.
- **Build:** in the Operations app's payload builder (`ops/src/modules/public-report.ts`, the cash section), people become a count and a total ("3 people · $4,627.46 not yet handed over"), handovers lose their names; `src/Public.html` is not changed and must render the new payload (the builder checks how it renders a missing name; if it cannot, the card stops and reports). Parity compares this page (`ops/parity/cases/public-report.ts`): declare one rule in `deliberate.ts`.
- **ADR:** a dated section on [ADR-0035](../adr/0035-the-report-pages-need-a-secret-in-the-link.md). **Default:** figures only (question 1); do not ship before the owner answers.

## 6. The small fixes, as one checklist

Deduplicated across the six reviewers. Each group is one builder's commit (T2 unless marked). A line marked with a card is done by that card if that card is picked.

**L-R · Receipts** (Receipts region of `src/Index.html`)
- [ ] After a photo is kept: "Enter the figures now" and the words "It doesn't count until its figures are in" (`submitReceipt_`).
- [ ] At Confirm with a supplier not on the list: one tap "Add 'Maplefield Foods' as a new supplier and confirm" (`openReceiptConfirmSheet_`; `rpcCreateReceiptSupplier` then `rpcConfirmReceipt`).
- [ ] Totals: "subtotal not recorded on 10", never "$0.00" (`receiptBooksHTML_`; the server's `totalsNotes` already counts `noSubtotal`).
- [ ] Review bar fits at 320 to 390: Close to the ✕, Set aside smaller (`receiptReviewHTML_`, `openReceiptSheet_`); "Download (CSV)" wraps at 320 (`exportButtonHTML_`).
- [ ] On the books sorted by purchase date; "This month / Last month" chips; date pickers in place of typed YYYY-MM-DD (`receiptBooksHTML_`, `wireReceiptBooks_`; check the order `books()` returns).
- [ ] "Void…" a red secondary button, not the dark main one (`openReceiptOnBooks_`).
- [ ] The store choice kept after Send, for a stack of slips (`receiptPickHTML_`, `wireReceiptAdd_`).
- [ ] "Emails checked (0)" hidden when its count is 0 (`receiptEmailsHTML_`).
- [ ] The void sheet also offers "and set the original aside (it was a copy)" (`openReceiptVoidSheet_`, `rpcSetReceiptAside`).
- [ ] The three-line explanation at the top, file names as titles once a supplier is known, and file sizes on rows: gone.
- [ ] Not in L: "a store chosen at upload is not flagged as unknown" contradicts [ADR-0027](../adr/0027-the-app-decides-the-business-and-checks-the-arithmetic.md) point 2; it needs the owner and an ADR (UI-B1 makes the exception for its own path only).

**L-C · Costs** (only if D is not picked; Costs region)
- [ ] The business remembered per viewer; history newest first; the intro folded into "What is this?"; chips shown only above zero ("Withdrawn (0)"); "Work out costs for earlier receipts" hidden when nothing is left (needs a count from the server: check `rpcObserveEarlierReceipts`'s answer); "1 price rise flagged" a link.

**L-A · Admin** (Settings, Staff, Assistants, Businesses)
- [ ] Lockout warning gets "Make it 1 day"; the lockout shown as "1 hour / 1 day" (UI-G1).
- [ ] "Kept by Cloudflare … wrangler secret put" → "Ask whoever set up the app to add it"; "not set" once (UI-G1).
- [ ] New person with no till ticked: "No till ticked: Riley cannot open a till" (`openStaffSheet_`).
- [ ] Switch off: confirm sheet naming cash held and open tills (UI-G3).
- [ ] A raise from a future day: the refusal says "Come back on or after Dec 14 and choose Dec 14 here: the days in between are re-rated" (page side; the server's sentence is in `staff-admin.ts`).
- [ ] Assistants: "Choose a person" when none is chosen.
- [ ] Businesses: after saving an HST number, offer "Also use it to recognise receipts?" (`openBusinessEditSheet_`, `rpcAddBusinessSign`).

**L-D · The till day** (My Shift, Schedule, sign-in, Cash Handling)
- [ ] Wrong PIN: "Wrong PIN" in place of "Invalid name or code", on the page (`showLoginError`), because the server's words are compared by parity (`ops/parity/sign-in.ts`). "1 try left" needs a count the server does not send: left out. On lock-out: "Ask a manager: Staff, Let them sign in".
- [ ] "Input PIN" → "PIN" (the sign-in page's static markup near line 1515, and the sign-in-again box built by `signInAgainInPlace_` near line 1711: change the first from script, in the Operations app only).
- [ ] The variance toast (or pill) stays until tapped for a short close; a later toast does not replace it (`toast`).
- [ ] Schedule cell: "In progress", not "in_progress"; no "use admin tools" when "Correct this day" is shown (`editScheduleCell`).
- [ ] Schedule: the signed-in person's row tinted; names not broken mid-word ("Dev M.") (`renderScheduleTab`).
- [ ] Hours in one format, "13h 05m" (`fmtDuration` exists).
- [ ] A cashier facing a till held by someone else: "Ask Maya or a manager to close it" (`renderShiftCard`); its disabled "Not authorized" button → "Not your till: ask a manager".
- [ ] "Cash in your hands": "oldest 4 days ago" in amber when stale (`renderShiftTab`; the stale-days setting exists on the server, check what `cashInHand` carries).
- [ ] Space between ↻ and ⏻ in the header.
- [ ] **Not taken:** prefill the opening float with the expected amount (reviewer 4). A prefilled count records an uncounted float as counted; the default instead labels the box "Count the float (expected $250.00)".

**L-M · Money screens**
- [ ] History rows show the days a payment covered ("Nov 30 – Dec 6") instead of "10 items"; undone rows apart (`renderHistoryTab`).
- [ ] Counts on the More rows (UI-F1).
- [ ] Payroll method remembered (UI-K4).

**L-N · Navigation**
- [ ] The second page title under the header gone (Receipts, Settings, Staff, Costs, Businesses, Assistants, Audit log).
- [ ] Employee Cash Handling: no All / Cstore / Vape switch (`renderCashTab`).
- [ ] A screen shown from memory while offline says "Offline: showing what was loaded at 9:14 pm" (`cachedCall`'s callers; T3 review: cache rules).
- [ ] **Already true, nothing to do:** "remove the dead shopping, suppliers and products entries" (reviewer 6). The Apps Script app still uses those screens; the Operations app's build already removes their drawer entries and warm-ups (`REMOVED_TABS`, `REMOVED_WARMUPS` in `ops/tools/build-ui.mjs`).

**Done by K6 to K9 (marked, not to do):** the sheet that sends Back out of the app (K8); Schedule times free text, false "Saved", blank Save cancelling, replace losing a shift, time pickers (K7); a till from an earlier day saying so (K9).

## 7. Take away or hide, per role

| Role | Take away or hide | Card |
|---|---|---|
| Everyone | The paragraph under the titles of Receipts, Costs and Businesses (one line is enough) | L-R, L-C, L-N |
| Everyone | File names and file sizes as receipt row titles | L-R |
| Admin | My Shift as the first tab (Today instead) | UI-E1 |
| Admin | Her own Payroll row when she has no rate | UI-K4 |
| Admin | Key names on Settings rows; about 20 set-up keys folded; `public_report_url` hidden; "wrangler secret put" | UI-G1 |
| Admin | "Let them sign in" on people who are not locked out, and on her own row | UI-G3 |
| Admin | The Staff screen's Till logins section while the till link is off | UI-G3 |
| Admin | Sign-ins in the Audit log by default; "Row: 185", raw action names | UI-G4 |
| Admin | Commission Rules as its own item (inside Commissions) | UI-F1 |
| Admin, manager | In the receipt review: supplier's HST number, buyer details, currency, tax inside the price, what it is, where it was read (behind More details); greyed sign offers on the confirm sheet for a manager | UI-C3 (or L-R) |
| Admin, manager | The old list's 39 spelling cards and per-row store dropdowns (behind "Sort the old list") | UI-C2 |
| Admin, manager | "Work out costs for earlier receipts" when nothing is left; zero-count chips | L-C / UI-D1 |
| Manager | Businesses in the drawer | UI-F1 |
| Manager | "pay rates" in the Staff drawer line (he sees no pay) | UI-F1 |
| Manager | "Cash in your hands $0.00" when zero | UI-J1 |
| Manager | History as its own screen (into My Pay) | UI-F4 |
| Admin (Reconcile) | "Check WhatsApp setup" and "Run again for a past day" under Tools | UI-K2 |
| Admin (Sales) | "By part of month", "By day of week" folded | UI-K3 |
| Payroll admin | The receipts inbox (keeps Purchases and the bookkeeper's file) | UI-A2 |
| Employee | History (into My Pay); the empty Receipts headings Waiting, Set aside, Emails checked | UI-F4, UI-C3 |
| Employee | The All / Cstore / Vape switch on Cash Handling | L-N |
| No-login 7-day page | Names and each person's cash | UI-L1 |

Keep, unchanged (reviewer 1): originals kept as sent, the duplicate check, void not delete, the CSV, the Businesses screen for the admin, the assistant's hand-off. Commission Rules' content (reviewer 5).

## 8. Names

**One vocabulary** (UI-F3): stores are **Cstore** and **Vape** everywhere (the legal name only on Company details; never "company"); dates **"Wed Dec 9"**, the year only when not this year, never 2026-12-09 on screen; times **"8:02 am"**, the schedule sheet included (its input stays the phone's time picker); rates **"$17.60/hr"**. CSV files keep ISO dates.

**Renames** (UI-F1 unless marked). The old name shows as "(was …)" under the new one for one calendar month from the production run that ships F1; the orchestrator writes the end date in the ledger and removes the brackets in the next build after it.

| Now | New | Where it appears |
|---|---|---|
| My Shift | Tills (for the manager and employee); Today replaces it for the admin | bottom bar, header (UI-E1, UI-F1) |
| Cash Handling | Cash with staff (employee: Cash with me) | drawer, header |
| History | Payments made (into My Pay for staff) | drawer, header (UI-F4) |
| Reconcile | Daily check ("Did the cash match?") | drawer, header |
| Payroll | Pay staff | drawer, header |
| Commission Rules | inside Commissions | drawer |
| Settings | Settings, plus Report link as its own row | drawer |
| Assistants | AI helpers | drawer, header |
| Audit log | Who changed what | drawer, header |
| Receipts | Purchases (its button: "Add a receipt") | drawer, header |
| Businesses | Company details | drawer, header |
| Costs | Supplier prices (a tab of Purchases if D is built) | drawer, header |
| Old purchase list | Before Dec 10 | Receipts screen (UI-C2) |
| On the books | Confirmed | Receipts screen (UI-C2) |
| Run engine | Work out commissions | Commissions (UI-K1) |
| "Company is set by the toggle above" | Store: choose above | Cash Handling, Sales (UI-F3) |
| Hand over cash (when receiving) | Receive cash from <name> | Cash Handling (UI-J1) |

Unchanged: Schedule, My Pay (gains "Paid"), More, Sales, Commissions, Staff.

## 9. Open questions for the owner

Each takes a word. The plan builds with the default if unanswered; an answer only changes the cards named.

| # | Question | Default | Cards |
|---|---|---|---|
| 1 | **Privacy:** may the no-login 7-day page name people and the cash they hold? | No: figures only | UI-L1 |
| 2 | Does the bookkeeper need the HST of a supermarket slip, or only of wholesale invoices? | Optional on a slip (blank, never 0) | UI-B1, UI-B2 |
| 3 | The old list ends and slips begin on Dec 10, the switch day? | Yes | UI-A1, UI-C1 |
| 4 | Do you open or close a till yourself? | Yes: Today keeps a Tills line and My Pay stays | UI-E1 |
| 5 | A bill for both stores goes to one store, half each, or a fixed share? | One store, as today | section 10 |
| 6 | Should a cashier see their next shift on My Shift? | Yes | UI-E3 |
| 7 | Is a short till ever taken out of someone's pay? | No: the check never mentions pay | UI-H1 |
| 8 | Should a cash handover need the manager's own count? | No, the cashier's word, as today | section 10 |
| 9 | Do you pay shifts and bonuses in the same transfer? | No combined payment | UI-K4 |
| 10 | Do your wholesalers' invoices print an item code on each line? | Unknown: D not built | UI-D1 to D3 |
| 11 | Would you type invoice lines yourself? | No: D not built | UI-D1 to D3 |
| 12 | "This month" is the calendar month? | Yes | UI-A1, UI-E1, UI-K3 |
| 13 | Can a manager set a new PIN when you are away? | No, as today | UI-G3 |
| 14 | A raise starting on a future day, or changed on the day? | On the day (with the clearer refusal) | L-A, section 10 |
| 15 | Should a new person get both tills by default? | No: a warning instead | L-A |
| 16 | Share the report link to WhatsApp from the app? | Yes | UI-G2 |
| 17 | Is a day's lockout right for everyone, so the setting can go? | Keep the setting, shown as 1 hour / 1 day / 1 week | UI-G1 |
| 18 | Have you ever changed a float or the OK / minor limits? | No: fold them | UI-G1 |
| 19 | Should purchases show on Today before the pilot ends? | Yes, labelled a pilot | UI-E1 |
| 20 | Purchases: the old list mixed in by date, or kept apart? | Mixed, each old row tagged | UI-C2 |
| 21 | Is last week Monday to Sunday for pay and commissions? | Yes | UI-K1, UI-K4 |
| 22 | Is e-Transfer your normal way to pay? | Remember the last used, whatever it is | UI-K4 |
| 23 | Should a manager confirm a possible duplicate with a reason, or admin only? | As today | UI-B1 |
| 24 | Should the manager see Sales totals and Supplier prices? | Yes, as today | UI-F1 |
| 25 | Is the 12-hour clock right for everyone, the schedule included? | Yes, on screen | UI-F3 |
| 26 | Do cashiers each have their own phone? | Yes (lockout words assume it) | L-D |
| 27 | Should a price rise show on Today? | Only if D is built | UI-D1 |
| 28 | Is 5% the right size of rise to flag? | Keep the setting | UI-D1 |
| 29 | Does the bookkeeper want one file a month, or one per store? | As today | none |
| 30 | Do you want bills' due dates? | No | none |
| 31 | Does anyone have the payroll admin role? | Unknown: treated as the admin on Today | UI-E1 |

## 10. Deliberately not in this plan, and what was not verified

**Ideas that need the owner and more than a UI card:**

- **A raise from a future day** (reviewer 3 P4): a pending rate and its day, stored (a new table or two columns, a migration, update grants), read when a till closes, audited. Money: T3, M–L. Interim: the clearer refusal in L-A.
- **A bill shared by both stores** (reviewer 1 job 3): two receipts for one original, against today's rule that an original files once (the "Already on file" answer a second upload of the same file gets, in `submitReceipt_`). An ADR and a schema change; L.
- **A two-sided cash handover** (reviewer 4 P2): `ops.cash_handovers.status` allows only `recorded` and `voided` (migration 0001), so a "proposed" status is a migration of the check, an update grant, a new call to accept with the counted amount, and a parity rule (`rpcGetCashPosition` and `rpcRecordCashHandover` are ported calls); the one-sided entry must stay as the fallback. M–L, T3.
- **The till on a shift** (reviewer 4 P3): a new attendance column, a migration, the Schedule's ported calls. L.
- **"Fix my close" requests** (reviewer 4 P4): a note kept in the audit log and a count on the manager's screen; no money path, but a new write call. S–M; after UI-H1.
- **One payment for shifts and bonuses** (reviewer 5 P4): a new server call; the undo must undo it whole. T3.
- **"Tap $8,017.21 to see the days"** on a commission card: needs a read of the days behind a proposal.
- **A purchase with no photo** (UI-B1): every receipt hangs off an original today.
- **"Not yet looked at"** for a reconcile problem (UI-E1): nothing records that a day was looked at.
- **The public sales page** (reviewer 5: totals before the 59-bar chart; the lotto chart cut at 390): `src/PublicSales.html` and `src/Public.html` are shared with the Apps Script app, which `deploy.yml` still pushes. A change needs a marker only the Operations app's payload sets.
- **Purchases on Sales** as a line or tab (reviewer 1, question 5 of theirs): Today carries the line instead.

**What was not verified at c2aedbb** (taken from the findings, not confirmed in the code; a builder checks before relying on it):

- Every tap count, pixel height and time in section 2: the reviewers' measurements, not repeated.
- "Counts as $1191.25" without a separator, and "Inc.." with a doubled full stop: the text was not found in `src/Index.html`; it may come from server words in `ops/src/receipts/`.
- Reconcile's till card saying "OK" while a cashier line on it says "investigate" (reviewer 5, Dec 3): not traced in `reconGroupDetail_`.
- "Let in by a manager" naming the wrong person: not traced.
- Whether `rpcGetProposedBonuses` carries the week of a proposal (UI-K1).
- Whether a manager may confirm a possible duplicate today (question 23).
- The "Withdrawn (0)" chip at zero (the word exists in `loadCostsTab`'s region; the zero case was not run).
- An offline screen showing old figures with no sign (reviewer 6).
- Anything on WebKit: every reviewer used Chromium. K8's history fix is proven in a model of WebKit's timing, not on an iPhone.
- The reviewers' fixture had a 300-row invented old list; the live list's shape (309 rows, 64 spellings) was not looked at, and must not be: no live data in the repository.

**Where the code disagreed with a reviewer** (the code wins; each card says so): reviewer 4's thresholds for the close check (UI-H1); reviewer 5's `rpcGetOwedSummary` (UI-E1); reviewer 3's "fix kind" on warnings (UI-G1); reviewer 3's manager badge needing no server change (UI-G3); "give a future shift" as page-only (UI-I2); reviewer 1's upload-time store (ADR-0027, L-R); the dead drawer entries (L-N); `payShifts` paying oldest first (UI-K4); the WhatsApp check and wrong-PIN words being server text under parity (UI-K2, L-D).

**Two mock-ups were redrawn.** The store's trading names appeared in reviewer 1's `mock-1-quick-add` and `mock-2-overview` (from the app's default business names); the copies here say "Corner Mart" and "Vape Shop" instead, rendered again from their edited sources at the same width.

## 11. Suggested waves

One wave is one merge to `main` and one production run, after every card in it has landed on the working branch with all checks green.

| Wave | Cards | Phone checks for the owner (Chrome on the iPhone) |
|---|---|---|
| 1. Purchases | UI-A1, UI-A2, UI-B1, UI-B2, L-R (and UI-C1 to C4 if C is picked; UI-L1 if question 1 is answered) | More → Receipts: this month per store and last month; add one slip from the camera in about 5 taps; Undo it; the bookkeeper's file still downloads. |
| 2. Open on what needs you | UI-E1, UI-E2, UI-E3, UI-F1, UI-F4, L-N | Sign in: Today first; tap each line; More is in groups and "Report link" is one tap; a cashier's phone shows their next shift. |
| 3. Back stays in the app | UI-F2 (alone: it changes how Back works everywhere) | Open a screen, a sheet, press Back three times; reload on Sales reopens Sales. |
| 4. Settings and staff | UI-G2, UI-G1, UI-G3, UI-G4, L-A | Settings starts with what needs you; make and share the report link; open a person on Staff; the Audit log reads in words. |
| 5. The till day | UI-H1, UI-J1, UI-I1, UI-I2, L-D | Close a till with an extra digit typed: the check stops it; receive cash as a manager; copy last week on an empty week. |
| 6. Money screens (if K is picked) | UI-K1, UI-K2, UI-K3, UI-K4, L-M | Approve all commissions; pay a week; Daily check opens on the bad days; Sales compares this month with last. |
| 7. Names | UI-F3 (alone, last) | Dates read "Wed Dec 9" and times "8:02 am" on My Shift, Cash with staff, Sales. |
| If picked | UI-D1 to D3 | Purchases → Prices: search "cola". |

Order inside a wave: server cards first (A1, B1, C1), then the page cards that use them. Within the page cards, follow the region table in section 3.
