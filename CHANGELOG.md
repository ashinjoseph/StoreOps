# Changelog

All notable changes to StoreOps are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/), versions `vX.Y.Z`.

## [Unreleased] — v1.0.0

### Foundation (Batch 1)
- Project scaffolding (clasp + git ready)
- `Util.gs` — date, ID, money, shift-time parsing helpers
- `Setup.gs` — 14-tab schema + placeholder rows + menu
- `Staff.gs` — roster CRUD, constant-time login code verification
- `Auth.gs` — token-based sessions, rate-limited login
- `AuditLog.gs` — append-only event log
- `Notifier.gs` — WhatsApp hook scaffold (logs only, ready for future)
- Documentation: README, quickstart, data-model, auth-design

### Shift lifecycle (Batch 2)
- `Attendance.gs` — per-day workday records; openOrPromote, schedule,
  complete (auto from TillSessions), cancel, editActualTimes
- `TillSessions.gs` — per-company reconciliation; open (rejects duplicate
  per company, validates float, auto-creates/promotes attendance), close
  (writes sales, computes variance, auto-completes attendance when last
  session for the day closes), edit (admin override)
- `Sales.gs` — 1:1 with till_sessions; write (idempotent), getDashboard
  (filters + pagination + totals), aggregateByStaffCompany (commission feed)
- `tests/test-cases-batch-1-2.md` — 9-section walkthrough for testing
  setup, auth, full shift lifecycle, edge cases, idempotency, audit log

### Payments + Commissions (Batch 3)
- `Payments.gs` — split into two flows: `payShifts` (chronological
  allocation against unpaid attendance, oldest first, partial supported,
  overpayment rejected) and `payBonus` (settle one bonus, partial
  supported, overpayment rejected). Also `undo`, `undoLastForStaff`,
  `getOwedSummary` (computes shifts owed + pending bonuses).
- `Bonuses.gs` — already in place from earlier work; doc comments
  updated to reference new payment API.
- `CommissionRules.gs` — CRUD for commission rules (create, update,
  deactivate, getRulesFor staff+company+date).
- `Commissions.gs` — weekly commission engine: walks rules, aggregates
  sales by (staff, company), proposes bonuses for sales above threshold,
  writes commission_runs row with totals. Idempotency check prevents
  duplicate runs. Includes time-driven trigger management:
  `installWeeklyTrigger` (Monday at configured hour), `removeWeeklyTrigger`,
  `isTriggerInstalled`. Top-level `commissionsTriggerHandler` is the
  function the trigger fires.
- `Setup.gs` — menu updated with three new items:
  - Run Commission Engine (last week) — manual trigger
  - Install Weekly Auto-Trigger
  - Remove Weekly Auto-Trigger

### Web UI (Batch 4)
- `WebApp.gs` — RPC layer (29 endpoints) with role guards on every
  write. `doGet` entry point serves `Index.html`. Pre-auth RPCs
  (`rpcGetActiveStaffForLogin`, `rpcLogin`, `rpcLogout`) accept no
  token; everything else validates the session and enforces roles.
- `Index.html` — single-page app with bottom tab navigation:
  - **My Shift** — card-based (cstore + vape) dashboard, status pills,
    open/close modals with live variance preview, recent shifts list
  - **Schedule** — weekly grid, swipeable nav, click-to-edit cells
    (admin/manager only), today highlighted
  - **Payroll** — total owed dashboard, per-staff cards, "Pay Full"
    one-tap + custom-amount partial with progress bar, proposed
    commissions panel for admin approval, pay individual bonuses
  - **Sales** — filterable + paginated dashboard with totals strip
  - **History** — payment list with item drill-down, admin can undo
- Role-based tab visibility:
  - Employee: My Shift + Schedule (read-only) + History (own only)
  - Manager: + Schedule (edit) + Sales
  - Admin: + Payroll + History (all + undo)
- Session: `localStorage` remembers last name, `sessionStorage` holds
  token (24h rolling). Refresh recovers state.
- `tests/manual-ui-test-guide.md` — 9-section walkthrough of the real
  UI like a real user (no Apps Script editor needed)

This completes v1.0.0.

### Product Master + reconciliation upgrades (Batch 5)
- `ProductMaster.gs` — thin core product catalog (identity + resolved
  cost/sell/margin) with chunked `CacheService` reads, dedup on
  sku(+unit), and an import pipeline from per-type staging sheets.
- `ProductTypes.gs` — per-type (beer / cigarettes / vape) registry:
  detail sheet + columns, `derivePricing`, `validate`, UI field schema.
  Grocery/other are core-only.
- `Setup.gs` — adds `product_master` + per-type detail sheets, 4
  per-type import staging tabs, and menu items to import each type and
  to migrate an existing flat `product_master` to the per-type layout.
- `ShoppingList.gs` — adding an entry now resolves the product from
  Product Master (single source of truth for name/category/unit/cost)
  instead of free-text entry; `shopping_list` gains a `product_id`
  column.
- `Index.html` — new **Product Master** tab (search, create, edit,
  deactivate, per-type pricing form with live margin preview).
- `Attendance.gs` — `hours_basis` column + `adjustHours` (pin recorded
  hours to the scheduled window or the actual open→close span).
- `Payments.gs` — `payShifts` now blocks on unreconciled scheduled vs.
  actual hours mismatches, with an explicit override that pins the
  affected shifts to actual hours before paying.
- `Reconcile.gs` — validation_results gains `cash_sales`; adds a
  reported-vs-expected total sales check against Clover when available.
- `Sales.gs` — dashboard results include a per-day aggregation (feeds
  the sales dashboard's daily breakdown).
- `scripts/import_product_master.py` + `references/*.xlsx` — Excel →
  staging-CSV pre-processor and its source pricing sheets (beer,
  cigarettes) for the Product Master import.

### Mobile: stop the constant re-logins, faster Shopping List (Batch 6)
- **Sessions now persist.** The token moved from `sessionStorage` to
  `localStorage`. `sessionStorage` dies with the browser tab — which
  mobile browsers discard aggressively — so staff were re-entering their
  PIN constantly even though the server session is valid for 24h and
  auto-renews. Logging in is now a roughly once-a-day event. Logout
  still clears the device.
- **Product Master no longer loads at login.** `prefetchTabs()` was
  fetching the entire catalog (up to 500 products × 24 fields) for every
  role on every app open, including staff who only use the shopping
  list. It is now warmed when the Shopping List tab is opened instead.
- `WebApp.gs` — new `rpcGetProductsForPicker`: an 8-field projection for
  the add-item picker (drops notes, source file, audit columns and the
  derived sell/margin numbers it never showed). The Products tab still
  uses the full `rpcGetProductMaster`.
- **One-tap adding.** The add-item flow was a search sheet plus a second
  quantity sheet — three taps per item, closing fully after each one.
  It is now a single sheet that stays open: tap `+` to add at qty 1, and
  the row becomes a `[− qty +]` stepper. Writes are optimistic and
  debounced (600ms), so repeated taps collapse into one call, and are
  chained per product so an add resolves before a following edit. Adds
  category quick-filter chips.
- **Removing is instant with Undo** instead of a blocking `confirm()`,
  and `✕` / `✎` are now 44px tap targets. `toast()` gained an optional
  action button to carry the Undo.
- Shopping list and picker get their own `@media (max-width:560px)`
  rules — previously only the sales/reconciliation tables were tuned for
  small screens.

### Close-shift input fixes + daily Lotto Reserve log (Batch 7)
- **Amount fields no longer edit themselves.** Every money input in the open
  and close shift sheets was `<input type="number">`, which renders a spinner
  and — the actual bug — responds to the **scroll wheel** while focused, so
  scrolling a long close sheet silently rewrote amounts (one field was found
  sitting at `-0.02`). They are now plain text with `inputmode="decimal"`, so
  phones still get the numeric keypad. New `moneyInput()` / `wireMoneyInputs()`
  helpers in `Index.html` also **clear a field on focus** instead of making you
  select the pre-filled `0` first, strip anything that isn't a digit or a
  single `.`, and restore the resting value on blur — so a field left untouched
  still reads and submits as `0`, exactly as before.
- **Cashback is retired from the close sheet.** The store no longer pays
  cashback, so the field was one more box to tab past on every close. New rows
  write `0`; the `cashback_paid` column and every calculation that reads it
  stay, so historical sessions still recompute correctly.
- **Lotto reserve is now tracked daily.** On heavy lotto days the payouts
  exceed what the drawer has taken, so cashiers pay winners out of a separate
  pot kept in the store. Nothing recorded that pot. The CSTORE close sheet now
  asks for the reserve counted — pre-filled with the **last known balance**, so
  a blind submit records the truth rather than an optimistic $500.
- **The extra reserve fields only appear when they mean something.** A normal
  close, with the pot untouched at $500, shows neither. The *reason* field
  appears once the closing balance isn't the expected one, and is required from
  then on.
- **Refilling the pot is a button, not a sum to work out.** When a previous
  shift left the pot short, the close sheet offers *"Move $300.00 from till
  into reserve"* — one tap, stating the amount, with an editable field
  appearing only if a different amount actually moved. It shows as soon as
  there's a deficit rather than waiting for the drawer count, and caps itself
  once that count exists, saying so — *"Pot is $300.00 short, but only $150.00
  is spare above the $250.00 float"* — instead of quietly offering less. The
  transfer is opt-in: nothing is recorded as moved until the button is tapped,
  because a pre-filled amount recorded cash leaving a drawer that may never
  have been opened.
- **The offer is capped by what the pot is actually missing.** It was capped
  only by the carried deficit and the spare cash, so hand-correcting the count
  to $500 still moved another $300 in — closing at $800 and then demanding a
  reason for it. Correcting the count now withdraws the offer instead.
- **"Reserve counted" is the pot as you count it**, before moving anything in;
  the closing balance is derived as `counted + moved in` and shown in the
  summary. The form previously wrote a computed value back into that field,
  which fed back into itself and made a wrong figure impossible to spot.
- **A payout made during the current shift is deliberately not offered a
  transfer.** The POS cash figure is already net of it, so the drawer is short
  by that amount already — refilling the pot at close is a wash, and recording
  it would take the same money off the banked cash twice. Only a deficit
  carried in from a previous shift can be moved, and it caps the offer.
- **The close sheet states the balance it is working from** — *"Reserve was
  $200.00 at close on Aug 12"*. The top-up row had been silently suppressed by
  a stale cached balance with nothing on screen to explain it; its visibility
  no longer depends on anything the cashier can't see. The float value is now
  handed over from the card that rendered the Close button, so an in-flight
  fetch can't suppress the row either.
- Closing or opening a shift refreshes shift state with `force`. Without it the
  next close sheet could read a `TTL_LIVE` cache up to 60s old and pre-fill the
  reserve from pre-close state — the cause of the missing row.
- **The last known balance is now looked up directly, not through the log.** It
  came from the newest entry of the 14-day reserve log, so it inherited every
  way that list can come up empty — and the close sheet then announced *"no
  previous count on record"* and assumed a full pot, which silently zeroes the
  carried deficit and makes the top-up row unreachable. `lastReserveCount_`
  scans closed cstore sessions directly, with no date window: the pot's last
  count predates any window after a quiet fortnight, and the balance shouldn't
  depend on how far back a list happens to show.
- **The balance chains shift-to-shift, not day-to-day.** Ordering is by
  `end_time`, so a shift that runs past midnight is placed by when it actually
  closed, and a second cashier the same day inherits what the first one left.
  Equal keys tie-break on sheet row: rows are appended in the order they
  happen, and a stable sort was otherwise handing back the *older* of two
  shifts that closed in the same minute.
- **A blank reserve cell is no longer read as `$0.00`.** Sessions closed before
  the migration have no reserve recorded at all; as the newest row, one would
  have reported the pot as empty. They're skipped — by the balance lookup and
  by the log — so "never counted" stays distinct from "counted zero".
- **Date cells are parsed, not discarded.** `rowToRecord_` kept a date only if
  the cell was already a `Date`, so a column formatted as plain text turned
  every session into one with no date — and every date-range query drops those.
  That empties the reserve log and Recent Shifts together, with nothing to
  explain it. Strings are now parsed (a bare `yyyy-MM-dd` at local midnight, so
  it can't slip to the previous day). Closed-status checks are
  case-insensitive, for sheets edited by hand.
- `getForDateRange` end bounds use `Util.endOfDay`. Passing midnight meant any
  date cell that read back with a time component — which happens whenever the
  spreadsheet's timezone differs from the script's — dropped today's sessions
  from the reserve log and from Recent Shifts.
- **Config keys reach sheets that already exist.** `setupConfigSheet_` returns
  early on an existing config tab, so every key added after a spreadsheet was
  first set up — `lotto_reserve_default` among them — never landed in it, and
  the code ran on its in-code fallback with nothing to edit. New
  **StoreOps → Sync config keys** appends whatever is missing, leaving existing
  values alone; First-time Setup and the lotto migration both call it, so the
  one click that turns lotto on also puts its $500 in the config tab.
- `open_` leaves the lotto columns blank for non-CSTORE rows instead of writing
  `0`, which made vape sessions look like they had a reserve.
- **One shift per person per till per day is now enforced at open.** The
  session id is derived from (date, staff, company), so a second open wrote a
  duplicate id; closing it resolved to the first row, found it already closed,
  and refused — leaving a session stuck `open` for ever, which then blocked
  *everyone* from opening that till. It's rejected up front instead, naming the
  existing session.
- `TillSessions.gs` — `till_sessions` gains `lotto_reserve_counted`,
  `lotto_topup_from_till` and `lotto_reserve_note` (cols 19-21). **The reserve
  never affects the till variance.** Payouts came out of the pot, not the
  drawer, and the POS cash figure is already net of them. A refill happens
  after the drawer has been counted and reconciled, so the top-up comes off
  `cash_removed_at_close` — the takings banked — and leaves `expected_cash`
  alone. `getLottoLog()` returns the last 14 days for the UI.
- **My Shift** shows the current balance on the CSTORE card (with a "short $X"
  marker) plus a collapsible reserve log — visible to every role, since any
  cashier who might pay out of the pot needs to know what's in it.
- **The close sheet says where the counted cash goes.** The drawer is counted
  once and then splits three ways, but the summary stopped at the count — so on
  a refill day the banked figure quietly dropped by the transfer with nothing on
  screen to account for it. A new line reads *"$250.00 float · $300.00 reserve ·
  $100.00 banked"*, and flags itself if a hand-typed transfer would bank a
  negative. **The variance math is unchanged**: the drawer is counted before the
  cash moves, so `expected = opening + sales` measured against that count stays
  the honest reconciliation, and `cash_removed_at_close` already nets the
  transfer out.
- **The reconcile WhatsApp carries the reserve every day**, not only when
  something moved — a balance nobody can see is a balance nobody checks. The
  cash block gains the same destination line, and the pot gets its own:

  ```
  💵 *Cash - recorded / counted*
  $650.00 / $650.00   var +$0.00
  ↳ float $250.00 back · reserve $300.00 · banked $100.00

  🎟 *Lotto reserve*   $200.00   ⚠️ short $300.00
  ↳ 400 paid
  ```

  A short pot carries the cashier's own reason, which is the only thing that
  explains it to whoever reads the message. `whatsapp_template_shift_close` is
  approved at Meta with exactly nine parameters, so the reserve rides inside the
  existing cash parameter rather than taking a tenth — nothing needs
  re-approving, and it works the moment it deploys.
- The reserve balance is read once per reconcile from `getLottoLog`, not summed
  across the day's sessions: the top-up is a flow and adds up, but the pot is a
  balance and doesn't. It attaches only to the merchant group that holds cstore.
- `shift.closed` audit lines name the reserve and any transfer, so the log reads
  without opening the sheet.
- `Setup.gs` — new `lotto_reserve_default` config key and a one-shot
  **Add lotto reserve to till_sessions** migration for existing sheets.
  Until it runs, `getAll_` reads only as wide as the sheet actually is and the
  lotto UI stays hidden, so the code is safe to deploy before the migration.
- Vape close is unchanged, and lotto never reaches the `sales` sheet — a
  payout is not a sale, and mixing it in would corrupt commissions and the
  Clover reconciliation.

### Cash handling — the other half of the drawer (Batch 8)
- **Cash that leaves the drawer is now tracked to the person carrying it.**
  Every close already computed `cash_removed_at_close` — the count, less the
  float that stays for tomorrow, less anything moved into the lotto reserve —
  and then forgot about it. That is real money in someone's pocket, and the
  business had no answer to *how much of our cash is out with staff right now,
  and with whom*. It accumulates against the cashier, shift by shift, until a
  handover discharges it.
- **A handover names who recorded it, and that line is never hidden.** There is
  deliberately no confirm step: either the cashier or the cash manager records
  the movement and it takes effect immediately. What makes it trustworthy is
  attribution — *"recorded by Jaigy · 8:02 PM"* sits on every row in both views,
  uncollapsed, because with no handshake that line **is** the acknowledgment.
  When one person says they handed cash over and the other says they didn't, the
  tab is the record.
- **Handovers settle specific shifts, oldest first.** A partial handover fills
  each session before moving to the next, so "which shift's cash is still out"
  has an answer rather than just a total. The split is previewed live in the
  sheet as the amount is typed — visible *before* submitting, not discovered
  afterwards. Same walk `payShifts` uses against unpaid attendance.
- **Handing over less than the full balance requires a reason**, and the reason
  field only appears once the amount is short — the show-on-need rule the lotto
  reserve reason already follows. Handing over *more* than the balance is
  refused with the real figure named, which is what keeps a balance from going
  negative.
- **A void keeps the row.** `Payments.undo` deletes; this doesn't. The status
  flips to `voided`, the allocation reverses because voided rows stop counting,
  and the mistake stays legible with who made it. A ledger that exists for
  conflict review can't quietly delete its own evidence.
- **The reserve was already accounted for, and still is.** The lotto top-up
  comes off `cash_removed_at_close` and nothing else, so a refill day leaves the
  cashier carrying $100 instead of $400 while `closing_variance` stays $0.00. A
  payout made during the shift never enters the arithmetic at all — it came out
  of the pot, and the POS cash figure is already net of it. **No close maths
  changed in this batch.**
- **A short drawer is not a credit.** If a count comes in under its own float,
  `cash_removed_at_close` is negative; those sessions are skipped rather than
  summed. Adding them would let a till shortfall quietly *reduce* what a cashier
  owes, turning a loss into a discount — and `variance_status` already handles
  shortfalls. Unlikely in practice, since the reserve exists for exactly that
  case, but cheap to guard.
- **"Banked" is now "in hand"**, on the close summary, in the reconcile message
  and on the close notice. It was never banked — it is being carried until
  someone hands it over. One word for one thing, in all three places it is read.
- `shift.closed` notices name it too: *"closed cstore shift, $0.00 variance,
  lotto reserve $500.00 (+$300.00 from till), $100.00 in hand"* — guarded like
  the reserve clause, so a close that took nothing out stays silent about it.
- **My Shift shows what you're carrying** with a tap through to the tab, so the
  balance is discovered rather than hunted for in the More drawer.
- The cash manager is **one named person in config** (`cash_manager_staff_id`),
  not a role and not hardcoded. When he works a shift himself he holds that
  shift's cash like anyone else and records a handover to himself — `from == to`
  is an ordinary row, and his own balance sits above the roster so he can't scan
  past it.
- Cash still out after `cash_handover_stale_days` (default 7) is flagged in its
  own block on the manager's view — a thing to act on, not a badge to scan for.
- `Setup.gs` — new `cash_handovers` + `cash_handover_items` tables and a
  **Add cash handling tables** migration. Until it runs, `sheetsExist_()` is
  false, every RPC returns `{enabled:false}` instead of throwing, and the tab
  hides itself — so this deploys safely ahead of the click.
- Privilege is resolved server-side from the session, never from the client: an
  employee gets their own balance and nothing else, and asking
  `rpcGetCashHandoverHistory` for someone else's rows quietly returns their own.

### Reconcile message rebuilt on 13 parameters (Batch 8)
- **The nine-parameter template is replaced by `shift_close_v2`.** Parameter 5
  had become a dumping ground — cash recorded/counted, the variance, the
  destination split and the whole lotto reserve were crammed into one value,
  because the approved template had no room for a tenth. That produced exactly
  the line nobody could read. Thirteen parameters now carry one fact each and
  the template owns the layout.
- **Two facts the message never carried:** who worked the till (`{{4}}`), and
  who is carrying the day's cash (`{{8}}`) — the latter naming both today's
  takings per person and how much is still out across the business, with a
  flag when anything has been held past `cash_handover_stale_days`. Today's
  movement and the standing balance answer different questions, so both appear.
- The cash variance now carries its own ✅/⚠️ mark rather than sitting bare, and
  the Clover-unavailable status says what it cost you — *"cards not verified"* —
  instead of just naming the outage.
- Parameter 9 reads `not tracked on this till` for a vape-only day or a
  pre-migration sheet. A fixed template can't drop a section the way the plain
  text does, so it says so rather than sending a bare dash.
- `docs/whatsapp-template-shift-close.md` — the body to paste into Meta, sample
  values taken from real harness output, the good-day/bad-day shape of every
  parameter, and the structural rules the layout satisfies (no leading or
  trailing variable, no two variables adjacent — which is why `Result:` sits in
  front of `{{13}}`).
- Deploying before the new template is approved costs the message, not the
  data: Meta rejects the send on a parameter-count mismatch, `dispatch_` mutes
  it, and the reconciliation still runs and still writes its row.
- **"All matched" now checks the cash too.** The status tested the card
  difference *only*, so a drawer $40 short still reported ✅ All matched as long
  as Clover and the cashier agreed on cards — the one line most people read,
  saying the one thing it hadn't checked. It now fails on either and names
  which: *"⚠️ cash short $40.00 · cards off $12.00"*. The `{{5}}` total-sales
  difference is deliberately left out of the roll-up: it is a derived
  cross-check that already contains the cash variance, and folding it in would
  flag the same shortfall twice.
- **Cash in hand names people.** *"$1240.00 still out with 2 people"* said there
  was something to chase without saying who to chase. It lists holders by name
  with their balances, and falls back to today's takings marked `(today)` where
  the cash handling tables aren't set up yet.
- The cards block is labelled `Clover / cashier` so the two figures in each row
  are identified rather than inferred.
- **One sign convention across the whole message.** Every line now reads
  *claimed / measured (var = measured − claimed)*, so negative always means
  less is there than was claimed. Total sales was subtracting the other way, so
  a $40 short drawer read `+$40.00` on one line and `cash short $40.00` two
  lines below — the same event with opposite signs, which reads as a
  contradiction rather than a reconciliation. Cards had the same inversion
  hidden differently: displayed `Clover / cashier` but differenced
  `cashier − Clover`. Both are realigned; the stored `card_variance` column
  keeps its original direction so the sheet doesn't change meaning halfway
  through its history.

### Sales and Reconcile split, plus a report anyone can open (Batch 9)
- **Sales and Reconcile are two tabs now.** A reconciliation panel was pinned to
  the top of the sales dashboard, so neither could grow: Sales couldn't gain the
  trend work below, and Reconcile couldn't become the daily-control view it
  wanted to be. They answer different questions on different cadences.
- **The reconcile table stops mixing units.** It read `Cash Δ` beside absolute
  `Card` and `Clover` — a delta and two levels in one row, with nothing to
  compare across. Cash and cards now both read *claimed / measured (var ±$X)*,
  the same convention the WhatsApp message uses, and a harness asserts the two
  produce identical figures **including sign** so they can't drift apart again.
- **Four insights on the Sales tab**, each answering something a corner store
  actually acts on:
  - **Trend** against the previous equal-length window, with a 7-day rolling
    average so a noisy Tuesday doesn't read as a decline.
  - **Part of month** — days 1-10 / 11-20 / 21-end, which is where the payday
    and cheque cycles show up.
  - **Day of week**, naming the busiest and quietest, so staffing can follow the
    real week.
  - **Cash share of takings**, and whether it's drifting — the number that
    decides how much float is needed and how much ends up in someone's hands.
- **Averages divide by days that traded, not calendar days.** A week the shop
  was shut would otherwise read as a collapse in trade rather than an absence of
  it, which is the same arithmetic mistake that makes seasonal businesses look
  like failing ones.
- **Short ranges say so instead of drawing a line.** The rolling average needs 7
  days and the month split needs a full month; below that the block explains why
  it's empty. A trend line through three points looks exactly as authoritative
  as one through ninety.
- **Percentage-point changes are labelled as points.** Cash share moving 50%→60%
  reports `+10 pts`, not `+20%` — the classic way this number gets published at
  twice its real size.
- **A 7-day report anyone can open, no login.** `?v=recon` on the deployment URL
  serves a read-only page: who is carrying cash and how much, how the lotto pot
  moved day by day with the cashier's reasons, and whether each day reconciled.
  The reconcile WhatsApp links to it, so checking a figure no longer means
  finding a PIN.
- The report's data is **inlined into the page at render time**, so serving it
  creates no RPC reachable without a session — the only thing exposed is one URL
  returning one document. Each section is wrapped: a sheet that hasn't run a
  migration reports that section unavailable rather than failing the page, and a
  failed build never puts a stack trace in front of an anonymous visitor.
- The link is a **static URL button** on the template, not a 14th body
  parameter — so it rides the same Meta submission instead of costing a second
  approval, and `Notifier` needs no change to send it. Blank
  `public_report_url` sends no link rather than a dead one.
- `doGet` routes on `?v=`; an unknown value falls through to the app so a
  mangled link lands somewhere useful. `?days=` is clamped 1-31, and coerced
  before clamping — `Number('abc')` is `NaN`, which survives both `Math.max` and
  `Math.min` and would have rendered an empty report.
- Fixed: the insights baseline window stepped by milliseconds, and callers pass
  an end of `23:59:59`. That put `prevStart` a second after midnight and dropped
  any row stamped at exactly midnight — which is how every date in the sheet is
  stored. It steps whole days by date component now, which is also correct
  across a DST boundary where 86400000ms is not a day.
- `Setup.gs` — new `public_report_url` config key. The report needs the
  deployment set to *Execute as: Me* / *Anyone*; a console setting, not code.

#### Fixed after the first test deployment

Three defects that only a live deployment could surface — all of them in the
wiring between layers, which is exactly where the module-level harnesses do not
look.

- **The public report showed nothing at all.** `Public.html` inlined its payload
  with `<?= ?>`, the *escaping* scriptlet, so the JSON arrived contextually
  escaped and `DATA` parsed as a string. Every property read came back
  `undefined`, and the page rendered as three "unavailable" cards — a failure
  that looks like a built page rather than a broken one. Now `<?!= ?>`, with
  guards on each section so a genuinely missing one costs a card and not the
  document.
- **The sales insights never arrived.** `rpcGetSalesDashboard` re-shapes the
  dashboard result by hand (`totalCount` → `rowCount`), and the hand-written
  projection silently dropped `insights` — computed on every request for the
  whole of the first deployment, then thrown away one line before the client.
- **The default range hid an insight it was meant to show.** Time-of-month
  suppresses below 28 trading days, so a fortnight default guaranteed that card
  read "needs a full month" on every first load. The default is 30 days, chosen
  so all four cards have enough behind them to say something.
- A `wiring` suite now covers both seams: the dashboard RPC must forward every
  field the UI reads — discovered from `Index.html` rather than hardcoded, so a
  new `data.foo` fails until the RPC sends it — and `Public.html` must inline
  its payload unescaped. Both assertions were confirmed to fail against the
  original code before being kept.

#### Read-path performance, once real data was in (Batch 10)

The app felt slow after the catalog went from 152 to 374 products. The rendering
was not the problem — the picker caps at 40 rows and the Products tab at 200.
Every cost was a sheet read.

- **`Sales` had no row cache.** `getAll_` re-read the entire sheet on every call,
  and one dashboard load calls it twice: once for the visible range, once inside
  `buildInsights_` for the baseline window. Every other module already solved
  this — `TillSessions._tillCache`, `CashHandling._handoversCache` — so Sales now
  carries the same per-execution cache. Measured: 2 full reads per dashboard load
  down to 1.
- **Adding that cache created a trap, so it is tested.** `write_` ends by
  re-reading through `getForSession_` to return the saved row; against a warm
  cache that returns the *pre-write* record, or nothing at all for a new row. The
  write busts the cache, and three assertions fail if that bust is ever removed.
- **The import re-read `product_master` twice per created row** — once to dedup,
  once to return the created record — against a catalog growing as it ran.
  Measured on 222 rows: **667 full reads**. It now keeps its own name index,
  updates it as rows are created, and busts the cache once at the end: **1 read**,
  with identical insert/skip results and in-paste duplicate handling unchanged.
- **The sales default window was decided by a race.** `prefetchTabs` and
  `loadSalesTab` both seeded `state.salesFilters` — the same object — with
  different windows, so whichever fired first won, and prefetch (1.2s after
  login) usually did. That quietly capped the range at 7 days and kept the
  time-of-month card permanently below its 28-trading-day floor. One
  `seedSalesFilters_` now serves both, at 60 days, which clears every insight
  threshold with margin.
- `perf` and `import-perf` suites assert the shape of the cost — reads staying
  constant as the batch grows — rather than a wall-clock number, so they stay
  meaningful anywhere. Both were confirmed to fail against the previous code.

### Sales split by company, without losing the consolidated view (Batch 11)

85 days of production data (262 sessions, 84 trading days, $182,383) showed the
two tills barely move together — **daily correlation 0.36**, and only **0.26**
once the shared Mon–Sun rhythm is removed from both series, so a quarter of even
that was the weekly cycle rather than the two tills responding to the same
customers. Vape's share of the day swings between 2.7% and 26.7% around a 12.0%
median, so at 12.7% of revenue a 25% move in vape shifts the combined line about
3%: invisible on the only chart that existed.

They differ structurally too, not just in size — cstore takes **50.4% of its
revenue in cash against vape's 30.7%**. That is a real difference in cash
exposure, though it is not what makes cstore 92% of the cash removed at close:
cstore is 87.3% of revenue, and the mix difference accounts for only about
4.6 points of the gap.

- **A segmented All / Cstore / Vape control** on the Sales tab, defaulting to
  All so the consolidated view stays the landing page. It replaces the company
  dropdown rather than joining it: two controls driving one filter disagree the
  first time only one is set, and the toggle applies immediately while the
  filter card waits for *Apply*.
- **Insight cards carry a cstore/vape strip**, so the comparison is visible
  without switching views. Suppressed when filtered to a single company — a
  side-by-side of one is a fact with extra furniture.
- **Per-day totals are rendered once.** The tab drew a bar chart of daily totals
  and then an accordion repeating the same dates and totals underneath. The bars
  are now the only place those numbers appear, and remain the day selector; the
  session drill-down opens beneath the chart for the selected day.
- **Bars are stacked by company**, cstore base and vape on top, so the
  consolidated chart answers "how did we do" and "which side of the business did
  it" at once. Each day's segments are asserted to sum to its bar.
- **The same toggle on Cash Handling**, splitting what each person holds. It is
  a *view* filter and never a settlement one: recording a handover still walks
  that person's shifts oldest-first across both tills, and a test asserts the
  allocation crosses companies (`cstore → vape → cstore`) rather than draining
  one. Filtering the view while settling only that company would age cash
  silently in the till nobody was looking at.
- All of it is computed from rows already loaded, so `getDashboard` still costs
  the single sheet read the previous batch got it down to.

#### Corrected while building this

An earlier pass reported Saturday as the best weekday with a 77% spread. That
was averaged **per session** — "which shift is busiest" — not per trading day,
which is what the dashboard computes and what the business question actually
is. Per trading day, **cstore peaks Friday ($2,191) and vape peaks Tuesday
($333)**, both troughing Sunday. Peak against trough that is a **42% spread for
cstore and 92% for vape** — the earlier text attached the 42% to a clause about
both companies, which badly undersold vape. Saturday has the largest individual
sessions but runs only 1.17 of them a day against Friday's 1.69.

The `realdata` suite caught it: it runs the dashboard over the real production
rows and pins figures computed independently from the workbook, so a plausible
answer is not enough — it has to be the same answer. The corrected reading is
the more useful one anyway: Saturday carries the most money per shift on the
fewest shifts, which is a staffing observation the per-session average hid.

#### Corrected again, after an independent audit

A second pass recomputed every published figure from the workbook. The code was
right; some of the prose was not.

- **The time-of-month comparison mixed two formulas.** "9% versus 42%" put
  `(max−min)/max` against `peak/trough−1`. Like for like it is **10.0% vs 41.8%**
  (peak/trough) or **9.1% vs 29.5%** ((max−min)/max). The contrast is real; the
  published pairing was the most flattering non-comparable one.
- **Vape's per-day share maximum was an artefact.** The 28.9% peak came from a
  day where a cstore session was recorded with all six tender fields at zero, so
  vape's share was high because cstore's sales were missing. The honest range is
  2.7%–26.7%.
- Sales per labour hour: median $155.72 and 1,162.2 hours hold; the p10/p90
  quoted ($110.17 / $203.49) are nearest-rank — linear interpolation gives
  $110.55 / $202.95.

**Three data-quality problems the audit surfaced, which are the sheet's rather
than the code's:** three sessions closed with every tender field at zero while
their tills removed $435 and $215 in cash — **$650 that provably crossed the
counter is missing from recorded revenue**, so every figure here is low by about
0.36%. And 2026-08-02 carries 14 paid labour hours with no till session at all.

### The public link becomes the sales dashboard (Batch 12)

`?v=recon` answered "does the money add up" — an operational question, for
people who chase variances and already have logins. The public link is better
spent on "how is trade going", which is what owners and stakeholders want and
the one thing they cannot see anywhere else.

- **New `?v=sales`, alongside `?v=recon` rather than replacing it.** `doGet`
  already branched on `?v=`, so both views exist under one URL scheme and the
  operational report stays reachable for anyone who wants it.
- **The WhatsApp link now points at sales.** The shift-close message already
  carries the reconciliation itself, so a second copy behind a tap added
  nothing. `shift_close_v2` has not gone to Meta yet, so relabelling the button
  from "View 7-day report" to "View sales dashboard" costs nothing.
- **60-day window**, because the insights have floors — the time-of-month split
  needs 28 trading days — and a shorter default would greet every reader with
  cards explaining why they are empty. `?days=` clamps 1–365.
- Same no-login contract as the reconcile report: **the payload is inlined at
  render time**, so serving the page opens no RPC and the only thing reachable
  is the one document.

**Aggregates only, and that is the point.** The page carries totals, the daily
chart stacked by till, and all four insight cards with their per-company splits.
It does **not** carry session rows, cashier names, staff or session IDs, or the
free-text notes a cashier typed. The reconcile report names staff against cash
amounts — reasonable to send to five known numbers, unreasonable to leave on a
URL that can be forwarded onward and cannot be rotated without redeploying. Nine
assertions in the `public-sales` suite check the absence of each of those fields
against the real production payload, because on a public page the things that
are *not* published matter more than the things that are.

One consequence worth stating plainly: the page shows revenue and cash share,
which together indicate roughly how much cash a corner store handles and when.
That was already true of the report it replaces — which additionally said who
was carrying it, by name — so this is a net reduction in exposure, but it is a
deliberate choice rather than an accident.

#### Fixed: a comment about the scriptlet broke the scriptlet

Both public pages died with `SyntaxError: Unexpected token ')'` blamed on
`WebApp.gs` at the line calling `.evaluate()` — a file that is entirely valid,
and which `node --check` passes.

Apps Script templating is a **text preprocessor**. It scans the whole file for
scriptlet delimiters before any of it is HTML or JavaScript, so it cannot see
JS comments. The comment written to explain the force-print scriptlet contained
the delimiter itself, which opened a scriptlet that swallowed everything up to
the real closing tag — taking the actual payload expression with it. Three
openers in a file that must contain exactly one.

The error is attributed to `WebApp.gs` because that is where `.evaluate()`
compiles the template, which is what makes it hard to find: the reported file
and line are both innocent.

`Public.html` carried the same defect from the moment the comment was written,
so **the reconcile report has been broken since PR #4 reached production**. It
went unnoticed only because the WhatsApp button that links to it has not been
submitted to Meta yet, so nothing has actually opened the URL.

A `template-guard` suite now asserts that each templated page contains exactly
one scriptlet opener and one closer, that it is the force-print payload form,
and that nothing appears before it. It builds the delimiters at runtime so the
test cannot trip its own rule, and it fails 4 assertions against the broken
commit.

#### The day chart opens on the newest days

The track is built oldest-first and scrolls, so over a 60-day window it opened
hard left on the oldest day — while the day selected by default, and rendered
in detail underneath, was the newest. The selected bar was simply off-screen.

- **Nothing selected → the far right.** The newest days are what a reader wants
  first; older ones are a scroll back.
- **A selection off-screen → centred**, so tapping a bar always brings it into
  view.
- **A selection already fully visible → left exactly where the reader put it.**
  Re-rendering replaces the chart's markup and wipes its scroll position, so the
  position is captured before the swap and restored after; without that, every
  tap would yank the chart sideways even when nothing needed to move.

The arithmetic lives in `chartScrollTarget_`, which takes plain numbers and
touches no DOM, so the behaviour is asserted rather than eyeballed — including
that a bar ending one pixel inside the viewport is left alone while the next one
along is re-centred.

The public sales page gets the same treatment, minus the selection logic: it
opens on the newest days and lets the reader scroll back.

#### The public chart shows its amounts

The in-app chart prints each day's total above its bar; the public one didn't.
Not by design — `compact()` was written into `PublicSales.html` and then never
called, so the page shipped with a formatter it had no use for. Without a label
the bars are shape only, and the page has no accordion underneath to read the
figures off: the tooltip was the only way to get a number out of it, which on a
phone means no way at all.

Each column now carries `$2.0k` / `$960` above the bar, the same abbreviation
`compactMoney` uses in the app, so the two charts read identically. The column
widens 30px → 34px to fit four characters, and gets `justify-content: flex-end`
so the label sits on top of its own bar rather than floating at chart height —
without it a short day's label hangs in space well above the bar it belongs to.

A `public-chart` suite now runs the page's real `chart()` in a sandbox, lifted
out of the HTML rather than copied, and asserts the label on every column, in
the single-company view, and on a zero day. It also re-checks that the stacked
segments still sum to the bar height, since the label changed the column's
layout. It fails 6 assertions against the commit before this one — including
"chart body calls compact", which is the assertion that would have caught the
dead formatter in the first place.

386 assertions across 20 suites.

### Lotto payouts bigger than the day's takings (Batch 13)

A large win paid at the counter is cash leaving the drawer, and the close sheet
had nowhere to put it. `cash_sales` refused a negative, so a shift that sold
$200 and paid out $500 could not be recorded at all — and the reserve, counted
separately, reported a shortfall for the same money. One movement, wrong in two
places, with no way to reconcile either.

#### Payouts are netted into cash sales

The decision — taken deliberately, with the cost understood — is to net the
payout: that shift enters **−$300**. Sales figures take the hit on payout days.
Heavy payouts are occasional, and the alternative was a reconciliation that
never closes.

`cash_sales` may now go negative, but **only on cstore**, and only in that one
field. The close sheet's money inputs strip a minus from everything else, which
is the guard that caught a real bug once; it stays on the other six. A vape
till has no payout mechanism and no pot to fund one, so the server rejects a
negative there rather than accepting a typo.

#### The reserve reconciles it, and it is derived rather than typed

```
reserve_at_start = previous.lotto_reserve_counted + previous.lotto_topup_from_till
reserve_fed      = reserve_at_start − this.lotto_reserve_counted

expected_cash    = float + cash_sales + misc_cash + reserve_fed
```

No new column and no new input. The cashier already counts the pot, so what it
fed the drawer is **measured**, not declared — one less number to get wrong, and
it cross-checks itself against a physical count.

The `+ topup` term is load-bearing: the pot is counted *before* any till-to-
reserve move, so a topped-up pot holds counted + topup. Reading `lastCounted`
alone understated it by exactly the top-up — a pre-existing defect that also
made the close sheet pre-fill the wrong starting balance. `getLottoLog` now
publishes `lastOpening` and both sides use it.

#### Which pot paid the customer does not matter

The first design required that the reserve never pay a customer directly. That
restriction turned out to be unnecessary — the arithmetic is source-agnostic:

```
drawer  = float + gross_sales + transfer − paid_from_drawer
fed     = transfer + paid_from_reserve
entered = gross_sales − paid_from_reserve − paid_from_drawer

float + entered + fed  ==  drawer         (paid_from_reserve cancels)
```

Verified over 200,000 randomised shifts: zero mismatches. So the rule at the
counter is one line with no exceptions — **net every payout into cash sales,
whichever pot it came out of** — and it is printed next to the field that needs
it. A cashier holding a $500 winner does not have to reason about which pot
they are allowed to open.

Both conventions reconcile from the same code path: draw $50 and close the
drawer at zero, or draw $300 and restore the float. The code derives the
transfer from the counts and does not need to know which you use.

#### Two guards, both before the write

- **Negative `cash_sales` off the lotto till** is rejected outright.
- **A negative `expected_cash`** is rejected: no drawer holds less than nothing,
  so with `reserve_fed` in the formula it can only mean a movement went
  unrecorded — almost always a pot count not updated after cash was drawn from
  it. The message says so.

Both run *before* `Sales.write`, which previously sat ahead of the variance
maths. A throw after it would have left a sales row against a session still
open.

#### What a person reads

- `compactMoney` and its public twin took `Math.abs` and would have printed a
  −$300 day as **$300** — the day rendered as its own opposite. Both keep the
  sign now. The bar geometry was already safe: heights are floored by
  `Math.max(3, …)` and stacks are guarded on `total > 0`.
- Insight bar widths clamp at 0 rather than emitting `width:-12%`, which is not
  a valid length.
- The close summary shows *"$50 drawn from reserve"* when the term is non-zero,
  so the expected figure doesn't look like it disagrees with float + sales.
- **The cash-destination line no longer claims a float went back when it
  didn't.** A drawer closing below its float now reads *"$250 below the $250
  float · nothing in hand"* on both the close sheet and WhatsApp `{{7}}` —
  previously it said "$250.00 float · -$250.00 in hand". `CashHandling` already
  skipped negative `cash_removed_at_close`, so the handover ledger was never
  affected; only the sentence was wrong.

#### Verification

Two new suites. `lotto-payout` drives real opens and closes through the module:
the scenario both ways, the payout made entirely from the pot, a 400/100 split,
two untouched-day regressions, a genuine $50 loss that must still surface as
variance rather than be absorbed, the top-up term, an empty reserve history, and
both guards including that no sales row is written when one fires. `lotto-ui`
covers the label sign, the per-field minus rule, the counter text, and the
destination line. They fail 24 and 22 assertions respectively against the
commit before this one.

455 assertions across 22 suites.

#### Still open, and only the sheet can close it

A payout **nobody records** is undetectable — `expected_cash` exceeds the drawer
by exactly the unrecorded amount and looks like a plain shortfall. No formula
finds an event that was never written down.

Worth noting against the standing cash-variance question: cstore, which sells
lotto, runs a median variance of **−$4.65** across 131 sessions with 73 negative;
vape, which does not, sits at **$0.00** with 48 sessions exactly zero. The till
that pays out is the one that drifts. Not proof, but the first hypothesis to
test now that payouts have somewhere to go.

#### A sign button, because no phone keypad has a minus

Negative cash sales worked on a desktop and were unreachable on a phone. The
close-sheet money fields are `inputmode="decimal"`, and neither that nor
`type="number"` puts a minus key on the iOS keypad — so the one figure allowed
to go below zero could not be entered on the device every cashier actually uses.

Cash sales now sits beside a **sign toggle**, rendered only on the lotto till.
The field keeps its numeric keypad; the sign becomes a control rather than a
keystroke. The button mirrors the field instead of holding state of its own, so
typing a `-` on a desktop keyboard lights it up exactly the same way, and it
turns solid when negative — a minus one character wide is easy to miss on the
figure that decides the whole reconciliation.

Tapping it on an empty or zero field arms the sign rather than leaving `-0`
behind, so the next keystrokes land negative. Every other money field keeps the
minus guard it has always had.

The instruction about entering payouts in Cash sales is gone from the close
sheet. It explained a rule the arithmetic already enforces, on a screen where
the reserve section is long enough already.

A `sign-toggle` suite pins the control to the lotto till, asserts the keypad was
not swapped for a text keyboard to get the minus, and runs the flip arithmetic
over the cases that bite — `-0`, a bare armed `-`, and flip-twice being the
identity. It fails 12 assertions against the previous commit.

459 assertions across 22 suites.

### cstore moves to ePOS: one card figure, no Clover (Batch 13)

cstore's till is now an ePOS. It reports **one card total** instead of a
credit/debit split, and it takes **no Clover payments at all** — so there is
nothing left to reconcile the cards against. vape is unchanged: Clover connected,
split reported, checked as before. Every change below is per company.

#### The schema adds columns rather than repurposing them

`sales` gains `card_total_sales` (17) and `misc_card_sales` (18). The
credit/debit columns keep every historical value.

Writing the single total into `credit_card_sales` would have been simpler and
would have made every report say *"Credit $1,240 · Debit $0"* for cstore — a
statement about the world that is false, and one that makes 262 rows of real
history indistinguishable from the new shape. The columns are **mutually
exclusive per row** instead, so

```
total = cash + credit + debit + card_total + misc
```

is correct on both sides of the migration **with no date logic anywhere**.

**Blank is not zero.** A blank `credit_card_sales` means *"this till reported one
figure"*; a zero means *"it split its cards and took nothing on credit"*.
`numOrNull_` preserves the distinction and `cardSplit` exposes it per row —
derived from the row itself, never from today's config, because the same till
reports both shapes across the boundary.

Which shape a till uses is `<company>_card_split` in config, defaulting to
`true`, so an untouched install keeps the behaviour it has always had and a third
till needs no code change.

#### "Not configured" is not "unavailable"

`statusParam_` returned `⚠️ Clover unavailable - cards not verified` whenever
Clover was absent. After the migration that would have fired **every single day**
for cstore, training everyone to ignore the one line that flags real problems.

A group is now `cloverNA` when the only reason is `not_configured`: cards are out
of scope, no warning, no `cardsOff`, and `card_variance_threshold` is never read.
A genuine outage — network, auth, 5xx — still warns exactly as before, and both
cases are asserted, because either alone passes a broken implementation.

#### The expensive one: the total-sales line

`{{5}}` compared the cashier's figure against `(cash counted − float) + Clover
card total`. Both sides carried a card term and they cancelled when the cards
agreed. **Remove Clover and only the reported side keeps its term**, so a
perfectly clean day would have reported a variance equal to the whole card take —
roughly half of cstore revenue, on the line management reads first.

Rebuilding it as a cash-only cross-check was rejected too: that restates the cash
line, which is now this till's only verdict, and two lines reporting one variance
is what made the old nine-parameter message unreadable. So for a Clover-less till
`{{5}}` is **descriptive** — `$1,842.00 — cash $602.00 · card $1,240.00` — with
no mark, and the status says `✅ Cash matched` rather than `All matched`, which
would claim a check that no longer runs.

#### Two templates, one per till

`shift_close_v2` served both and no longer fits either. cstore gets
**`shift_close_cstore`** (11 parameters, cards as information). vape gets
**`shift_close_vape`** (12) — v2 minus the lotto line, which printed *"not
tracked on this till"* on every vape message since the parameter existed. The
reserve parameter is now appended only where a pot exists, so a till that does
sell lotto would get it back automatically.

Routing was small: `sendNotifications_` already loops per merchant group and each
group knows its companies, so it picks an op key per group and falls back to the
shared template when a key is unset. Until both are approved, both tills keep
using v2 — the rollout is safe half-done.

A wrong parameter count is an `http_400` that `dispatch_` swallows: the day
reconciles, the row is written, and the message silently never arrives. The suite
asserts the count per shape, because nothing at runtime will.

#### What the sweep found that the plan had missed

**The public reconcile page had no unavailable branch at all** — unlike the
in-app tab, which has one. With Clover gone it would have published

> **Cards** $1,240.00 / $0.00 · **−$1,240.00**

in red, every day, on the no-login link that goes to owners and managers. It also
hardcoded a $1 tolerance and ignored the configured threshold. `PublicReport` now
omits the measured figure rather than sending zero, and the cell renders the
claim alone with a *"not verified"* note.

**The in-app tab keyed off the stored status string**, so a cards-not-applicable
day reporting `OK` would have fallen through and rendered *"Credit $0.00 /
$1,240.00"* in red — the same wrong number, relocated. All three renderers now
branch on whether a measured figure exists, which is the blank-is-not-zero rule
applied to the read side.

#### Tender tiles stay continuous

Card is the tender; credit and debit are a breakdown of it that only some rows
carry. So the **Card tile is always present and always the sum** — a tile that
vanished partway through a range would read as a business that stopped taking
cards — and the split renders beneath it with a coverage note when the range
straddles the migration. A test asserts the Card tile is never absent.

Nothing plots the split over time, so no line collapses at the boundary; per
session it is one shape or the other, and no coverage note is needed at row
level.

#### Also

- `close_` rejects a close carrying both shapes, naming the company and the
  config key that disagreed — that means client and config are out of step, and
  trusting either half would write a row that cannot be reconciled afterwards.
- `rpcCloseShift` forwards the new fields and passes absent ones through as null
  rather than 0; coercing here would make every close look like a split.
- `aggregateByStaffCompany` includes the single total, so commissions on cstore
  card sales do not silently under-pay. It is a feed, not a screen, so nothing
  would have looked wrong.
- `menu_migrateSalesCardTotal` appends the columns to an existing sheet, guarded
  on the header so a second run is harmless.
- `docs/data-model.md` documents both shapes and the rule that any query must sum
  all three card columns — reading only credit and debit undercounts every
  post-migration row, and looks like a decline rather than a bug.

583 assertions across 25 suites. The three new suites fail 29, 33 and outright
against the previous commit.

#### Fix: a lotto top-up was counted twice

`lotto_reserve_counted` stores the pot's **closing** balance — the close sheet
submits `counted + topup` as a single figure. The lotto-payout batch read it as
the count *before* the top-up and added the top-up on top of it again.

So a $160 move onto a $265 pot stored $425 correctly, and then opened the next
shift at **$585**. Two consequences, and the second is the worse one:

- the pot looked $160 short against an opening it never had, and demanded a
  reason for a discrepancy that did not exist
- `expectedCash` inherited the same $160, so the **drawer read $160 short** on
  the shift after any top-up — a phantom cash shortfall, on the figure that is
  now cstore's only remaining control

The stored semantic was right all along; the reader was wrong. `reserveFed` now
takes the previous closing balance as-is, and `lastOpening` — a field that only
existed to carry the phantom addition — is gone from `getLottoLog_`, the RPC
payload and the close sheet.

The `lotto-payout` suite carried an assertion pinning the wrong premise
("opening balance is counted + topup"). It is replaced by the reported case
itself — $160 onto a $265 pot, asserting the next shift opens at $425 and the
drawer reconciles — plus a genuine draw from a topped-up pot, so both directions
stay covered. Eleven assertions fail against the previous commit.

590 assertions across 25 suites.

#### Fix: the close message stopped sending

The ePOS batch changed the reconcile message's parameter **shape** with the
till's nature — cstore to 11, vape to 12 — while template **routing** still fell
back to the shared `shift_close_v2` whenever the per-till keys were unset.

So both tills sent the wrong parameter count to a 13-parameter template. Meta
answers `http_400`, `Notifier.dispatch_` uses `muteHttpExceptions`, and the day
reconciles and writes its row regardless: **no message, no error, nothing
anywhere saying the send failed.** This is the exact failure the batch documented
as a trap and then shipped.

vape broke **regardless of configuration** — dropping its lotto parameter was
unconditional — so it had been silent since that deploy, not just since the
cstore config was switched on.

The shape now belongs to the **template being sent to**, not to the till.
Falling back to the shared template builds the legacy 13 — lotto slot filled with
"not tracked on this till" as it always was, cards in the "no Clover" wording —
and the 11/12 shapes apply only once `whatsapp_template_shift_close_<company>`
names a template that expects them.

The batch's own plan called for asserting the parameter count on the fallback
path. The test that shipped asserted only the op key, which is why routing was
covered and the count was not. Both are pinned now, in both directions: unset
keys give 13, configured keys give 11 and 12.

597 assertions across 25 suites. Four fail against the previous commit.

#### The parameter shape now follows the template, all the way

The previous fix bound the shape to the template only on the **fallback** path.
With the per-till templates configured it still branched on runtime Clover state:
`cstore_card_split` was set and the templates were live, but `clover_cstore_*`
was still populated, so `cloverNA` was false and cstore built the 13-parameter
comparative shape — and sent it to an 11-parameter template. Silent `http_400`
again, on the one till whose config was half-migrated.

An approved template has a fixed number of placeholders. The shape is therefore a
property of **which template was resolved**, never of whether Clover happened to
answer. `shapeFor_(opKey)` now decides it outright, and the 11/12/13 shapes are
pinned in both directions — including the case where Clover is still configured
on a till whose template says it is not verified.

#### A failed send says so

`dispatch_` captured Meta's response text and `sendNotifications_` threw it away,
so a message that never arrived was indistinguishable from one that did: the
toast read `✓ Reconciled` either way, nothing was written down, and both silent
failures in this area ran for days before anyone noticed.

The per-group result now carries what was **attempted** — till, template name,
parameter count — alongside the outcome, and `describeSend_` renders one line
like:

```
cstore → shift_close_cstore(11) FAILED http_400 — (#132000) Number of parameters does not match
```

That line goes into the `reconcile.day` audit row and into the toast, which now
reads `✓ Reconciled · WhatsApp NOT sent — …` rather than claiming success. A
parameter count that disagrees with its template is the failure that looks like
nothing at all; it now names itself.

608 assertions across 25 suites. Eight fail against the previous commit.

#### Keep the sentence that identifies the fault

The diagnostic release surfaced the failure but sliced Meta's response at 200
characters, cutting `"details":"body: nu` mid-word. `error_data.details` is the
only field naming **both** the count sent and the count the template expects, so
the failure became visible and stayed unidentifiable.

`apiError_` now pulls `error.message` and `error.error_data.details` out of the
body, so the line reads:

```
(#132000) Number of parameters does not match the expected number of params —
body: number of localizable_params (11) does not match the expected number of params (13)
```

Bounded at 400 characters, and any non-JSON body — an HTML gateway error, an
empty response — falls back to a raw slice rather than throwing inside the send
loop.

621 assertions across 26 suites.

#### Fix: the public sales page was blank

`?v=sales` rendered nothing at all since the ePOS batch. The tender-tile change
added, inside `render()`:

```js
var split = t.credit + t.debit;
```

`split` is also a module-level helper — the per-company insight strip — called
twice inside that same function. The `var` hoists to the top of `render()` and
shadows it for the whole body, so the **first** call, several sections earlier,
got `undefined` and threw. Nothing had been written to `#app` by then, so the
page came out white with no error.

Renamed to `splitTotal`. The comment on it names the trap, because the next
person reaching for `split` as a local will be reaching for the obvious word.

**Two blank-page incidents is enough**, so `render()` is now wrapped: a throw
writes "This report failed to render" plus the message into `#app` instead of
leaving it empty. On a no-login URL sent to owners, failing legibly is the
minimum.

A `public-render` suite runs the **whole** page — payload through to `#app` —
over five payload shapes. The existing `public-sales` suite tested the server
payload and `public-chart` tested `chart()` in isolation; neither ever called
`render()`, which is exactly how a fatal error in it shipped twice. It throws on
5 of 5 real payloads against the previous commit.

#### The suites now live in the repo

They were in a session scratchpad, and the container was recycled mid-diagnosis:
roughly 620 assertions across 26 suites, gone in one step. `tests/suites/` is
their home from now on, with the house rule written down — every assertion
confirmed failing against the commit it fixes. `clasp push` uploads `rootDir:
src` only, so nothing there reaches Apps Script.

Only `public-render` survived, as it was written after the loss. The rest need
rebuilding.

### Product import, the vape shelf, and fixed commission rules (PRs #18–#23)

- **#18 — the lost suites rebuilt.** 22 suites, 800 assertions, each confirmed
  failing against the code it guards.
- **#19 — the whole vape shelf is orderable.** Category chips show every
  product in the category. A product flagged `needs_detail` stays in the picker
  with a **Fix** button instead of **+**, and the server refuses to order it
  until the flavour or variant is filled in. Creating and editing products is
  open to every role; cashiers add most new stock.
- **#20 — a failed import says which rows failed, and why**, instead of a bare
  error count.
- **#21 — a stale staging header is refused** instead of being mapped by
  position into the wrong columns. **Refresh staging headers** rewrites it.
- **#22 — imports stop timing out.** The vape import reads each sheet once and
  writes each sheet once, whatever the size of the paste.
- **#23 — fixed-amount commission rules**, for a weekly management fee that
  isn't tied to sales. Every bonus now records the rule that produced it
  (`source_rule_id`), so a fee and a sales commission no longer block each
  other.

### Documentation, and what writing it found (Batch 14)

The repo now explains itself, with pictures, to a new developer, a manager or an
interviewer. Start at `docs/README.md`.

- **Architecture:** system context, layers, module map, the daily flow, data
  model with an ER diagram, security (threat model, sessions, the role table
  read from the code), deployment and CI. Mermaid throughout, every diagram
  checked to render (`npm run docs:mermaid`).
- **Twelve component pages**, each with screenshots, a diagram, the rules it
  must not break, a code map, the tests that hold it down, and its history.
- **Eighteen ADRs** for decisions already made, from the platform choice to
  blank-is-not-zero, written from this changelog and the pull requests.
- **A ten-minute showcase** for interviews and management reviews.
- **Screenshots are generated, not taken.** `scripts/docs` runs every `src/*.gs`
  file in Node over an in-memory spreadsheet, seeds 120 days of a fictional store
  through the real module APIs, and renders the real pages in Chromium with
  `google.script.run` answered by the real RPCs. No real names, pay or takings.
- **The schema reference is generated** from what `Setup.gs` and the migrations
  build (`npm run docs:schema`).
- **Docs are enforced.** A `docs-guard` suite fails when the schema doc is stale,
  an ADR or component page isn't indexed, a link is dead, or an image isn't
  produced by the screenshot list. `ci.yml` runs every suite on every push and
  pull request, the first time CI has run the tests at all. A PR template and
  `CLAUDE.md` carry the checklist.
- A `syntax` suite compiles every `.gs` file and inline page script, so CI runs
  the old copy-paste syntax gate.

#### Found while generating the screenshots

Running the whole app end to end over consistent data surfaced four real bugs.
Each fix is its own commit, with assertions confirmed failing without it.

- **Reconcile history and the public report showed cstore's whole card take as
  a loss, every day.** `Reconcile.getRecent_` read blank Clover columns with
  `Number(x) || 0`, so "not measured" came back as "measured $0.00". The public
  report's null guard could never fire. The suite that should have caught it
  stubbed `getRecent` with `null`, so it passed without running the real read.
  Blank now reads back as `null`; the history cell says *not verified*.
- **Script injection through the public 7-day report.** The inlined payload
  wasn't escaped for the HTML parser, and it carries cashier-typed notes. A
  note containing `</script>` would have run in every owner's browser. `<` is
  now written as `<`.
- **My Pay overflowed a phone.** Four tiles at ~83px each, and a six-column
  table that ran PAID and REMAINING together. Two-by-two tiles under 560px.
- **Product Master showed uncosted products as "cost $0.00 · margin 100%"**
  and sorted them first by margin. Now *no cost recorded*, and sorted last.

Also: an empty toast pill that sat permanently over the tab bar is now hidden,
and a stale "no-op" header comment in `Notifier.gs` describes what it actually
does.

#### Readable by AI agents, too

- **`AGENTS.md`** is the entry point for coding agents (and a fast start for
  people): layout, commands, the shape of the code, ten hard rules each linked to
  its ADR, recipes for common changes, and gotchas that have bitten before.
  `CLAUDE.md` imports it, so the two can't diverge.
- **`docs/reference/code-map.md`** is generated from the source: every module's
  purpose, public API, tabs, callers and the suites that load it; every `rpc*`
  with its parameters and the roles its `Auth.require` admits (following one
  level of helper calls); the status vocabularies.
- **`llms.txt`** indexes every doc with a one-line description, generated from
  the pages themselves.
- The docs guard now fails when the code map or `llms.txt` is stale, when a doc
  is missing from `llms.txt`, or when `CLAUDE.md` stops importing `AGENTS.md`.
  `npm run docs:generate` rebuilds all three generated files.
- [ADR-0019](docs/adr/0019-agent-facing-docs.md) records the decision.

### WhatsApp notifications stopped: what can cause it, and a check that says which (Batch 15)

Investigating "WhatsApp notifications aren't working" turned up two ways a
message could fail with no sign anywhere, plus no quick way to tell an expired
token from a switched-off setting.

- **The close message depended on Clover.** The automatic reconcile after each
  close returned before building the message whenever `clover_enabled` was off,
  with no toast and no audit row. Since cstore left Clover, switching it off is
  the natural move, and it switched off every close message with it. Reconcile
  now always runs; Clover switched off counts as *not configured*, so cards read
  "not verified" with no daily outage warning. `notifier_enabled` is the switch
  for messages.
- **A failed shift-open notice was invisible.** The app discarded the result,
  and failed sends wrote nothing. Now the cashier sees *Shift opened · WhatsApp
  NOT sent — <reason>*, and `audit_log` gets a `notify.shift_open_failed` row
  with Meta's reason per number.
- **💬 Check WhatsApp setup**, a button on the Reconcile tab for managers and
  admins and a Sheet menu item, checks the switch, URL, token, recipients and
  templates, then asks Meta (a GET, never a send) whether the token and phone
  number are valid. An expired token comes back in Meta's own words with the fix.
  It never shows the token.
- Two real-looking phone numbers in the notifier suite were replaced with 555
  numbers.

New assertions in `reconcile`, `notifier`, `rpc-guards` and `ui-recon`. All
were confirmed failing against the previous code or a deliberate mutation of
the fix.

### Settings screen in the Operations app (card P4-09)

After the move off Sheets there is no `config` tab to edit. An admin now has
**More → Settings** (Operations app only, hidden in Apps Script): every setting
under a heading, its default, a sheet to change it, and "Use the default".
`rpcGetSettings` and `rpcUpdateSetting` are the first calls only the Operations
app has (listed in `ops/contracts/rpc-ops.json`, admin only). A value is refused
where its reader would misread it (a zero read as the default, an address the
Clover or WhatsApp token would not be sent to, a number that is not a number); a
blank stores NULL; the three credentials are listed as set or not set and never
shown or stored here. Every change is audited, with phone numbers masked to their
last four digits. See [settings](docs/components/settings.md).

New assertions in `ops/test/settings.test.ts` and `ops-ui-build`; each was seen
failing first, and against a deliberate mutation of the fix.

### Correct a day after the fact, in the Operations app (P4-10)

Without the Sheet an admin can no longer fix the `attendance` tab by hand when
the schedule did not match what happened. In the Operations app (never inside
Apps Script) an admin who taps a Schedule cell for today or a past day now sees
**Correct this day**, or **Add a day worked** on an empty cell.

- The sheet shows what is recorded, the till sessions that day, what has been
  paid, and refuses (with the reason, and no Save) a day with money paid
  against it or a till still open.
- The admin says what happened (worked, or did not work), the scheduled and
  actual times in Toronto time whatever the device's zone, and a reason; after
  saving it shows what the person is owed for that day, before and after.
- Two new admin-only calls, `rpcGetAttendanceDay` and `rpcCorrectAttendance`
  (ADR-0023), each correction one `attendance.correct` audit row with the whole
  record before and after. Till sessions, sales, payments and bonuses are never
  touched; a blank rate is stored as blank, never 0.

New: `ops/test/attendance-corrections.test.ts` and the `ui-schedule-corrections`
suite, both confirmed failing before the code existed and against deliberate
mutations (paid-day guard, blank rate, the staff-row lock, the role gate, the
Toronto offset).

### Add, change and deactivate people, set PINs and give raises, in the Operations app (P4-11)

Without the Sheet nobody could add a person or change their pay. In the
Operations app (never inside Apps Script) **More → Staff** now lists everyone.

- An admin adds a person (name, role, tills, rate, start date, email, notes,
  a first PIN typed twice), changes them, deactivates or reactivates them and
  sets a new PIN. A blank rate is "no rate set", stored blank, never $0.
- A manager may add an employee (name, tills, start date, PIN) and sees no
  pay rate, email, notes or cash.
- A raise may reach back: with a date, every worked day from it with nothing
  paid takes the new rate (paid and partly paid days are left alone and
  listed). The sheet previews it ("4 days: owed goes from $160.00 to
  $418.00") before Save.
- Guards: the last active admin, yourself, an open till and the cash manager
  cannot be deactivated (or the admin demoted); a reason is needed for a
  rate, role or active change. Deactivating signs the person out everywhere;
  a role change applies at their next call. Setting a PIN ends their other
  sessions and lifts a lockout. The PIN is never stored, logged, audited or
  answered, only its hash is kept.
- Five new calls (ADR-0023), each audited (`staff.create`, `staff.update`,
  `staff.rate_applied`, `staff.pin_set`). See [staff](docs/components/staff-admin.md).

New: `ops/test/staff-admin.test.ts` and the `ui-staff-admin` suite, both seen
failing before the code existed, and against seven deliberate mutations (a
manager adding a manager, the rate in the manager's list, re-rating a paid
day, a blank rate stored as 0, the id lock dropped, the PIN in the audit row,
the last admin deactivated).

### The till client and a fake till, switched off (P5-02a)

The vape till has agreed a read API with Operations (contract 1.1.0). This is
the one place the Operations app will call it, built and tested but **called
by nothing**: no RPC, no screen, no cron. Until an admin turns it on and
installs a key, every call answers `not_configured` and makes no request.

- `ops/src/till/client.ts`: `listStores`, `listStaff`, `listShifts`,
  `dailySales`, `listProducts`, `listSuppliers`, `listOrders`, all GET. It never
  throws (an answer is `{ ok, data }` or `{ ok: false, error: { kind, ... } }`);
  sends the key only to the till's own addresses (`isTillUrl`), only in the
  `Authorization` header, and scrubs it from every message even when the till
  echoes it back; never follows a redirect; waits out a 429 (twice, 10 seconds
  at most) with an injected `sleep`; times out after 8 seconds; checks its
  inputs before any request and the answer's required keys and lists after.
  Hand-written types in `till/types.ts`.
- `ops/src/till/fake.ts`: a fake till built from the contract, with fictional
  data (an `auto_closed` shift with nothing counted, the nil uuid, takings short
  of the total, door cash, all three channels) and switches for every failure,
  and a fake clock that never really waits. Its answers are validated against
  the contract by the tests.
- Settings `till_enabled` (off), `till_api_url` (refused unless it is the
  till's own address) and `till_key_expires_on`, and the Worker secret
  `TILL_API_KEY`, listed under *Kept by Cloudflare*.
- [ADR-0024](docs/adr/0024-the-till-is-read-through-one-client.md) and the
  [till link](docs/components/till-link.md) page.

New: `ops/test/till-client.test.ts`, `ops/test/till-fake.test.ts` and new
assertions in `ops/test/settings.test.ts` and `ops/test/config.test.ts`. The
settings assertions were seen failing before the code; the client's were seen
failing against deliberate mutations (any https host accepted, redirects
followed, the key not scrubbed, 429 retried forever, a throw on a network error,
a caller outside `ops/src/till`, a field the contract does not have).

### Correct a closed till, in the Operations app (P4-12a)

Without the Sheet an admin can no longer fix the `till_sessions` and `sales`
tabs by hand when a cashier mistyped a figure at close. In the Operations app
(never inside Apps Script) an admin sees **Correct this till** under each till
of the selected day on the Sales screen.

- The sheet shows what is recorded (blank figures in words, never $0.00), the
  cash from that till already handed over, whether the day was reconciled and
  which commission runs cover it; it asks for the close sheet's figures in the
  row's card shape, previews the variance and total, and needs a reason.
- The server works every derived figure out again with the close's own
  arithmetic (`closeFigures`, now shared by `close` and the correction, with no
  change to what a close stores): expected cash, variance and its status, cash
  removed, the lotto figures, the total. A blank stays blank; the row keeps its
  card shape or takes its till's shape for that day; cash already handed over
  must stay covered (void the handover first).
- Two new admin-only calls, `rpcGetTillCorrection` and `rpcCorrectTillSession`
  (ADR-0023); one `till.correct` audit row with the whole session and sales row
  before and after. Nothing else is written and no message is sent: the answer
  says when the day's reconcile, a commission run or the next cstore close used
  the old figures.

New: `ops/test/till-corrections.test.ts` and the `ui-till-corrections` suite,
seen failing before the code existed and against seven deliberate mutations
(handed-over guard, blank as 0, both card shapes, variance status, the role
gate, the session lock, a one-cent drift from the close).

### A door for AI assistants, with keys an admin makes and withdraws (P5-11)

The Operations app gets a second way in, beside the screens, for AI assistants
(Muse first, Claude after): `/mcp`, an MCP server on the official SDK
(`@modelcontextprotocol/sdk` 1.32.2, with its required `zod`), stateless,
answering with JSON. It ships **off**: until an admin sets
`assistants_enabled` to Yes in Settings it answers nothing to anyone.

- **More → Assistants** (admins, Operations app only): make a key for one
  person and one assistant (label, read only or read and propose, personal
  details yes/no, 1 to 365 days), shown **once** and never stored (only its
  SHA-256); withdraw it with a reason. Three admin-only calls,
  `rpcGetAssistantKeys`, `rpcCreateAssistantKey`, `rpcRevokeAssistantKey`,
  each key made or withdrawn audited.
- Three read tools: `whoami`, `businesses`, `my_proposals` (empty until a
  propose tool exists). Every answer is a summary line and JSON; outside text
  goes through `asData`.
- Every wrong key gets the same 401; a request from a browser (`Origin`) is
  refused; calls per minute and proposals per Toronto day are limited per key,
  counted under the key's row lock; every call is recorded in
  `ops.assistant_calls` without its arguments or answer.
- Two new tables (migration 0009), not loaded or compared by the cutover tools.

Why, and what was rejected: [ADR-0025](docs/adr/0025-assistants-come-in-through-mcp-and-only-propose.md).
How the owner connects an assistant: [Connect an assistant](docs/guides/connect-an-assistant.md).
See [assistants](docs/components/assistants.md).

New: `ops/test/mcp-door.test.ts` and `ops/test/mcp-keys.test.ts` (driving the
door with the SDK's own client against a real database) and the
`ui-assistants` suite; each failed before the code existed, and against nine
deliberate mutations of the door (open while off, a stored key, a telling
401, a read key proposing, no rate limit, a browser let in, an unpinned tool,
a role in `whoami`, a withdrawn key working).

### Reconcile a past day again, in the Operations app (P4-12c)

After an admin corrects a closed till, the day's reconcile was made on the old
figures and "Reconcile today" could only reconcile today. In the Operations app
(never inside Apps Script) the Reconcile screen now has **Run again for a past
day**, and **Run again** beside each listed day.

- It reconciles every till of that day again from the figures as they stand now,
  with the reconcile's own arithmetic: `reconcileDay` was split so that
  `buildRecords` (closed sessions to result rows, with Clover asked for each
  group's window) and `writeRows` are shared, and today's run passes today. What
  a run of today stores, audits and sends is unchanged (a golden recorded before
  the split holds it).
- Earlier results are kept: new rows are added, nothing is updated or deleted.
  The new rows are `manual` and are marked by being validated on a later day than
  their business day; the reason is in the audit row (`reconcile.past_day`, with
  each till's cash and card verdict). **No WhatsApp message is sent.** Where Clover
  cannot answer for that day the cards are recorded as not verified.
- A day with several sets of results now shows the newest as the day's result and
  says how many it replaced ("re-run on 2026-11-27 · 1 earlier result").
- New call `rpcReconcilePastDay` (ADR-0023), for admin, manager and payroll admin. One
  run of a day at a time (the per-day lock `reconcileDay` takes), and a till
  correction in flight is waited for.

New: `ops/test/reconcile-past.test.ts` and the `ui-reconcile-past` suite, seen
failing before the code existed and against eight deliberate mutations (a
message sent on a past day, unverified cards recorded as matching, earlier rows
updated, today allowed, today's window asked of Clover, an open till allowed, the
control shown inside Apps Script, one figure a cent off the real run).

### Enter a shift that was never put in, in the Operations app (P4-12b)

- An admin can enter, from the Sales screen, a shift someone worked on a past
  day without opening or closing the till in the app: **Enter a shift that was
  not put in** asks who, which till, when (Toronto time) and the till's close
  figures in that day's card shape, previews the variance, cash removed, the
  total and what happens to the day's hours, and writes the till session, its
  sales row and the day's attendance as an open and a close would have.
- Two new admin-only calls, `rpcPreviewMissedShift` (writes nothing) and
  `rpcEnterMissedShift` (ADR-0023); one `till.enter_missed` audit row. No
  overlap with another shift on that till; the same person on the other till is
  allowed and reported; a day already worked keeps its hours; today is opened
  and closed the normal way. Nothing is sent anywhere: the answer says when the
  day's reconcile, a commission run or the next cstore close is out of date.

New: `ops/test/missed-shifts.test.ts` and the `ui-missed-shifts` suite, seen
failing before the code existed and against eight deliberate mutations.

### The audit log on a screen, and a setting to pause the Monday run, in the Operations app (P4-13)

- An admin can read the audit log: **More → Audit log** lists who did what,
  newest first, with filters for a person, a kind of action and a day, **Older**
  for the next page, and a sheet per entry showing before and after side by
  side with what changed marked. Phone numbers show their last four digits only
  and any secret-looking key is hidden; the stored rows are never changed.
  Reading the log is not itself logged.
- New admin-only call `rpcGetAuditLog` (ADR-0023). Newest first by the order the
  rows were written in, 50 a page (100 at most), no page numbers and no count.
- A new setting, `commission_run_paused` (Settings, Commissions group, off by
  default): when on, the Monday morning run does nothing but write one audit row,
  `commissions.run_skipped`. **Run engine** on the Commissions screen still works.
  The Commissions screen says "The Monday run is paused (Settings)." when it is on,
  through a new small read, `rpcGetCommissionRunPaused`.

New: `ops/test/audit-view.test.ts`, the pause tests in `ops/test/cron.test.ts` and
the `ui-audit-log` suite, seen failing against nine deliberate mutations (a manager
reading the log, ordering by time, phone numbers unmasked, a `pinHash` shown, the
action put into the SQL, a value rendered without `esc()`, the pause also stopping
Run engine, the weekly job running while paused, a session id or an amount masked as
a phone number).

### The two businesses and a receipt inbox, in the Operations app (P5-12a)

- **More → Receipts**, for everyone signed in: take a photo of a purchase
  receipt or choose its PDF, say which business (cstore, vape or not sure),
  add a note, and send. The original is kept exactly as received (never
  shrunk or converted), with its SHA-256, size and type, in an R2 bucket
  (`RECEIPTS`, `storeops-receipts`) and a row in `ops.receipt_originals`. The
  same file twice is one original ("Already on file, added … by …"). Nothing
  is read from it yet.
- Admin, manager and payroll admin see the list (Waiting, then Set aside) with
  previews, and open an original large; admin and manager set one aside with a
  reason, put it back, or say which business it belongs to. An employee sees
  their own additions of the last 7 days.
- **More → Businesses**: each business's legal name, HST number (nine digits,
  RT, four digits) and the signs that say a receipt is its own (a name as
  printed, an HST number, a supplier account, a card's last four digits).
  Changed by an admin; read by manager and payroll admin. One sign belongs to
  one business only, however it is spaced, dashed or cased.
- Two routes beside `/rpc/*` and `/mcp`: `PUT /files/receipt-original` (the
  session as a bearer header, the type decided by the file's bytes: JPEG, PNG,
  WebP, HEIC/HEIF or PDF; at most `receipt_max_mb`, default 10) and
  `GET /files/receipt-original/<id>` (only to a session allowed to see it,
  sandboxed, never cached, never by a URL alone). Seven new calls in
  `rpc-ops.json`; every change audited.
- The assistant's `businesses` tool now also answers each business's legal
  name, HST number and live signs.
- Three new tables (migration 0010), not loaded or compared by the cutover
  tools. The hosted setup must create the bucket and put a retention lock on it.

Why, and what was rejected: [ADR-0026](docs/adr/0026-receipt-originals-are-kept-as-received.md).
See [receipts](docs/components/receipts.md).

New: `ops/test/receipt-inbox.test.ts`, `ops/test/businesses.test.ts` and the
`ui-receipts` suite, against a real database and the in-memory bucket; each
failed before the code existed, and against ten deliberate mutations (the sent
type trusted, SVG accepted, no size cap, an employee viewing another's
original, no sandbox or `nosniff`, a second object for the same hash, a
`delete` in the storage interface, the file name in the storage key, one sign
for both businesses, an original served without a session).

### Till logins: people and stores matched, and a warning before the key expires (P5-02b)

- An admin can now match each person on the Staff list to their login in the
  vape till, and the till's store to this store, from **More → Staff → Till
  logins** (Operations app only; a manager's Staff screen is unchanged). Nothing
  is matched by the app: it suggests where the names are equal (ignoring case and
  repeated spaces) and an admin confirms. A till person with no match is listed,
  never created here, and nothing about them is kept. A match the till no longer
  lists is flagged and kept; ending one needs a reason and works with the till
  down. Sign-in is unchanged: name and PIN, no till.
- When the till cannot be read (switched off, not set up, down, slow, refusing the
  key, answering nonsense) the section says which in plain words and shows what
  is saved, with no matching; nothing else in the app is affected. The whole call
  stays inside 8 seconds. Nothing is sent to the till.
- From 14 days before the day typed into `till_key_expires_on` (and after it) a
  warning shows on the Staff section and above the Till group on Settings; at 15
  days there is none; a blank date with the link on says it is not recorded. No
  message is sent.
- Four new admin-only calls (`rpcGetTillLink`, `rpcSetTillStore`, `rpcLinkTillStaff`,
  `rpcUnlinkTillStaff`; ADR-0023), two new tables (migration 0011), and
  `rpcGetSettings` also answers `tillKeyExpiry`. The client now has exactly two
  named callers (the till link's module and handler).

New: `ops/test/till-link.test.ts` and the `ui-till-link` suite, run against the
fake till and a real database, and seen failing against nine deliberate
mutations (matching on an equal name by itself, accepting the nil uuid, throwing
when the till is down, one till login for two people, warning at 15 days, creating
a person from a till person, a third caller of the client, a pay rate in the
answer, a manager allowed to match).

### Reconcile: unmeasured cards read as "not verified", not as a difference (P4-12d)

- On the Reconcile screen's panel for today, a till whose card takings were not
  measured against the card processor (the cstore till's single card total, the
  processor off or not configured, or unreachable) showed *Total sales* as a red
  difference against zero, for example "$3743.68 / $1397.84 (+$2345.84)". It now
  reads "$3743.68 reported, not verified", with no difference. Measured tills,
  including a measured zero, are unchanged, and so is the history table (it
  already said "not verified"). The page is shared, so the live app and the
  Operations app are both fixed; the server sent the right figures all along.

New: `ui-recon-unverified`, seen failing against the old page (46 assertions);
`ui-reconcile-past` now also freezes the old detail function and shows the
Apps Script screen differs from it only in those lines.

### The vape till's sales by channel on the Sales screen (P5-03b)

- In the Operations app, the **Sales** screen has a new section, **From the till**,
  under the totals when the **All** or **Vape** view is selected. It shows the vape
  till's own sales for the same dates in its three channels (in store, online,
  delivery) and all together: the total, before tax, tax, refunds, the number of
  sales and refunds, and for delivery the orders and the delivery fees (which are
  already inside its figures), and the same lines for the day you have open. It sits
  beside what the cashiers entered and is never added into the totals, the trend
  or the bars, and nothing from the till is saved. A range longer than 92 days is
  cut to the newest 92 and says so; a day the till reported nothing for says
  "no figures", not $0.00; a day whose takings do not add up is counted as the
  till reports it and marked "to check in the till". Beside it, "Entered at close"
  and "Rung at the till" are shown with their difference and no verdict.
- When the till cannot be read (switched off, not set up, its store not matched,
  down, slow, refusing the key, answering nonsense) the section says which in one
  line, and the rest of the Sales screen is unchanged and does not wait for it.
  Switched off is only said to an admin. Inside Apps Script the Sales screen is
  exactly as it was.
- One new call, `rpcGetSalesByChannel` (the Sales screen's own roles, read only,
  8 seconds at most). The till's client now has four named callers.

### The assistant's tools for the receipt inbox (P5-12b)

- An AI assistant connected with a key (Operations app only) can now see which
  receipt originals are waiting to be read (`receipts_to_read`, oldest first)
  and be shown one exactly as it was kept (`receipt_original`: a photo as an
  image, a PDF as an embedded file; one larger than the new setting
  `assistant_show_max_mb`, default 8 MB, is not shown and never shrunk). Any
  key may list and be shown every waiting original, none set aside.
- With a key that may propose, it can hand an original over: the tool
  `receipt_upload_start` answers a one-time upload address and the assistant
  sends the raw file there with a plain `PUT`
  (`/files/receipt-original/by-ticket/<ticket>`). A file never travels inside a
  tool call. The address is for one file, for 10 minutes, for that key; it is
  used up by the first PUT that sends a body, and every refused address gets the
  same 404. The file goes through exactly the checks and storage of the
  Receipts screen (size, type from the bytes, fingerprint, the same bytes kept
  once). Each address counts as one proposal against the key's daily cap.
- An emailed invoice keeps the message's id, sender and date, and
  `receipts_from_email` says whether an email has already been handed over (or
  has an address open), so a daily mailbox scan does not file it twice.
  `my_proposals` lists the key's upload addresses: waiting, confirmed (kept or
  already on file, naming the original) or refused (saying why).
- On the Receipts screen an original an assistant handed over says *added by
  <person>'s assistant (<key label>)*, and an emailed one shows its sender and
  date. Nothing is read from an original yet and nothing is confirmed.
- One new table (`ops.receipt_upload_tickets`, migration 0012, which also lets
  an emailed original keep its key and records refused PUTs with the door's
  calls); ADR-0025 and ADR-0026 amended.

New: `ops/test/mcp-receipts.test.ts` (the tools through the SDK's own client,
the upload route through the Worker) and assertions in the `ui-receipts` suite,
seen failing against eleven deliberate mutations (a ticket used twice, the
ticket stored instead of its hash, a ticket alive after its key is withdrawn, an
expired ticket answered differently, a read key starting an upload, the
declared type trusted over the bytes, a set-aside original shown, another tool
answering a file, a file name in the call record, tickets outside the daily
cap, an `Origin` accepted on the upload route).

### A nightly copy of every table, and a restore that has been tried (P4-06a)

The Operations app's hosted database has no automatic backups, so the app now
makes its own, and a tool proves one can be restored. The Sheet copy that the
plan also wants (P4-06) is a later card; this one needs no Google credentials.

- Every night at 03:00 Toronto time (the Worker is scheduled at 07:00 and
  08:00 UTC and the job runs only the one that is 03:00 there, on the clock
  change days too) the app writes every table to dated files in a new R2
  bucket, `BACKUPS` (`storeops-backups`): newline-delimited JSON, money as
  strings, instants in UTC, NULL as `null`, in parts of at most 5,000 rows or
  about 2 MB, then `manifest.json` last (every file's table, part, rows, length
  and SHA-256, the newest migration, per-table totals). A folder without a
  manifest is an incomplete copy.
- The whole copy is read in one read-only, repeatable-read transaction, so every
  table is as of one instant, and it blocks nothing and writes one audit row.
- Every table of the database is copied, found from the catalogue at run time,
  except a short written list with a reason each: live sign-ins, failed sign-in
  counts, one-time upload tickets, the record of assistant calls, the
  migration tool's own bookkeeping. Hashes of PINs and of assistants' keys are
  copied. Receipt originals are not (their own bucket); their records are.
- The app can only add: no delete, no overwrite; a second copy the same day goes
  to a new folder. Keeping 90 days is a lifecycle rule on the bucket, not code.
- Settings (More, Settings) shows an admin one line: "Last copy: …, n tables,
  rows" or a warning (never run, the last run failed, or the newest good copy is
  more than 36 hours old), and "Make a copy now" (`rpcRunBackupNow`, admin only,
  one at a time). One audit row per run: `backup.nightly` or `backup.failed`
  (never a row's content). A failed copy never throws out of the scheduled
  handler, so the Monday run is untouched.
- `npm --prefix ops run restore:nightly -- <folder> [--dry-run]` loads a
  downloaded copy into an empty, freshly migrated local database in one
  transaction: it checks the manifest and every file's length and SHA-256 first,
  refuses a database with rows or an older migration, sets the identity counters
  to continue after the restored rows, reads every table back out and compares
  row counts, money sums per month and a SHA-256 of each part, and ends with one
  line. Nothing is kept unless every table matches.
- `docs/components/backups.md`, `docs/guides/restore-a-nightly-copy.md` (for the
  owner, with the Windows differences), ADR-0028, the overview's second bucket
  and the nightly job.

New: `ops/test/backup-*.test.ts` (the format as a table both ways; the round
trip of the fictional fixture into a second database: every table equal value
for value, the cutover reading equal, identity counters continuing, a PIN
signing in; one consistent picture with a till close committed mid-copy; the
table list; parts; the manifest; failures; the scheduled handler for every day
of two years; who may press the button; the restore's refusals), and
`tests/suites/ui-backups.js`. The code was written before the tests; each test
was then proved by a deliberate mutation (the manifest first, a table per
transaction, money as a float, a table left out silently, a restore into a
database with rows, a file with a wrong SHA-256, identity counters not reset, a
manager allowed to copy, a failed copy stopping the Monday job, a folder
overwritten), every one seen failing.

### Receipt drafts: what was read off a receipt, checked by the app (P5-05a)

- An AI assistant with a key that may propose can now send the figures it read
  off one stored receipt (`receipt_propose`): supplier, invoice number, date,
  how it was paid, subtotal, HST, other charges, total, kind of purchase, what
  the receipt prints about the buyer, the lines, and where each figure was
  read. An admin or a manager can type the same figures by hand on a waiting
  receipt (**Enter the figures by hand**). Either way it is kept as a **draft
  that counts for nothing** until a person confirms it (the next card).
- **The app decides the business**, from what the receipt prints about the
  buyer and the signs on the Businesses screen: one business matched says
  which signs decided it; signs of both businesses, or none, leave it not
  known. The reader's guess, the supplier and the business chosen at upload
  never decide it (the last is shown beside, and a disagreement is flagged).
- **The app checks the arithmetic, exactly, in cents**: the lines add up to the
  subtotal, the parts to the total, the HST is plausible for the rate (new
  setting `hst_rate_percent`, default 13), the date is a real day and not in
  the future or over 7 years old, the same invoice is not already on file in
  either business, the supplier's HST number has the right shape. A draft that
  fails a check is kept and marked *needs attention*, with each failure in a
  sentence with its numbers; it is refused only when it is no draft at all. A
  figure not on the receipt stays blank and reads *not on the receipt*. Money
  has two decimals; a line's unit price may have four (fuel at 1.459 a litre),
  and nothing is computed from quantity × unit price.
- On the Receipts screen a read receipt moves to **Read, waiting for review**
  (admin, manager, payroll admin), and opens with what was read beside the
  original, read only. An employee sees that their receipt *has been read*.
- A new reading of the same receipt replaces the old one (which is kept) until
  a person has typed it; nothing is deleted, and every draft is in the audit
  log. Four new tables (migration 0013) and ADR-0027.

New: `ops/test/receipt-drafts.test.ts` and assertions in the `ui-receipts`
suite, seen failing first and against thirteen deliberate mutations (float sums,
the reader's suggestion deciding the business, a business picked when the signs
conflict, a left-out HST stored as 0, a total that does not add up refused, a
read key proposing, an assistant replacing a hand-typed draft, a removed sign
counted, a duplicate missed in the other business, a supplier created from an
assistant's draft, two live drafts for one original, a third decimal accepted on
money, a fifth decimal accepted on a unit price).

### Receipts: review beside the original, confirm onto one business's books, void a mistake (P5-05b)

In the Operations app only. A person now makes a receipt count.

- **Review.** An admin or a manager taps a receipt in *Read, waiting for
  review* and sees the original (on a phone above the fields, kept in sight and
  made large on request; on a wide screen beside them) with every field
  editable: the supplier as printed and the supplier on the list (find by any
  spelling, or add a new one), invoice number, date, how paid, subtotal, HST,
  other charges, total, kind, what is printed about the buyer, the business
  (as the signs say, or chosen) and the lines. **Save corrections** keeps a new
  reading (the old one is kept unchanged) and the app re-runs every check and
  the business decision; each failed check reads as a sentence. Typing the
  figures by hand now goes straight into the review.
- **Confirm.** Needs a date, a kind, a business and a supplier besides the
  total. The last sheet says in large words *This goes on the books of
  <business>*, lists any failed check (a reason is then required) and offers,
  unticked, each card, name, HST number or account printed on the receipt that
  is not yet a sign of that business (an admin may tick them; a manager sees
  them greyed), and *remember this spelling* of the supplier. A duplicate of a
  receipt already on the books needs an admin. A confirmed receipt cannot be
  changed by anyone, and records what the reviewer changed compared with the
  first reading.
- **On the books.** A new group for admin, manager and payroll admin, one
  business at a time (never both together): newest first, filtered by date
  and kind, with the count, subtotal, HST and total of the filter. A receipt
  opens read only beside its original, with what was changed and who read it.
- **Void.** An admin or a manager voids a confirmed receipt with a reason: it
  stays on the list, marked voided and out of the totals, and the original goes
  back to review with a copy of its figures to correct and confirm again. Signs
  and spellings learnt from it are listed and not removed.
- An employee sees that their receipt *is on the books*. An assistant's
  `my_proposals` shows a draft confirmed (with how many fields were changed) or
  refused; no assistant tool can confirm, correct or void.
- Migration 0014 (columns on the receipt tables, the status *confirmed*, and a
  trigger that keeps a confirmed receipt final), eight new RPCs and ADR-0029.

New: `ops/test/receipt-review.test.ts` (48 tests) and the review, confirm,
books and void assertions in the `ui-receipts` suite, seen failing first (no
module, no functions) and against fourteen deliberate mutations, each restored
byte for byte.

### The old purchase list brought in as history (P5-16)

- The owner's old purchase list (one tab of a workbook: date, supplier typed by hand, amount, note) comes into the app as history, marked *from the old list: no original on file*. It is not turned into receipts, never appears in *On the books* or its totals, and is never offered to an assistant. Every row is kept exactly as it was (the row number as seen in the spreadsheet, the supplier text with its odd spacing, the amount to the cent); a row with no date, no amount, an amount that is not a number or a date before 2000 or after the day of the import is rejected and listed, never guessed. Exact repeats are all kept.
- A tool the owner runs on their own computer, `npm --prefix ops run import:purchases`, finds the four columns by their headings (never by position), has `--dry-run`, never prints or writes a cell value (counts, row numbers and reasons only), refuses a database that is not on this computer, and records itself under an active admin (`--as`). The same file again adds nothing; a changed file needs `--replace-file <old sha256>`, which marks the old rows replaced (never deleted) and carries their business and supplier over to the matching new rows. The workbook reader gains one option, the header in row 1; its default is unchanged.
- On the Receipts screen, the group *Old purchase list* (admin, manager and payroll admin): the supplier spellings, most rows first, and the rows by cstore, vape or not sorted. Admin and manager set the business for one row or for every row written one way, and link a spelling to a supplier (the supplier then also learns that spelling, `old_list`, so a future receipt printed that way is matched). Nothing sets the business automatically.
- Migration 0015 (two tables, and `old_list` as a way a spelling is learnt), four RPCs, [the guide](docs/guides/import-the-old-purchase-list.md).

New: `ops/test/legacy-purchases.test.ts` and the old-purchase-list assertions in the `ui-receipts` suite, seen failing against twelve deliberate mutations, each restored byte for byte.

### Costs from receipt lines, and price-rise flags for a manager (P5-15)

For the Operations app. What each item costs from each supplier is now kept
from the receipts on the books, and a rise is flagged for a manager to decide
on. The app changes no selling price: those live in the tills.

- **An item is a supplier's own line**: the business, the supplier and the
  supplier's printed code for the line, else its description. There is no
  product list here, so the same goods from two suppliers are two items. An admin
  or a manager can say two items are the same (**This is the same item as…**,
  with a reason); nothing moves or is erased, the histories read as one, and it
  can be undone.
- **A cost is kept when a receipt is confirmed**, for each line that gives one
  exactly: a printed unit price (up to four decimals), or the line total divided
  by the quantity, worked out exactly and rounded half up to four decimals and
  marked *worked out from the line total*. A line with no price, a quantity or
  total of zero or less, or too little to know is counted as *no cost* and is
  never stored as 0 or guessed. Costs are as printed, before tax.
- **A flag** when a cost is more than a set percentage above the one before it
  from the same supplier (the new setting `price_rise_flag_percent`, default 5),
  compared in the order of the receipts' dates, in whole numbers, never floats.
  *New*, *Seen*, *Price raised* (with an optional note) or *Withdrawn* (by the
  app, when a receipt it rested on was voided or an older receipt changed the
  history). Changing the setting does not rewrite old flags.
- **More → Costs** (admin, manager, payroll admin; one business at a time): the
  flags as sentences (*Cola 12-pack from Fictional Wholesale: $6.00 → $6.72 each,
  up 12.0%, on the receipt of Nov 20*), find an item, its history with the costs
  that are not counted apart, and, for an admin, **Work out costs for earlier
  receipts**. After a confirm or a void the result sheet says what it did to the
  cost history.
- Migration 0016 (four tables: `supplier_items`, `item_costs`, `price_flags` and
  `receipt_observations`; the app role cannot remove or rewrite a row), six new
  RPCs, `rpcConfirmReceipt` and `rpcVoidReceipt` answer a `costs` summary, and
  ADR-0030.

New: `ops/test/costs.test.ts` (134 tests), checked against twelve deliberate
mutations (each restored byte for byte), and `tests/suites/ui-costs.js` (139
assertions).

### A day worked with no pay rate shows as "no rate set", not $0 (P4-11b)

In the Operations app only; the Apps Script app is unchanged
([ADR-0031](docs/adr/0031-a-day-with-no-rate-is-not-a-day-at-zero.md)).

- **A blank rate is stored blank.** When a till closes for someone whose hourly
  rate is blank (every new hire a manager adds, until an admin sets their pay),
  the day is stored with no rate instead of 0. A real rate of 0 is still 0.
  Days already at 0 are not rewritten.
- **Payroll** says *"N days worked with no rate set"* on the person's card, with
  the dates and hours, that nothing can be paid for them, and how to fix it on
  the Staff screen; the totals owed leave them out and say *not counted: N days
  with no rate*.
- **My Pay** says *Hourly Rate: no rate set* (a real 0 still reads $0.00/hr)
  and lists those days with *no rate set* where the value would be.
- **Paying shifts** never pays such a day: it is skipped and named; when only
  such days are left the payment is refused (*"<name> has no pay rate set: set
  it on the Staff screen first."*).
- For everyone with a rate, every answer and every row written is exactly as
  before: the 1,020 comparison cases pass unchanged.

New: `ops/test/no-rate.test.ts` (with the pre-change answers pinned in
`ops/test/fixtures/no-rate/pre-change.json`) and `tests/suites/ui-no-rate.js`,
both seen failing against the code before the change.

### Emailed invoices through the assistant (card P5-13)

- **Every email the assistant has dealt with is remembered**, including the ones
  with nothing to file, so tomorrow's scan skips them: the new tool
  `receipt_email_done` records an email as *filed*, *nothing to file* or *could
  not be read*, with a note. *Filed* is refused when no receipt from that email
  is on file, *nothing to file* when one is. Recording an email again updates it
  and keeps the time it was first seen; each recording is audited.
- **One spelling of a message id.** `<abc@x>` and `abc@x` are the same email:
  surrounding white space, direction marks and one pair of angle brackets are
  ignored when ids are compared; case is kept. Receipts already filed with their
  brackets are still found, and no old row is rewritten. The tool descriptions
  and the instructions say to use the email's Message-ID header, never a mail
  provider's own id.
- **Several attachments of one email** are several originals that can be told
  apart: each keeps the attachment's name as the email gives it and its place
  among the attachments. `receipts_from_email` now answers the whole picture per
  email (recorded or not, its originals with their attachment and status, any
  open upload address).
- **An invoice that is the email's own text** is kept as a **PDF print** of the
  email, marked as one: *A print of the email itself, made by the assistant: not
  the original message.* It must really be a PDF. The review repeats the notice
  above the original: a print can be wrong or incomplete.
- **More → Receipts → Emails checked** (admin, manager, payroll admin): every
  email, newest first, a page at a time, with who sent it, its subject, what came
  of it, how many receipts, and which assistant recorded it. The ones that could
  not be read are on top, in red: *A person should look at this one.* An emailed
  original's row says which attachment it was.
- **Nothing in an email is trusted.** The subject, sender, attachment name and
  note are cleaned, capped, stored as text and shown escaped; no tool takes an
  instruction. **The app still has no access to email**: a test reads every file
  under `ops/src/` for a mail host, library or protocol.
- A new guide, [Scan the mailbox for invoices](docs/guides/email-invoice-scan.md):
  what to connect (the mailbox read only, and the Operations app, nothing else),
  the instructions to paste into the scheduled task, what a day of ten invoices
  costs against the key's limits, and what to check after the first run.
- Migration 0017 (`receipt_emails`; the attachment, subject and print columns on
  originals and upload addresses; `ops.message_key`), one new RPC
  (`rpcGetReceiptEmails`) and one new tool; `receipt_upload_start` now needs
  `attachment` or `print: true` for an emailed file.

New: `ops/test/receipt-emails.test.ts`, checked against ten deliberate mutations
(each restored byte for byte), and new assertions in `tests/suites/ui-receipts.js`.

### Receipts of every kind in one form (P5-05c)

The owner gets "a mix of everything": plain receipts, invoices, credit notes,
tax-included meal receipts, invoices in US dollars, statements. They all go
through the same form, the same assistant tool and the same checks. There is no
switch for the kind of document and no separate path.

- **Four optional facts about the document**, near the totals on the by-hand
  sheet and the review: *What it is* (receipt, invoice, credit note, statement,
  other), *Currency printed*, *Tax inside the price* and, only when another
  currency is typed, *Canadian amount paid*. Each is blank until the document
  says. Each other charge gains *What it is* (deposit, eco fee, tobacco tax,
  duty, delivery, tip, discount, other) and *Taxed itself*. A plain receipt is
  stored and checked exactly as before.
- **The checks adapt, and still only flag**: charges marked taxed are in the HST
  base; with tax inside the price the check says the most the HST could be
  (*at most about $5.20, if every line is taxed*) and flags an HST given as well;
  another currency is not checked for HST, and says why. A credit note printed
  positive, a negative total on anything else, a statement and another currency
  are each flagged in words. No sign is changed.
- **One rule of what counts on the books**: a credit note counts as minus,
  whatever sign is printed; a statement is kept on file and counts as nothing; a
  document in another currency counts as its Canadian amount paid and waits until
  that is known. The confirm sheet says how it will count. *On the books* marks
  each kind, and its totals line names everything left out, with counts. Sums
  are exact, by the database, and a test proves its rule equal to the app's.
- **Add the Canadian amount paid** (admin, manager): once, to a confirmed receipt
  in another currency, with who and when. It is the only thing a confirmed
  receipt can ever be given; the database refuses a second one. A wrong amount
  is voided and redone.
- **The cost history** leaves out a foreign document's, a statement's and a
  credit note's lines, and says why.
- `receipt_propose` takes the same facts; its description tells the assistant
  to report them as printed and work nothing out.
- Migration 0018 (four columns and who added the Canadian amount; the
  final-receipt trigger allows that one addition), `rpcAddReceiptCanadianAmount`,
  and ADR-0032.

New: `ops/test/receipt-kinds.test.ts` (34 tests; 33 of them seen failing against
the code before the change), 58 new assertions in `tests/suites/ui-receipts.js`,
and thirteen deliberate mutations, each restored byte for byte.

## The receipt screens on a phone (card P5-17)

- **Cards no longer clip their first letter.** On Receipts (On the books,
  Emails checked, the old purchase list, Add a receipt), Costs and
  Businesses, the text sat against the card's rounded corner. Those cards take
  one new class, `card-pad`. The Payroll screen and every screen the Apps Script
  app shows are unchanged.
- **The original in a review stays.** After *Save corrections* (or after the
  list behind the review reloaded) the original turned into a broken image: the
  list's redraw revoked the address the review was still showing. A sheet now
  keeps its own and revokes it when it closes.
- **A shorter review on a phone.** Tighter spacing, *Subtotal* and *HST* on one
  row, and *Hide the original* / *Show the original* to fold the original to a
  thin bar. No field, label or check changed, and the form sends the same.

New: `tests/suites/ui-card-pad.js`, and assertions in
`tests/suites/ui-receipts.js` (all seen failing before the change).

### Archived receipt files are shown as archived, and opened only when asked (P5-12c)

The owner's choice (Nov 28): receipt files from the last month stay at hand;
older ones move to cheaper archive storage, the way a bank shows older
statements. The move is a rule on the storage, not the app's work. An archived
file still opens at once, but each opening costs a little, so the app now
behaves like the bank's page.

- **The setting `receipt_archive_after_days`** (Settings, *Other*; default 30;
  1 to 3650; Operations only) says after how many days a file counts as
  archived. It must be the same number as the storage rule: the app does not
  ask the storage, it counts Toronto calendar days (added Oct 28 with 30: recent
  through Nov 27, archived from Nov 28 00:00). There is no "off": set 3650.
- **Every answer that describes an original says `archived`**, worked out on the
  server: the inbox lists, the record after Set aside, Put back and Change
  business, the review, a confirmed receipt's view, and `receipts_to_read`.
- **The Receipts screen no longer fetches an archived file unasked.** Where a
  preview or the original was loaded automatically, it shows *Archived November
  2026 · image/jpeg, 2.4 MB* and a button **Open the original**; in the review
  it adds *This file is in the archive. Opening it costs a little; open it when
  you need to check the figures.* Confirming does not require opening it. A
  screen of only recent files makes exactly the requests it made before.
- **The file route** sends `Cache-Control: private, max-age=86400` for an
  archived file (a recent one is unchanged), and writes one audit row,
  `receipt_original.open_archived`, per person, file and Toronto day.
- **For an assistant**, `receipt_original` on an archived file works as before
  and says the file is archived and that showing it uses the archive. No new
  refusal, right or limit.
- No migration. The app still never deletes, moves, copies or re-classes a file.

New: `ops/test/receipt-archive.test.ts` and archive assertions in
`tests/suites/ui-receipts.js`, seen failing before the change and with ten
deliberate mutations, each restored byte for byte.

### One set of words for a missing pay rate, and the Suppliers screen on a phone (the owner, Nov 28)

- Everywhere a pay rate is missing, the app now says **no rate set**: the
  day-correction sheet (*Rate*, *Current rate*, what the day is worth, the
  hours preview), the missed-shift preview and the Staff screen's rate box,
  as Payroll and My Pay already did. On the day-correction sheet a real rate
  of 0 now reads $0.00/h instead of *none recorded*.
- **Suppliers** (a screen the live app shows too): each supplier's card has
  an inner margin, so names are no longer cut at the left edge on a phone.
  The live app gets this when the branch is merged. Product Master's cards
  were already padded and are unchanged.

`tests/suites/ui-card-pad.js`, `ui-schedule-corrections.js` and
`ui-missed-shifts.js` were changed first and seen failing on the previous
page.

### An email that could not be read is tried once more, then waits for you; the same file twice changes nothing (cards P5-19, P5-18; the owner, Nov 28)

- **Tried once more, then a person.** An email the assistant could not read
  is looked at once more on its next run. If it fails again it waits for
  you: no assistant may record it again, and on **Receipts → Emails
  checked** it is in red, *Could not be read twice: waiting for you*, with
  **Dealt with** (say what you did; it is then finished) and **Let the
  assistant try once more** (admin and manager; both audited).
  `receipts_from_email` tells the assistant what to do with each email
  (`next`: done, try_again or wait_for_person).
- **The same file in a second email** is recorded as *Already on file*,
  naming the receipt it is the same as, instead of *nothing to file*.
  Nothing changes.
- The instructions to paste into the assistant
  ([Scan the mailbox for invoices](docs/guides/email-invoice-scan.md)) follow
  both rules.
- Migration 0019; one new RPC (`rpcSettleReceiptEmail`).

New tests in `ops/test/receipt-emails.test.ts` (nine) and
`tests/suites/ui-receipts.js`, written first and seen failing on the previous
code.

### An updated invoice replaces the one it updates (card P5-18; the owner, Nov 28)

- When a supplier sends an **updated invoice** (same invoice number, items
  out of stock, a new total), the review recognises it by its supplier,
  invoice number and business and says which receipt it updates. On the
  confirm sheet **It replaces it** is ticked: confirming takes the old one
  off the books in the same step (voided with the reason *Replaced by an
  updated invoice*, kept on file, its original set aside) and puts the
  update on. A manager can do it; no reason is asked for the duplicate it
  resolves, but any other failed check still needs one.
- **The same figures** again is a copy, not an update: the review says to
  set it aside, and it cannot replace anything.
- "On the books" marks a receipt that replaced another. The cost history
  drops the old invoice's prices before taking the update's.
- Migration 0020; [ADR-0033](docs/adr/0033-an-updated-invoice-replaces-the-one-it-updates.md).

New: `ops/test/receipt-revisions.test.ts` and new assertions in
`tests/suites/ui-receipts.js`, written first and seen failing on the previous
code.

### The Operations app deploys itself to a staging address (card P2-10)

- **A staging Worker, `storeops-ops-staging`,** with its own two buckets
  (`storeops-receipts-staging`, `storeops-backups-staging`: rehearsal files
  never go into the locked receipt bucket) and the staging Hyperdrive config
  (`ops/wrangler.toml`, `[env.staging]`). The production part keeps its
  placeholder database, so it cannot be deployed by accident.
- **A workflow, `ops-staging-deploy.yml`,** on every push to the working branch
  that changes `ops/` or a page under `src/`: preflight (every secret there, none shown), the app's
  checks, the buckets, the migrations as `ops_owner`, the deploy, and a
  `/health` gate. No pull-request trigger, read-only, one run at a time.
- **The migrations check the database's certificate** against Supabase's own
  (`OPS_DB_CA_CERT`); a local database without TLS connects as before.
- **`/health` refuses to look healthy** (503, with the reason) when the
  database link signs in as a superuser, the schema's owner or a role that
  cannot write: *the database link signs in as a superuser: it must be ops_app*.
- **The keep-awake:** every daily firing of the nightly-copy schedule queries
  the database, so a free Supabase project is not paused for being idle.
- [The hosted staging deploy](docs/guides/hosted-deploy.md): the owner's
  remaining steps (the Hyperdrive config's user and caching, two GitHub
  settings, `PIN_PEPPER`), each failure message, going back, and the costs.

New: `ops/test/staging-config.test.ts`, `ops/test/staging-tool.test.ts`,
`ops/test/db-tls.test.ts`, `ops/test/health-role.test.ts` and
`ops/test/keep-awake.test.ts`, written first and seen failing on the previous
code.


### The staging app can be tried with the fictional store (card P2-10b)

- **One switch, set by the owner:** the repository variable
  `OPS_STAGING_SEED`. Empty: nothing happens. `fictional`: the next staging run
  loads the repo's fictional store (five invented people, two tills, 120 days)
  into the staging database. Any other value fails the run; no value loads
  real data.
- **Only into an empty database, never twice:** with anything in it, the load
  says *the staging database already holds data: nothing was loaded* and
  touches nothing. It goes through the import tool's own path in one
  transaction, every fictional person with the owner's PIN
  (`OPS_STAGING_SEED_PIN`, 6 to 8 digits, easy ones refused) hashed with
  `OPS_STAGING_PIN_PEPPER`; no fixture PIN reaches the hosted database.
  WhatsApp is written off and the fixture's phone numbers blank; one audit
  row, `staging.seeded`, marks the database as fictional, and the real import
  refuses it.
- **A sign-in check** at the end of the run signs in once as the fictional
  admin at the staging address and out again: the only way to learn that the
  GitHub pepper is the Worker's `PIN_PEPPER`.
- [The hosted staging deploy](docs/guides/hosted-deploy.md), "Try it with the
  fictional store": the owner's steps, who the people are, and how to empty
  the staging database again before the real copy.
- **The sign-in page takes a PIN of 4 to 8 digits** in the Operations app, as
  its server and Staff screen always did (the page stopped at 4, so a longer
  PIN could not be typed). Inside Apps Script the four-digit check and its
  words are unchanged. `tests/suites/ui-login-pin.js`, seen failing first.

New: `ops/test/seed-staging.test.ts` and `ops/test/staging-signin.test.ts`;
`ops/test/staging-config.test.ts` extended. Written first and seen failing on
the previous code and against each of ten deliberate mutations.

### Four holes from the review closed: cash to yourself, a manager seeing pay, the open report pages, confirming a copy (card R2; the review of Dec 5)

In the Operations app only; the Apps Script app is unchanged.

- **Nobody hands cash to themselves** (review A2): *You cannot hand cash to
  yourself: choose who is taking it.*, whoever records it, nothing written.
  The handover sheet has a **Handed to** list without the giver (the cash
  manager chosen unless they are the giver). Handing to anyone else is
  allowed. Old rows with giver = receiver read as before (their cash in
  nobody's hands) and can be voided.
- **A manager sees only their own pay** (A3): one rule, `viewerCanSeePay`,
  for every call that answers pay. History shows a manager their own payments
  and says so; schedule answers no longer carry another person's rate to a
  manager. Cash handovers are unchanged.
- **The report pages need the link** (A4 with A12,
  [ADR-0035](docs/adr/0035-the-report-pages-need-a-secret-in-the-link.md)):
  `?v=recon` and `?v=sales` answer only `k=<secret>`; anything else is a
  closed page (404). **Make a new report link** on Settings (admin) makes the
  secret and this app's link, shows both links once, and stops the old one. A
  message carries the link only while it is this app's (the imported old
  address sends none; Settings warns). The guides say to press it after the
  first sign-in.
- **A copy of an invoice on the books cannot be confirmed** (A8), by anyone;
  the confirm sheet offers **Set aside**. Voiding the original makes the copy
  confirmable; of two drafts that copy each other, the first confirmed wins.

New: `ops/test/review-r2.test.ts`, `tests/suites/ui-review-r2.js`; extended:
cash handling, receipt revisions, reconcile, public pages. The parity harness
declares three rules (`REPORT_LINK_RULE`, `PAY_RULE`, `SELF_HANDOVER_RULE`).
Written first and seen failing on the previous code and against ten
deliberate mutations. No migration.


### A stranger cannot lock you out of your own phone, nor guess fast from one address (card R1)

The Operations app's sign-in, for its public address (review of Dec 5, item
A1; [ADR-0034](docs/adr/0034-sign-in-limits-and-known-devices.md)):

- **A phone you have signed in on before keeps working** however many wrong
  PINs someone else types for your name. Each phone keeps a device token per
  person; its own wrong PINs are counted on their own (10 an hour).
- **A new phone meets three limits:** 5 wrong tries an hour lock a name (as
  before), 20 from one network stop that network, 200 in the whole store
  pause every new phone, each for the rest of the hour, each said in plain
  words ending *or ask a manager to let you sign in*.
- **Let them sign in** on the Staff screen (an admin for anyone, a manager
  for an employee): the person's next sign-in in 15 minutes skips the
  limits, once.
- **Nothing tells who exists or who has left:** a wrong name, a wrong PIN, a
  switched-off person and a person with no PIN get the same answer at the
  same cost. Someone switched off who types their right PIN is told so.
- **The audit log never holds a typed name** (a PIN typed into the name box
  stayed there before); at most 30 refusals an hour per network are written.
  Network addresses are kept only as a keyed hash.
- Setting a PIN or deactivating someone forgets their phones. Inside Apps
  Script nothing changes.
- Migration 0021 (`device_tokens`, `signin_refusals`, `signin_passes`; not in
  the nightly copy).

New: `ops/test/signin-limits.test.ts`, `tests/suites/ui-signin-devices.js`;
`ops/test/auth-login.test.ts`, `staff-admin.test.ts` and `backup-copy.test.ts`
updated for the new words and tables. Written first and seen failing on the
previous code and against ten deliberate mutations.

## Right days, readable money, a close that cannot be lost, and closing a till someone left open (card R3)

The December 5 review (items A5, A6, A9, A10), in the Operations app. Inside
Apps Script every screen renders exactly as before (tests compare it with a
copy of the old code, byte for byte).

- **A day is shown on its own day.** A till closed on Saturday read "Dec 4"
  on a phone in Toronto (the page read `"2026-12-05"` as midnight UTC): Recent
  shifts, the lotto log, the close sheet's hint, commission and payment dates,
  the rule editor. One helper now reads the three numbers and never a time zone.
  "Today" (the Sales range, the week, the Reconcile list, a new rule's date, the
  handover date) is Toronto's day, not the device's. `tests/suites/ui-dates.js`
  runs under four time zones and asserts the result is the same in each.
- **The no-login 7-day report files each lotto count under its own day** (it
  filed it under the day before) **and shows the day's latest count** (it showed
  the earliest). The one deliberate difference from the old app's page: declared
  once in `ops/parity/lotto-day.ts` and printed by every parity run.
- **Money has thousands separators:** `$238,076.51`, `-$1,234.50` (Operations
  app); the Sales total cards stack two to a row and never cut a figure on a
  phone; the big amounts on Payroll, Cash Handling and My Pay shrink instead of
  clipping. A Sales day row whose cash sales were left blank says "cash not
  entered" instead of "$0.00". `tests/suites/ui-money-format.js`.
- **A close cannot be lost.** An expired session during Close shift (or any
  write from a sheet) opens the sign-in form over the sheet; the same person
  signing in has the same call sent again with every figure intact; a different
  person is told the figures were discarded. A lost connection or a server error
  says so in plain words and keeps the sheet. No code (`NOT_LOGGED_IN`,
  `NETWORK_ERROR`...) is shown any more. `tests/suites/ui-errors.js`.
- **A manager or admin can close a till someone left open:** the card says whose
  it is and since when and offers **Close for <name>**, with a required reason
  (3 to 300 characters). The cash counted and the day's hours stay the
  cashier's; the audit row is the manager's and carries the reason. An employee
  reads "In use by <name>". New calls `rpcCloseTillFor` and
  `rpcGetOpenTillsToClose` (`ops/contracts/rpc-ops.json`).

New: `ops/test/close-for.test.ts`, `ops/test/sales-blank-cash.test.ts`,
`ops/parity/lotto-day.test.ts`, `tests/suites/ui-dates.js`, `ui-money-format.js`,
`ui-errors.js`, `ui-close-for.js`. Each was seen failing against deliberate
mutations of the code it covers.

### One person can work both tills in a day, and a manager can fix shifts (card R4; the owner, Dec 5)

Operations app only; the Apps Script app is unchanged, and every screen inside
it renders as before ([ADR-0037](docs/adr/0037-a-day-can-reopen-and-a-manager-can-correct-it.md)).

- **A second till the same day opens** (the review's item A7). Maya closes
  cstore at 13:00 and opens vape at 16:00; she can also open cstore again
  (`CST-<date>-<staff>-2`). Her day reopens: back in progress, the start kept,
  one audit row `attendance.reopen`. A day marked *did not work* opens too, in
  progress from the open. Opening a till is never refused because of the day,
  its pay or a correction.
- **A split shift is paid for the hours worked:** the last close counts from
  the start to the last close, less every stretch over 30 minutes with no till
  open. Cstore 9:00–13:00 and vape 16:00–20:00 is 8 hours, not 11. With no such
  gap the hours are exactly what they were.
- **Pay is never lost or paid twice:** a day paid in part or in full that gains
  hours is owed only the difference; a day whose hours were corrected by hand
  keeps them when it reopens, and its notes say what the close added.
- **A manager can fix an employee's shifts** on the Schedule screen: correct a
  day (also one in progress: its start while the till is open, its end once
  the till is closed), add a day worked, **Started at…, still working** for
  someone covering with no till, and **Give this shift to…** someone else in
  one step. Never their own day, a manager's or an admin's: *"A manager cannot
  correct their own day or another manager's: ask an admin."* A manager sees
  hours, not pay. An earlier day still in progress reads *still open: needs an
  end time*. A manager can also enter a missed shift for an employee on the
  Sales screen. Till money corrections stay admin only.
- The parity run declares the difference once: `SECOND_OPEN_RULE`
  (`ops/parity/second-open.ts`), applied in 3 of the 1,020 cases.

New: `ops/test/second-till.test.ts`, `ops/test/manager-corrections.test.ts`;
extended: `tests/suites/ui-schedule-corrections.js`,
`tests/suites/ui-missed-shifts.js` (Apps Script byte for byte against a frozen
copy, `tests/suites/_lib/schedule-sales-before-r4.txt`). Changed to the new
behaviour: the role and open-refusal assertions in
`ops/test/attendance-corrections.test.ts`, `ops/test/missed-shifts.test.ts`,
`ops/test/till-sessions.test.ts` and `tests/suites/ui-no-rate.js`. Written
first and seen failing on the previous code, and against twelve deliberate
mutations.

### A manager can fix their own shift and a till's money, commissions are hidden from a manager, and a new phone's lockout lasts a day (card R5; the owner, Dec 6)

The owner answered the defaults cards R1 and R4 took. In the Operations app
only; the Apps Script app and its screens are unchanged.

- **A manager can fix their own day and another manager's** on the Schedule
  screen (correct a day, add a day worked, started-still-working, give a
  shift), and enter their own or a manager's missed shift; never an admin's or
  a payroll admin's: *"A manager cannot correct an admin's day: ask an
  admin."* On their own day they see their own rate, what was paid and what
  they are owed; on anyone else's, hours only. The audit row of a manager's
  own day begins **`Own day: `**.
- **A manager can correct a closed till's money figures** (Sales, **Correct
  this till**): an employee's, their own or another manager's, never an
  admin's or a payroll admin's (*"A manager cannot correct an admin's till: ask
  an admin."*). Everything else about a correction is as before. Their own
  till's audit row begins **`Own till: `**. The sheet says only that a
  commission run covers the day, not which.
- **Commissions are hidden from a manager:** the commission runs, the rules and
  the paused line are refused to one; the More drawer no longer offers
  Commissions to a manager; their own commission stays on My Pay.
- **A phone that has not signed in before is locked out for a day** after five
  wrong PINs for a name (`login_lockout_mins` defaults to 1440; it was 60).
  Known phones are never locked out. The words say hours (*Try again in about
  23 hours, …*). A stored value still wins; the Settings screen warns while it
  is under 1440, and the cutover guides say to set 1440 after the import (the
  Sheet stores 60). The staging seed stores 1440. A lock set longer than a day
  in Settings now lasts its whole length (the day's housekeeping no longer cuts
  it short).
- The parity run declares the commission refusals inside `PAY_RULE`
  (`ops/parity/deliberate.ts`).

New: `ops/test/manager-own-day.test.ts`, `ops/test/signin-lockout-day.test.ts`;
extended: `tests/suites/ui-schedule-corrections.js`,
`tests/suites/ui-till-corrections.js`, `tests/suites/ui-missed-shifts.js`,
`tests/suites/ops-ui-build.js` (and `tests/suites/ui-no-rate.js` lifts the new page helper). Changed to the new rules: the manager and
lockout assertions in `ops/test/manager-corrections.test.ts`,
`ops/test/till-corrections.test.ts`, `ops/test/cron.test.ts`,
`ops/test/auth-login.test.ts`, `ops/test/signin-limits.test.ts`,
`ops/test/config.test.ts`, `ops/test/staff-admin.test.ts`,
`ops/test/staging-signin.test.ts` and `ops/test/seed-staging.test.ts`. Written
first and seen failing on the previous code, and against thirteen deliberate
mutations.

### The database itself refuses to rewrite a money record (card R7; the review of Dec 5, item A13)

In the Operations app only; nothing a person sees changes.

- **The app's database role may update only the columns the app's code
  updates** (migration `0022_money_columns_locked.sql`,
  [ADR-0039](docs/adr/0039-the-app-role-may-update-only-the-columns-it-updates.md)).
  A payment's amount, person, date and method, a payment item, a handover's
  amount, giver, receiver and day, a handover item, who, which till and which
  day of a till session or a sales row, a bonus's amount, person, rule and
  run, a commission run, a reconciliation, a shift's person and day, and a
  person's id are refused by Postgres (*permission denied*), whatever the code
  does. Voiding, a till correction's figures, a bonus's status and everything
  the Staff screen edits (role, active, rate and PIN included) stay allowed:
  the ADR says what that leaves a leaked app login able to do.
- **The list of what the app may update** is checked in,
  `ops/src/db/app-updates.json`: each table and column, the code that updates
  it and why. A test holds the database's grants and every `UPDATE` in
  `ops/src` and `ops/tools` against it, and names the file, line and column to
  grant when a new one is added.
- A second close of the same till no longer rewrites the sales row's id,
  person, till and day (they are its session's): it writes the figures only.

New: `ops/test/app-update-grants.test.ts` (the catalog against the list, the
code against the list, 39 refused changes as `ops_app`, the audit log, the
migration twice and onto a database at 0021 holding rows),
`ops/test/app-role-writes.test.ts` (37 accepting calls of 32 write RPCs
through the real router as `ops_app`, every RPC of both contracts accounted
for), `ops/test/helpers/update-scan.ts`; extended: `ops/test/sales.test.ts`.
Written first and seen failing before the migration (43 failures) and on the
old `Sales.write`, and against eight deliberate mutations.

### A past week's commissions can be recalculated after its sales changed (card R6; the review of Dec 5, item A11)

Operations app only; the Apps Script app is unchanged.

- **Recalculate this week** on the Commissions screen, for an admin or a
  payroll admin, on each week's first run: a preview in plain words (who, was
  → now, what happens, the totals), a reason, then **Recalculate**. It works the
  week out again with the engine's own arithmetic and the sales as they are
  now. A proposed or approved amount that changed is cancelled and proposed
  again (approved again by a person); a paid one that should have been more
  gets a proposed adjustment for the difference; one that should have been
  less is said in words (*"… was paid $X more than the corrected sales give.
  Nothing is taken back automatically."*) and nothing is taken back. Nothing is
  edited or deleted, and nothing becomes payable without approval
  ([ADR-0038](docs/adr/0038-a-recalculated-week-replaces-proposals-and-adjusts-what-was-paid.md)).
- The apply does only what the preview showed: if anything changed in between
  (a sale, a rule, an approval, a payment) it says *Something changed since you
  looked: look again.* A payment of the same bonus at the same moment is either
  seen (and the new preview shows the adjustment) or refused (the bonus was
  cancelled).
- A week whose sales were written to after its run, and whose recalculation
  would change something, is marked **Sales changed since this run**; a
  recalculated week says when, by whom and why. A week that never had a run is
  refused (*This week has no run: use Run.*).
- After a till correction or a missed shift an admin's sheet says *A commission
  run covers this day: recalculate that week on the Commissions screen.* A
  manager's line is unchanged.
- New calls: `rpcPreviewCommissionRecalc`, `rpcRecalculateCommissionWeek` and
  the run list's `rpcGetCommissionWeekMarks` (admin and payroll admin). No
  schema change: a recalculation is recorded as one `commission.recalculate`
  audit row on the week's first run. The engine's loop is now
  `proposeLines` in `ops/src/modules/commissions.ts`, called by the run and the
  recalculation alike (the parity run is unchanged).

New: `ops/test/commission-recalc.test.ts`, `tests/suites/ui-commission-recalc.js`
(with the frozen `tests/suites/_lib/commissions-before-r6.txt`). Changed to the
new words: the commission-line assertions in `tests/suites/ui-till-corrections.js`
and `tests/suites/ui-missed-shifts.js`. Written first and seen failing, and
against twelve deliberate mutations.

### Taps that answer at once: the app next to its database, a tap that is seen, and sign-out that does not wait (card R8; the owner, Dec 6)

The owner tried the hosted app on an iPhone: the functions were right, but taps
were "glitchy" (*nothing happened, then it worked*), and signing out and a toast
were named. In the Operations app only; inside Apps Script the page and its
`call()` are exactly what they were.

- **The Worker runs next to its database.** `ops/wrangler.toml` gives the
  top level (production) and `[env.staging.placement]` the hint
  `region = "aws:us-west-2"` (the database is in Oregon, the people in Toronto);
  the guides say to change it with the database. Both wrangler dry runs pass
  with the pinned 4.168.
- **A call makes three trips to the database before its own work, not six.** The
  session and the one setting it needs are one statement, and it needs no
  begin/commit of its own (its renewal is one statement that commits by itself and
  still stays when the call is then refused). Nothing is kept between requests.
  `ops/test/rpc-round-trips.test.ts` counts the trips of the real client for the
  fixed part and the calls a phone makes most, and fails if they grow.
- **Every `/rpc` answer says what it cost** in `Server-Timing` (`total`, `conn`,
  `db`, `q`: numbers only); `/health` and the app page carry `total`. A
  `timings` command (`ops/tools/staging.ts`) prints one line after the deploy's
  sign-in check (sign-in and two reads, the runner's stopwatch and the Worker's
  figures; never a token, a PIN or a name; a slow call is printed, not a failure).
  The workflow needs the step added.
- **A tap is seen at once.** Everything the finger can press dims on touch
  (opacity and brightness only, so nothing moves; one passive touch listener so iOS
  paints it on plain elements); a call that has waited 150 ms shows one thin line
  at the top, counted over overlapping calls and off after an answer, an error or a
  sign-out; the same write sent twice while the first is on its way is one request.
- **Sign-out is immediate**, the server is told afterwards and a failure is not
  shown. An answer to a call sent under a person who has left (signed out, or
  someone else signed in) is dropped, so the "Session expired — please sign in
  again" toast over the sign-in page of someone who had just signed out is gone
  (reproduced first, in a browser with every call delayed: sign out, then press ↻
  before the server has answered). A toast goes at the first touch.
- **The app page is revalidated, not downloaded, on a repeat open**:
  `Cache-Control: no-cache` with its ETag (a 304), where it was `no-store`; the
  public pages and anything with no ETag stay `no-store`.
- [ADR-0040](docs/adr/0040-a-tap-is-answered-by-the-page-before-the-server.md).

New: `ops/test/rpc-round-trips.test.ts`, `ops/test/server-timing.test.ts`,
`ops/test/staging-timings.test.ts`, `ops/test/page-cache.test.ts`,
`tests/suites/ui-taps.js`; extended: `ops/test/staging-config.test.ts`. Written
first and seen failing on the previous code, and against ten deliberate
mutations.

### Correcting a till says when a commission already paid is now too high (card R10; the owner, Dec 6)

The owner: *"just flag it to admin/manager when he did the correction"*. In the
Operations app only; inside Apps Script nothing changes.

- After a till correction that changes a sales figure, and after a missed shift
  is entered (and in its preview, before saving), when a commission run covers
  the day, the sheet says what that did to the week's commission, worked out
  by the recalculation's own preview on the sales as they now are.
- An admin reads *&lt;name&gt; was paid $X more commission for the week of
  &lt;Monday&gt; than the corrected sales give. Nothing is taken back
  automatically.* for each person paid too much, and *The week of &lt;Monday&gt;
  needs recalculating: open Commissions.* for any other difference.
- A manager reads *This correction changes a commission for the week of
  &lt;Monday&gt;, and one was already paid: tell an admin.* or *…: an admin or
  payroll admin will recalculate it.*, with no amount, name or rule, their own
  till included.
- The correction's audit row keeps it (*commission: paid too much for the week
  of &lt;Monday&gt;*, with the person and the amount), and the week is marked
  **Sales changed since this run** on the Commissions screen.
- The check never costs the correction: it only reads, in a savepoint (the new
  `aside` in `ops/src/db/tx.ts`); if it fails the correction is saved and an
  admin reads *The commission could not be checked: look at the Commissions
  screen.* It is skipped when no run covers the day, and adds eleven round
  trips (nine reads, the savepoint and its release) when one does. No call,
  column or grant was added; nothing is taken back
  ([ADR-0038](docs/adr/0038-a-recalculated-week-replaces-proposals-and-adjusts-what-was-paid.md#changed-dec-6-the-owner-the-correction-itself-flags-an-overpaid-commission)).

New: `ops/test/correction-commission-flag.test.ts`, the `aside` cases in
`ops/test/db-tx.test.ts`, the card R10 sections of
`tests/suites/ui-till-corrections.js` and `tests/suites/ui-missed-shifts.js`
(with the frozen `tests/suites/_lib/corrections-before-r10.txt`). Written first
and seen failing against the code before the change, and against nine
deliberate mutations.

### The database records every change to a person's role, pay, PIN and on/off switch, and an admin is told about changes made outside the app (card R9; the owner, Dec 6: "log it")

In the Operations app only.

- **A record kept by the database itself** (migration
  `0023_staff_change_log.sql`; [ADR-0039, "Changed (Dec 6, the owner)"](docs/adr/0039-the-app-role-may-update-only-the-columns-it-updates.md#changed-dec-6-the-owner-the-database-records-staff-changes)):
  one row in `ops.staff_change_log` for every person added and every change of
  role, pay rate, on/off switch, tills or PIN, whoever makes it, through the
  app or by hand with a database login. It holds when (the database's clock),
  who was changed, what (old and new; for the PIN only *that* it changed, never
  a hash), the database login, the transaction, and who the app said was
  acting. It records; it does not refuse. The app's database login cannot
  change, remove, truncate or add a row, or switch the trigger off (each
  refused, `42501`); the owner and a superuser can.
- **The app says who is acting** on each of its own staff writes, in the same
  transaction (`ops/src/db/actor.ts`): the signed-in admin or manager on the
  Staff screen, `tool:pin:set`, `tool:import:sheet`, `tool:seed-staging`. A
  read call sends nothing more (9 statements before and after); a staff write
  sends one more. `pin:set` now runs in one transaction.
- **The Audit log screen** (admin) shows *"1 change to people's role, pay, PIN
  or on/off switch was made outside the app in the last 90 days."* with **See
  them** when the record holds changes nobody was named for, and a folded list
  of the record in words (*role employee → admin*, *pay rate $17.20/hr →
  $18.00/hr*, *PIN changed*; *by the app as Priya Nair*, *outside the app
  (database login ops_app)*). New admin-only call `rpcGetStaffChangeLog`
  (`ops/contracts/rpc-ops.json`). Inside Apps Script the screen is as before.
- **A restore of a nightly copy** brings the record back exactly as the copy
  held it and adds no row of its own (the trigger is off for the restore's one
  transaction, and on again before it checks and commits).

New: `ops/test/staff-change-log.test.ts`, `tests/suites/ui-staff-change-log.js`
(with the frozen `tests/suites/_lib/audit-screen-before-r9.txt`), and card R9
assertions in `ops/test/import-tool.test.ts`, `seed-staging.test.ts` and
`backup-restore.test.ts`. Changed: `backup-restore.test.ts`'s "not empty"
message now also names `staff_change_log` (adding a person by hand writes a
row there too). Written first and seen failing, and against eleven deliberate
mutations.

### Reconcile tells each cashier's result, by the close's own thresholds; two money calls no longer deadlock; the pay screen stops promising a check it does not make (card S1; the review of Dec 5, items B1 and B9)

Operations app only; Apps Script renders and behaves as before.

- **Each cashier on their own** (B1, [ADR-0041](docs/adr/0041-reconcile-reports-each-cashier-and-uses-the-closes-thresholds.md)).
  Two people on cstore in a day, one $12.40 short and one $15.00 over, read
  "+$2.60". Now each cashier's cash gets the close's own verdict
  (`getVarianceStatus`, the one function), the till's status is the worst of
  them, and the net is said to be *the net of 2 cashiers* with each cashier
  under it: on the Reconcile screen (today, the history, a past day's sheet),
  in the answer (`cashiers`), and in the message.
- **Minor is minor.** A −$2.00 was *minor* at the close and *investigate* in
  reconcile; reconcile now stores and shows *minor* (migration 0024 widens
  `validation_results.status`; no column added), and the message says
  "⚠️ cash short $2.00 (minor)".
- **The message keeps its parameter count** (ADR-0007): with two or more
  cashiers the cash parameter is "$1100.00 / $1102.60 (net var +$2.60 of 2
  cashiers) ⚠️ · Cleo Marsh -$12.40 minor · Dara Vance +$15.00 minor" (200
  characters at most, shortened by rule, never mid-figure) and the result
  "⚠️ cash off for 2 of 2 cashiers (minor)". Before, the same day sent
  "$1100.00 / $1102.60 (var +$2.60) ⚠️" and "⚠️ cash over $2.60".
- **The no-login 7-day page** shows a day's latest result for each till once,
  with "run again at 20:10"; a till of two cashiers gives each one's figure (no
  names). The earlier results stay in the database and on the Reconcile screen.
- **Vape with Clover off** reads "credit $60.00 · debit $40.00, not verified"
  (as entered), not "single total".
- **One lock order for money** (B9). A till correction and a cash handover for
  the same cashier at the same moment deadlocked (40P01; one answered
  SERVER_ERROR). The correction now locks the cashier's staff row first, like
  the handover, payments and the day correction; the order is written once in
  `ops/src/db/tx.ts` and in `docs/architecture/overview.md`.
- **The pay screen's promise** (B9). The docs said paying stops on a day whose
  scheduled and worked hours differ; it never did, in either app (the old
  server's own code shows no day is ever a mismatch). The dead server check and
  the page's panel (`renderPayMismatch_`) are gone; what `rpcPayShifts` accepts
  and pays is unchanged; no payroll answer carries a day's real scheduled hours,
  so nothing is marked in their place.
- **Three small ones:** the pay toast counts days ("2 shifts (1 in part)", "1
  shift"); a one-person commission rule names the person, not "S_002"; a day's
  correction saved with no edit keeps its times and hours (it moved by 0.01h).

New: `ops/test/reconcile-cashiers.test.ts`, `ops/test/lock-order.test.ts`,
`ops/test/day-correction-unchanged.test.ts`, `tests/suites/ui-reconcile-cashiers.js`,
`tests/suites/ui-pay-sheet.js` (with the frozen `tests/suites/_lib/recon-screen-before-s1.txt`,
`pay-sheet-before-s1.txt`, `public-reconcile-before-s1.txt`), `ops/parity/reconcile-cashiers.ts`
(the one declared rule, `RECONCILE_CASHIERS_RULE`), migration `0024_validation_results_minor.sql`.
Changed, for the new behaviour: `ops/test/reconcile.test.ts` (the minor band,
"(minor)"), `reconcile-past.test.ts` (the golden's $6 short is minor; the audit
row's cashiers), `public-report.test.ts` (two added row fields); the lifted
helper lists of `ui-recon-unverified.js`, `ui-reconcile-past.js`, `ui-no-rate.js`.
Written first and seen failing against the code before the card.

### The app on a phone: names stay beside the schedule, the PIN is hidden, a form is not lost by a stray tap, and Save is always in reach (card S3; the mobile review of Dec 5, items B3 and B4)

The mobile review measured the hosted app at 320 and 390 wide and found eight things on a phone. In the
Operations app only; inside Apps Script every screen renders and behaves exactly as it did (a frozen copy
of `openSheet`/`closeSheet` is compared byte for byte).

- **The Schedule's names stay beside the days.** The name column was meant to be sticky and never stayed at
  320: the grid was 288 px wide with 618 px of columns running out of it, and a sticky element cannot leave
  the box it sits in. The grid is now as wide as its columns; names wrap; a fading edge on the right shows
  that it scrolls and is gone at the end.
- **The sign-in PIN is shown as discs** (the sign-in page and the in-place sign-in; the Staff screen's PIN
  fields already were). It stays a number-pad field with autofill off, and is `type=text` with masking, so no
  password manager offers to save it; a browser that cannot mask text gets `type=password`.
- **A stray tap does not lose what was typed.** A tap on the backdrop, the ✕, Cancel or Close, Escape or the
  phone's Back on a sheet with something typed in it asks "Discard what you typed?" (Keep editing, or
  Discard). A sheet nobody typed in closes at once; a save closes without asking.
- **Save is always in reach.** A sheet is a header, a body that scrolls and an action row that stays at the
  bottom above the home bar, on the dynamic viewport so the address bar does not hide it; the title wraps
  clear of the ✕. Checked at 320x568, 390x844 and 844x390 on the six long sheets.
- **Pinch zoom is allowed and fields do not zoom the page**: the viewport tag is changed at run time, fields
  are 16 px or more.
- **Text is 12 px or more and every button is 44 x 44 and 8 px from the next** (the header buttons, the ✕, "←
  More", the week arrows, Receive, Void, Edit and Deactivate, "Show items", the checkbox rows).

New: `tests/suites/ui-phone.js` (with the frozen `tests/suites/_lib/sheet-before-s3.txt`). Changed:
`ui-errors.js` lifts one more function (`opsHidePin_`, which the in-place sign-in now calls) and gives its
stub elements `setAttribute`. Written first and seen failing, and against ten deliberate mutations. A dated
section "Changed (Dec 6): forms on a phone" in
[ADR-0040](docs/adr/0040-a-tap-is-answered-by-the-page-before-the-server.md); no new decision.

### An assistant's key sees only what its person may see; filing a receipt by hand takes fewer steps and reads in plain words (card S6; the review of Dec 5, items B7, B8 and the receipts' part of B10)

- **An assistant's key sees what its person sees in the app**
  ([ADR-0042](docs/adr/0042-an-assistants-key-sees-what-its-person-sees.md)),
  by the person's role and on/off switch as they are at each call. A key made
  for an employee lists and is shown only that employee's own receipts of the
  last 7 days, as the Receipts screen does (the same function decides both);
  a colleague's receipt answers exactly as one that does not exist, and the call
  is recorded as refused (`not_yours`). The businesses' identifying details,
  the emails checked and proposing drafts are for the roles whose screens show
  them; another key is not offered those tools and is refused them
  (`not_for_role`). A person switched off, or a role changed during the day,
  counts from the next call.
- **The assistant is told the truth**: a check it cannot fix (the business, a
  duplicate, a statement, another currency, a credit note's sign) is *for a
  person to settle*, not a failure to propose again for; an upload kept is
  *kept, waiting for a person*, never *confirmed*.
- **Filing by hand** ([ADR-0032, Changed (Dec 6)](docs/adr/0032-one-receipt-form-for-every-kind.md)):
  the by-hand sheet shows the 7 fields nearly every receipt needs (supplier,
  date, total, HST, tax inside, what it is, kind of purchase) and folds the
  other 16 under *More details*; the date and the kind are marked required and
  refused at their field before anything is sent. The review pre-chooses the
  supplier whose name matches exactly and the business (the uploader's only
  business, what was said when it was added, or the uploader's last receipt on
  the books), never on a tie, each marked *Chosen for you: check it*; it marks
  what confirming needs and says what is missing at its field; it opens at its
  top after *Keep the draft*.
- **A statement is filed, not counted, in one step**: *File, not counted*, with
  no kind of purchase, no reason and no failed-checks list. It is not in the
  books' totals or the cost history.
- **Tax inside the total**: a receipt that prints *of which HST 7.15* is entered
  as it reads (HST 7.15, tax inside: yes) and passes; its HST is in the books'
  HST total to the cent. Before, the check said *one of the two is a
  misreading*, and deleting the HST to get round it dropped it from the books.
- **Plain words**: the duplicate check, *What was changed at review* and a
  replaced invoice's void reason name a receipt by its supplier, date and total,
  never an id; *N changed at review* counts what a person corrected, not
  choosing the business, the supplier or the kind; *Signs* reads *Identifying
  details* on the confirm sheet and on Businesses; the old purchase list's empty
  state says what the list is and names no file.
- **Receipt uploads and views fail in plain words**, through the same path as
  every call: no code or status text; an ended session goes to sign-in as
  everywhere else; a connection cut before an answer says so, and that a file
  over the limit may be why.

Migration 0025 (two refusal reasons; a confirmed statement needs no kind). New:
`ops/test/mcp-person-sees.test.ts`, `ops/test/receipt-by-hand.test.ts`, and
card S6 assertions in `tests/suites/ui-receipts.js`. Changed (each now says
what this card changed): the assistants' test keys are an admin's by default
(`ops/test/helpers/mcp.ts`), the email scans run on a manager's key; the
expectations of `mcp-receipts`, `receipt-drafts`, `receipt-kinds`,
`receipt-review`, `receipt-revisions` and `receipt-emails` for the words and
counts above; two by-hand saves in `ui-receipts.js` now give the kind and the
date. Written first and seen failing, and against ten deliberate mutations.

### A payment's id can no longer collide with another made in the same second (Dec 6)

In the Operations app a payment's id ended in three random characters, as in
the old app; its items, a handover and a bonus already ended in ten. Two
payments recorded in the same second could share an id about once in 46,000
pairs: the second was refused with a server error and nothing was written.
Card S1's new test, which records fifty payments at one frozen instant, hit it
on the staging run of Dec 6 (about one run in forty). A payment's id now ends
in ten random characters. Ids already stored are untouched, and nothing reads
the random part. `ops/test/lock-order.test.ts` asserts the shape (seen failing
first); `ops/test/payments.test.ts` expected the old shape and now expects the
new one.

### Every pay, undo and void asks first, in the app's own sheet, with a reason; one reason rule (card S4; the review of Dec 5, item B5)

In the Operations app only; inside Apps Script every `confirm(` of the page stays exactly as it is (a frozen
copy of the ten functions that hold one is compared byte for byte, and run there with the box answering OK
and Cancel).

- **One confirm sheet.** Paying, undoing a payment and voiding a handover were one tap on the browser's own
  OK box, which on a phone cannot show what will happen. Every place that asked that way now opens the
  app's own sheet: pay shifts (who, how much, by what method, and which days the amount pays: *Sep 15,
  2026: $130.00, in full*), pay a bonus, undo a payment, void a handover, cancel a scheduled shift, cancel
  a proposed commission, force a re-run (the week named), deactivate a commission rule or a product, clear
  or send the shopping list. The button says the action (*Pay $200.00*, *Undo this payment*, *Void this
  handover*), red when it takes something back, and is never the default focus; Cancel sends nothing. Two
  taps send one call. After it the sheet closes, a toast says what happened and the screen loads again.
- **Approve asks too**: who will be owed how much, and that it becomes payable (*Approve $52.32*). Approve
  and Cancel are 44 px high and 8 px apart.
- **A reason, kept.** Undoing a payment, voiding a handover, cancelling a proposed commission, a forced
  re-run and deactivating a rule ask why (3 to 300 characters); the reason is in the change's audit row
  (`after.reason`) and, for an undo, on the payment. Paying and approving ask none. The server checks a
  reason it is given and accepts a call without one, as before: the old app and the frozen contract send
  none and the parity cases pass untouched. The page always sends one; the API accepts none until the old
  app is retired.
- **One reason rule** (`ops/src/lib/reason.ts`): the eight copies (till and day corrections, a past day's
  reconcile, Staff, ending a till match, a receipt's confirm and void, setting an original aside,
  withdrawing an assistant's key) are one function: one line, 3 to 300 characters counted as a person
  counts them (an emoji is one), trimmed, white space made single. Each keeps its own words for a refusal.

New: `ops/src/lib/reason.ts`, `ops/test/confirm-reasons.test.ts`, `tests/suites/ui-confirm.js` (with the
frozen `tests/suites/_lib/confirm-before-s4.txt`). Changed, for the new behaviour: `ops/test/payments.test.ts`
(the undo's audit row now holds its reason), `ops/test/bonuses.test.ts` (a cancel reason of one character,
"x", is now refused through the RPC: the setup gives "Not owed"), `tests/suites/ui-no-rate.js` and
`tests/suites/ui-pay-sheet.js` (the Operations app's Pay now asks first: they tap the sheet's Pay). No
migration, no new call, no change to `ops/contracts/rpc.json`. A dated section "Changed (Dec 6): one
confirm sheet, one reason rule" in
[ADR-0040](docs/adr/0040-a-tap-is-answered-by-the-page-before-the-server.md#changed-dec-6-one-confirm-sheet-one-reason-rule).
Written first and seen failing against the code at a84dc85, and against ten deliberate mutations.

### Settings that say what they do, a message that was not sent in plain words, docs that are true (card S5; the review of Dec 5, items B6, B11 and the rest of B10)

- **Settings.** The three keys nothing reads (`commission_run_day`,
  `commission_run_hour`, `timezone`) are no longer listed (they stay stored, and
  the old app keeps using them); `ops/test/settings-readers.test.ts` fails if a
  listed key has no reader. Every label is written from the code that reads the
  key: the card-split switches (yes = credit and debit apart), the ePOS date
  (it decides the layout a correction offers: not "reporting only"), the card
  difference (checked whether or not the till splits), the cash manager shown by
  name. Warnings, never refusals, where settings disagree: card layout against
  the ePOS date, minor below OK, messages on with no token, number, address or
  template, Clover on without a merchant ID or token, the till link on without
  address or key, a cash manager no longer active, the archive days against the
  storage rule's 30. One refusal: the minor limit below the OK limit (and the OK
  limit above the minor), in words.
- **A message that was not sent**, in the Operations app: a cashier or manager is
  told *The close message could not be sent. The close itself is saved. Tell a
  manager.* (the open and Reconcile today have their own first sentence); an
  admin the same, then the cause from the setup check. The server's answers and
  the audit rows are unchanged; Apps Script keeps its line.
- **No JavaScript error's words reach a person**: a message that carries one
  (or says a value was `undefined`) goes out as *Something is missing from that
  request.* for every call except the ten a parity case compares with the old
  app's text (`KEPT_AS_OLD` in `ops/src/rpc/plain.ts`).
- **Docs**: the close message links to the sales page, not `?v=recon`; the
  lotto reserve fed does not include the top-up (ADR-0008 corrected, the
  glossary, data model and Shifts and the close); a PIN is 4 to 8 digits in the
  Operations app; the drawer per role; no screen edits clock times; the numbers
  in the README, showcase and overview.

No migration, no ADR. New: `ops/test/settings-s5.test.ts`,
`ops/test/settings-readers.test.ts`, `ops/test/send-failure-words.test.ts`,
`ops/test/handler-inputs.test.ts`, `tests/suites/ui-settings-s5.js`. Changed
(each for the new words or the keys no longer listed): `ops/test/settings.test.ts`
(four expectations), and the lifted function lists of `ops-ui-build`,
`ui-backups`, `ui-review-r2` and `ui-till-link` (one more helper). Written first
and seen failing against BASE.

### Take the figures out: a CSV of the books, of pay, and of each day's sales (card S2; the review of Dec 5, item B2)

- **Three downloads, in the Operations app only**, each on the screen that already shows its rows
  ([ADR-0043](docs/adr/0043-exports-are-plain-csv-through-single-use-tickets.md); the owner's guide, column by
  column: [Downloads](docs/guides/exports.md)):
  - **The books**: *Download (CSV)* beside *Show* on *On the books* (admin, manager, payroll admin). One row per
    receipt on the books of one business for a range; voided and replaced receipts only on request, marked. The
    file's subtotal, HST and total are the list's totals to the cent.
  - **Pay**: *Download pay (CSV)* under *← More* on History, for an admin or a payroll admin only; a manager and an
    employee are not offered it and the server refuses them, by the call and by the file's address. One row per
    worked day or bonus paid, for everyone; undone payments marked.
  - **Sales by day**: *Download sales by day (CSV)* at the foot of the Sales filters (admin, manager, payroll
    admin). One row per close, every figure in the close's own card shape, the cash counted and the variance;
    the totals are the screen's.
- **The file is plain**: UTF-8 with a BOM, a header in plain English, `YYYY-MM-DD` dates, money as plain numbers,
  a blank as a blank (never 0), and no cell that a spreadsheet would run as a formula (a supplier named `=cmd` is
  written `'=cmd`; a negative amount stays a number).
- **Fetched once**: a signed-in call checks who may, the range (at most 370 days) and the rows (at most 20,000,
  refused with words, never cut) and makes a ticket; the page posts it in a hidden form with the session in the
  body, never a URL. A ticket works once, for two minutes, for the person who asked and the file asked for.
  Every file is in the audit log (who, which file, the range, the business, the rows; never the contents).

New: `rpcStartExport` and `POST /files/export/<file>` (`ops/src/exports/`), `ops/test/exports.test.ts`,
`ops/test/exports-csv.test.ts`, `tests/suites/ui-exports.js`, ADR-0043, `docs/guides/exports.md`. No migration:
the ticket is two rows of the append-only audit log. Changed: `ops/test/app-role-writes.test.ts` lists the new
call as covered by its suite; `tests/suites/ui-receipts.js` gives its lifted screen a stub of the new button
function. Written first and seen failing, and against nine deliberate mutations.

### The receipt archive rule costs more than it saves: the guides now say not to set it (Dec 6)

The setup checklist told the owner to add a storage rule moving receipt files
to R2's "infrequent access" class after 30 days (the plan of Nov 28). The
owner's Cloudflare usage for the period showed 5 infrequent-access writes and 5
reads billed US$9.00 and US$0.90: those operations are billed by the million,
rounded up, with none included, while ordinary storage is free for the first
10 GB. The checklist and the receipts page now say not to add the rule, to
remove one that exists, and to set `receipt_archive_after_days` to 3650. The
app never moved a file (it only counts days), so the one code change is on
the Settings screen: 3650 is "archiving off" and is no longer warned about,
and the setting's description says so (`ops/test/settings-s5.test.ts`, seen
failing first; `ops/test/receipt-archive.test.ts` expects the new words).


### Receipt archiving is off unless someone turns it on, and the cost table is true and guarded (card R11, Dec 7)

On Dec 6 Cloudflare billed US$9.90: five R2 Infrequent Access Class A operations (US$9.00) and five Class B
(US$0.90). That class has no free allowance, bills by the million with one operation counted as a million, and
a rule that moves a file into it is itself an operation; commit 29f1b9d had already stopped the checklist
advising the rule. Now: the setting `receipt_archive_after_days` is **off unless a number is stored** (the
default is 3650, the off value, so a blank, a bad stored value and 3650 archive nothing, and a stored 1 to 3649
works exactly as before); the Settings screen's description says so first, and any stored number below 3650
shows one warning ("... That is only right if the receipt storage has a rule that moves files to cheaper storage
after N days, which costs more than it saves at this size. Clear this to switch it off."), none for blank or
3650. `docs/guides/hosted-deploy.md` "What this costs" is a table with one row per thing the app turns on (the
free allowance, the billing unit and its rounding, what the app uses, the pricing page and the day it was read;
what was not re-read is marked), with "What can make this cost money" and "How to see a charge the day it
happens". The setup checklist's cost section opens with a rule for whoever edits it. A new suite,
`tests/suites/no-archive-class.js`, fails if any doc under `docs/` or `ops/` tells a reader to add the class or
if the configuration sets a storage class or a lifecycle transition.

Changed: `ops/test/receipt-archive.test.ts` (the setting's default and a bad value now read as off; the existing
archived-file tests turn it on at 30 first; a new "off by default" group), `ops/test/settings-s5.test.ts` (the
three archive warnings are now one). Nothing changes inside Apps Script, in the contracts or in any migration. No
ADR (the archive decision had none: the change is written in `docs/components/receipts.md`, History).
New tests written first and seen failing against the code at 29f1b9d.

**The Monday commission run now fires on Monday on the hosted app (found on staging, Dec 7).** The two weekly
schedules were written `0 13 * * 1` and `0 14 * * 1`. Cloudflare counts weekdays from 1 = Sunday (its cron page,
read Dec 10: "Days of the week go from 1 = Sunday to 7 = Saturday"), so both fired on Sunday; the handler checks
that it is Monday 09:00 in Toronto, saw Sunday, and did nothing. No error, no audit row, no run: on staging the
week of Nov 30 got none. They are now `0 13 * * MON` and `0 14 * * MON` in `ops/src/cron.ts` and both sections of
`ops/wrangler.toml`, and `ops/test/cron.test.ts` fails if any schedule writes its weekday as a number. The same
check of staging showed the nightly copy has run every night since Dec 6 on the free plan (14 to 44 seconds).
Nothing changes inside Apps Script (its trigger is its own). New test written first and seen failing.


### A production deploy, and a database that says which environment it is (card K2, Dec 10)

The one hosted database is staging now and becomes production at the switch, while the staging Worker's settings
may still point at it; since the owner's decision of Dec 10, staging then lives on the owner's computer. Now every
database carries one fact, `ops.environment` (migration 0026): **staging**, **production** or **local**, written
only by `ops_owner` (`ops_app` can read it and nothing else). The first workflow that migrates a database marks it
as its own; `npm --prefix ops run db:migrate` marks a database on this computer **local**; after that only the
owner's `npm --prefix ops run environment:set -- --from <now> --to <new>` changes it (refuses without the current
value; audited). The staging workflow and the seed stop before touching a database that says production (one
sentence naming the secret); the new production workflow (`.github/workflows/ops-production-deploy.yml`: main
only, the GitHub environment `production`, its own `OPS_PROD_…` secrets, one run at a time, never cancelled)
stops on staging, local or the fictional store's `staging.seeded` row, refuses while the production Hyperdrive id
is the placeholder, checks `PIN_PEPPER` on `storeops-ops` by name, and deploys with
`--var OPS_ENVIRONMENT:production`. The Worker says its own environment (`OPS_ENVIRONMENT`: local at the top level
of `wrangler.toml`, staging for staging): before any scheduled job it compares the two and does nothing (one log
line) unless they agree; `/health` answers 503 `wrong_environment` in words. A staging Worker's page shows a thin
line "Staging: invented data", a local one "Local copy: not the live app"; production and Apps Script show nothing.
Each workflow can be paused by a repository variable (`OPS_STAGING_DEPLOY`, `OPS_PROD_DEPLOY` = `off`): a green
run of one line. Every hosted setting is now listed in `docs/guides/hosted-deploy.md` with Cloudflare's own
sentence for it, and the cost table has rows for the second Worker, the second Hyperdrive config, the four more
schedules (the Free plan allows 5 in all) and the GitHub environment (not re-checked).
[ADR-0045](docs/adr/0045-the-database-says-which-environment-it-is.md).

Changed tests: `backup-copy` (the table list), `backup-run`, `cron`, `keep-awake` (their databases are marked and
their Worker says its environment before a schedule fires), `staging-config` (two jobs, the environment check, the
migrate step through the tool), `staging-tool`, `staging-signin`, `staging-timings` (the deployed /health says
staging first). New tests (`ops/test/environment-marker.test.ts`, `ops/test/production-config.test.ts`) written
first and seen failing against the code at fa13f4e. Nothing changes inside Apps Script.

**The old app can be frozen after the move: one cell, nothing saved, nothing sent (card K1, ADR-0044).** On the
morning of the switch the owner sets `app_read_only` to `TRUE` in the old Sheet's `config` tab (and
`app_moved_to_url` to the new app's address) before downloading it. From the next call the old Apps Script app
changes no tab and sends nothing: every `rpc*` is listed once in `RPC_ACCESS_` in `WebApp.gs` as a read or a write,
and each of the 31 writes starts with a guard that refuses, before its session or any module, with one sentence
("StoreOps has moved to https://… This copy is read-only now, so nothing was saved."); signing in and out still
work and leave no audit row while frozen; the Notifier sends nothing from any path and its check names the freeze
without asking Meta; the Monday commission trigger does nothing; every screen shows one line at the top linking the
new app; both public pages say their figures stopped on the day of the last shift and that the current report is
in the newest message (no new address on them). Setting the cell back to `FALSE` undoes it, with nothing to repair.
No answer gains a field while not frozen, so the RPC contract and the 1,020 parity cases are unchanged. The owner's
own Sheet-menu items are not frozen; the commission run, the product imports and Reset say so in their prompt. The
Operations app never reads either key: the import leaves both rows out (counted with the left-out config rows: 6 on
the fixture, was 4), the Sheet-against-database check expects them left out by its own rule, and Settings does not
offer them. Proved by `ops/test/old-app-frozen.test.ts`: the whole old app booted over the fixture and frozen, every
`rpc*` called as each role with every parity case's arguments, plus the trigger, `onOpen` and the three pages, and
every tab equal to its snapshot cell for cell with nothing fetched (no read was found that writes). New suites
`tests/suites/read-only.js` and `ops/test/old-app-freeze-keys.test.ts`; new component page
`docs/components/read-only-mode.md`.

Changed: `ops/test/cutover-tool.test.ts` (the fixture's config tab now has the two rows, so 6 left-out config rows,
not 4, and the "not loaded" list names them), `ops/test/config.test.ts` (the two keys listed as left out of the
registry). New tests written first and seen failing against the code at fa13f4e.

**One schedule per Worker: the scheduled jobs are told apart by the Toronto clock (card K3).** Each Worker had four
cron triggers (two for the nightly copy, two for the Monday commission run), and Cloudflare's Workers Free plan
allows 5 per account, every Worker together: the production Worker could not have been deployed beside staging.
Now both sections of `ops/wrangler.toml` name ONE expression, `0 7,8,13,14 * * *` (the four UTC hours that can be
03:00 or 09:00 in Toronto, every day, no weekday field), and the handler decides what a firing is from its scheduled
time alone (`jobAt` in the new `ops/src/schedule.ts`): 03:00 in Toronto is the nightly copy, 09:00 on a Monday the
commission run (paused setting, audit, failure thrown, as before), anything else the keep-awake read. It never
branches on `controller.cron` (read once, for the environment guard's log line), so neither a string compared with
the host's nor a weekday number can stop a job again. The guard still runs first, once per firing, and a firing
sends its one statement and then exactly what its job sends; a failed copy is still never thrown, a failed run
still is. "Make a copy now" and "Run engine" are untouched. `isBackupCron`, `BACKUP_SCHEDULES` and `CRON_SCHEDULES`
are gone. The production step "make room for four more schedules" is no longer needed: this app holds 2 of the
account's 5 (1 with staging removed). Recorded in ADR-0028 ("Changed"); docs: `hosted-deploy.md`, `backups.md`,
`commissions.md`. New `ops/test/schedule.test.ts` walks every firing of every day of 2026 and 2027 through the one
decision (365 copies and 52 runs a year, never two jobs in one firing, never a job at a wrong local hour), pins what
each firing sends, and runs one invented week (28 firings) through the real handler.

Changed tests: `cron` (the two schedule tests now pin one expression per section, field by field; the Monday walk
covers the four hours), `backup-run` (the two-year walk covers the four hours and agrees with `jobAt`; the handler
fired with the one expression), `keep-awake` (the per-cron loop dropped), `staging-config` (one expression, not
four), `environment-marker` (fired with the one expression), `production-config` (pins the production Worker's one
expression). New tests written first and seen failing against the code at 71c9492.

**The owner's tools reach a hosted database only over checked TLS, and say which database they are in (card K4).**
On the morning of the switch the owner imports the real Sheet into the hosted production database from their own
computer and runs the Sheet-against-database check against it; until now those tools had only been run against a
database on the same computer and opened a plain connection with no TLS rule at all. Now the Sheet import, the check,
`pin:set` and the old purchase list's import connect through the migrations' own TLS helper (`ops/src/db/tls.ts`,
new `toolClientConfig`): a database on this computer exactly as before; any other only over TLS with the server's
certificate checked against the CA the owner gives, refused in one sentence (before a byte is sent) when no CA is
given, when the address asks for unchecked or no TLS, or when it is Supabase's Transaction pooler (port 6543); a
failed check is explained in words, and nothing printed holds the address, a password or a host. The CA can now be a
file, `OPS_DB_CA_CERT_FILE` (Windows Command Prompt cannot hold a certificate in `set`), beside `OPS_DB_CA_CERT`, for
these tools, `db:migrate` and `environment:set` alike; both set and different is refused. The import and `pin:set`
print `this database says it is: <production|staging|local|not marked>` before writing, and write to a database that
says staging or production only with `--environment` naming it (a dry run too); an unmarked database on another
computer is refused (the production workflow marks it first). The check prints the same line and needs no flag. The
restore of a nightly copy refuses any database not on this computer (its old flag for one is refused in words) and
any that says staging or production; and a database marked `local` (which `db:migrate` makes) is no longer refused
as "not empty". New section in `docs/guides/hosted-deploy.md`, "Running the import and the check against the
hosted database", with the commands for bash and Command Prompt, the statement counts and what each refusal means.
Proved by `ops/test/owner-tools-tls.test.ts` against a real database through a TLS front made in the test (and,
where a Postgres with `ssl=on` is given in `OPS_TEST_PG_TLS_CA`, by the server's own `pg_stat_ssl`). Changed tests:
`worker.test.ts` and `staff-change-log.test.ts` (`pin:set` prints the new line; a database elsewhere is now refused
for want of a CA rather than outright), `cutover-tool.test.ts` (the check's first statement is the mark's read),
`backup-restore.test.ts` (two new cases). New tests written first and seen failing against the code at 71c9492.
Nothing changes inside Apps Script.

**The runbook for the switch, and a truer line on staging (Dec 10).** `docs/guides/cutover.md` is the owner's
runbook for card P4-05, in three parts on three days: get ready (the freeze reaches the live app by a merge to
`main`, the production Worker's place in Cloudflare and GitHub, the buckets, the certificate), the rehearsal (the
whole switch once, with the real Sheet, into hosted staging: import and check over TLS, a nightly copy, a restore),
and the morning itself (freeze, download, retire hosted staging, empty the database, deploy production, import,
check, first sign-in), then the first week and the way back at each point. Indexed in `docs/README.md`; the ledger
records cards K1 to K5 and corrects four stale statuses. The line at the top of a staging page now reads "Staging:
nothing here is kept": it said "invented data", which is false once the rehearsal has imported the real Sheet.
`ops/test/environment-marker.test.ts` gains an assertion that neither line calls the data invented, seen failing
on the old words. Nothing changes inside Apps Script or on production.

**A nightly copy can be restored into a new hosted database: a real recovery (card K5).** The hosted database's
plan has no backups of its own, so the app's nightly copy is the backup; but since card K4 the restore tool could
only load a copy on the owner's computer, so the store had a backup it could verify and not use. Now
`restore:nightly` loads a copy into a database elsewhere under exactly the Sheet import's rules, through the same
helpers: TLS with the certificate checked against `OPS_DB_CA_CERT_FILE` (or `OPS_DB_CA_CERT`; none given: refused
before anything is sent), the line `this database says it is: …` before anything is written, `--environment
production` (or `staging`) required and equal to the mark, and an unmarked database elsewhere refused. Everything
the restore already insisted on holds there too (empty tables, migrations at least the copy's, every file checked
before the first row, one transaction, every table compared and kept only if all match). It signs in as
`ops_owner`, which the owner already has (no grant widened); another login is refused in words. The restore adds
no row to the staff change log, so the "changed outside the app" count is the copy's. Its last lines say it cannot
check `PIN_PEPPER`. On the owner's computer the rehearsal's commands and output are unchanged; the old flag stays
refused and now says what to give instead. `import:purchases` gets the same "which database" rule; its old flag is
still accepted, says it is no longer needed, and changes nothing. The recovery is written down, in order, with the
commands for bash and Command Prompt, in `docs/guides/restore-a-nightly-copy.md`, "If the hosted database is lost:
a real recovery" (a row for a replacement Supabase project added to the cost table). Proved by the new
`ops/test/hosted-restore.test.ts` against a real database behind a TLS front (each rule with nothing written, the
role, the grants unchanged, and a round trip through the real router: restore, sign in, close a till, pay a shift,
copy, restore into a third database, equal). Changed tests: `backup-restore.test.ts` (the refusal words for a marked
database and one elsewhere; `--environment` in the arguments; the old flag's new sentence) and
`legacy-purchases.test.ts` (a database elsewhere is refused for want of a CA, with or without the old flag). New
tests written first and seen failing against the code at 2ddff63. Nothing changes inside Apps Script.

**A lock on the backup bucket, and a timing test that no longer trips on a busy machine (Dec 10).** The owner
asked for a no-cost backup that can be restored, like the other project's: the nightly copy is that already; what
was missing is a 30-day bucket lock on `storeops-backups`, now in the setup checklist, the runbook (1.3) and the
cost table (Cloudflare's bucket-locks page, read Dec 10: a lock outranks the 90-day rule, which removes a copy once
its lock ends). `ops/test/signin-limits.test.ts`: the band of sign-in times is taken from the lower quartile of
twelve rounds (it was the median of eight, which a shared CI runner pushed to 1.52 against the limit of 1.5 once);
the limit and the exact count of PIN checks are unchanged. The ledger records the owner's answers of Dec 10.

**The production database link has its id (Dec 10).** The owner made the production Hyperdrive config,
`operations-production`; its id replaces the placeholder at the top level of `ops/wrangler.toml` (runbook step 1.2).
Read back from Cloudflare: the same database as staging's link, user `ops_app`, caching off. Nothing deploys it
until the switch: the production workflow is paused by `OPS_PROD_DEPLOY`. `ops/test/production-config.test.ts` and
`staging-config.test.ts` now pin both ids, that they differ and that each is written once; the preflight still
refuses the placeholder and staging's id. The changed tests were seen failing against the placeholder first.

**The production workflow's reminder says one schedule, not four (Dec 10).** Its "not checked by this run" notice
and the setup checklist still spoke of room for four more schedules; since card K3 each Worker has one. Seen in
the owner's first production run, made on purpose to try the settings: it stopped, as it should, at the
environment check (the database says staging), with nothing migrated or deployed. The ledger records the run.

**Two libraries updated after `npm audit` reported four findings (Dec 10).** `ws` 8.21.0 to 8.23.1 (a
memory-exhaustion denial of service; reached only through wrangler's local dev server) and `cross-spawn` 7.0.6 to
7.1.2 (command injection when starting batch files on Windows; pulled in by the MCP SDK for a transport the app
never uses, and a Worker cannot start a process). With them wrangler moves from 4.168.0 to 4.172.1. Only
`ops/package-lock.json` changes. Neither finding was in code the deployed app runs; `npm audit` now reports none.

**The Schedule works on a phone (Dec 11, card K6).** The owner, the day after the Operations app went live: the
schedule screen was difficult to operate. At 390 px a flag ran past its day into the next, a time was cut by the
screen's edge, today was off to the right, three days and a sliver of a fourth showed, and the names took a
quarter of the width. Now the screen shows whole days only (3 at 390, 2 at 320; all 7 on a wide screen), scrolling
snaps to a day, the name column is 64 px, every label stays inside its cell (the flag reads "hours differ"), a cell
is 44 px or more high, the week opens at today, and a line says the days scroll. Operations app only; Apps Script is
unchanged. New suite `ui-schedule-phone`, seen failing first; `ui-phone` and `ui-schedule-corrections` changed where
they pinned the old grid.

**Saving a shift on the Schedule never lies and never loses a shift (Dec 11, card K7).** A design review of the live
Operations app found that Save on a Schedule cell said "Saved" when both time boxes were blank and nothing was saved;
cleared both boxes on an existing shift and it cancelled the shift (and still said "Saved"); cancelled the old shift
before asking for the new times, so a refusal left the shift gone; and took free text ("9", "9am", "25:00") as times,
which feed the "hours differ" flag and what a day is paid at. Now, in the Operations app: both times are required and
must be real 24-hour times (the phone's time picker; "9" becomes 09:00), the end must be after the start, a refusal is
one plain sentence under the boxes and nothing is sent, a blank Save is refused and never cancels, changing a shift is
one call that updates it in place, and the message says what happened ("Scheduled 09:00–17:00", "Changed to
10:00–18:00", "No change"). The Apps Script app is unchanged. New suite `ui-schedule-save`, seen failing first;
`ui-confirm`, `ui-no-rate` and `ui-schedule-corrections` changed where they compared the cell sheet with a frozen copy.

**A pop-up sheet never takes you out of the app (Dec 11, card K8).** A design reviewer found, on the live code in
Chromium, that on the Receipts screen Keep the draft and Set aside sent the browser Back, out of the app, every
time. A sheet closed and the next opened in the same tick: the step back off the first sheet's history entry landed
after the second sheet had pushed its own, so the page's count of its own steps no longer matched the history and
the next close stepped one entry too far. Now one history entry, this page load's own, sits under any open sheet,
is reused by the next sheet, and is stepped off only once no sheet has been open for a moment; nothing is pushed
while that step is on its way, and no step is counted. Back with a sheet open closes it (or asks if something was
typed); Back with none open leaves the app as it always did. Operations app only; Apps Script is unchanged. New
suite `ui-sheet-history` (a small browser history, Chromium's and WebKit's timing), seen failing first; `ui-phone`
changed where it lifted the old variables and expected the step back at once. ADR-0040 has a dated section.

**A till left open past midnight stops paying at midnight (Dec 11, card K9, ADR-0046).** A day's paid hours were
counted from its first till to its last till close, so a till forgotten open overnight and closed at 08:10 the next
morning paid its cashier about 23 hours for a 09:00 start. The owner's decision: "Stop the hours: a shift still open
at midnight has its paid hours end at 12:00. The till stays marked 'not closed' until a manager closes it with the
real cash count, and it shows as needing attention." Now, in the Operations app, hours counted from tills stop at the
end of the day's own Toronto date (right on both clock-change days): each till is counted up to that midnight before
the 30-minute gap rule, and the day's recorded end is that midnight; the day's notes say so in one sentence ("Till
closed at 08:10 on Fri Dec 11; paid hours stop at midnight: 15.00h.") and the audit row records the cap. The till's
own close time, cash, sales and reconcile are untouched; a correction typed by a person is not capped; a day that
closed by its midnight is computed exactly as before; nothing already stored is rewritten. On My Shift a till still
open from an earlier day says "Open since Thu Dec 10. Paid hours stopped at midnight. Count the cash and close it.",
on the cashier's own card and on the card a manager or admin closes it from. Apps Script is unchanged. New tests
`ops/test/midnight-cap.test.ts` and suite `ui-overnight-till`, seen failing first; `ui-close-for` lifts the new
helper; one parity rule (`MIDNIGHT_CAP_RULE`) for the one case that closes a till the next morning.

**What each store bought in a month, in one call (Dec 11, card UI-A1; ADR-0047).** The owner asked to see purchases
separately for the two stores. A new read, `rpcGetPurchaseSummary`, answers for a month: each store's total, last
month's, the purchases counted and the suppliers ranked by amount. The old purchase list counts for days before the
switch (Dec 10, 2026) and confirmed receipts from that day, so nothing is counted twice; the receipts' part equals the
books and the bookkeeper's file to the cent. Anything either side leaves out (a receipt dated before Dec 10, an old row
dated on it or after, a statement, an old row with no store) is counted and said. Admin, manager and payroll admin; no
table changed. New suite `ops/test/purchase-summary.test.ts`, seen failing first.

**The Receipts screen opens on what each store bought (Dec 11, card UI-A2).** In the Operations app, admin, manager and
payroll admin now see Purchases at the top of the Receipts screen: Both stores, Cstore or Vape; the month with arrows;
for each store its total, last month (this month: last month to the same day) and the change, how many purchases and
whether they came with a slip or from the old list, the suppliers ranked by amount, and the bookkeeper's file for the
month. A store with nothing recorded says so instead of $0.00. Tapping a supplier opens that store's books for the
month. An employee's screen is unchanged, and nothing changes in the old app. New suite `ui-purchases`, seen failing
first; `ui-card-pad` counts the two new padded cards.

**A slip filed in one step (Dec 11, card UI-B1; ADR-0048).** A new call, `rpcQuickPurchase` (admin, manager), takes a
photo or PDF that was just added to the books in one step: the store, the supplier (matched by any known spelling, or
added), the total, the date and, if typed, the HST. It runs the same three steps as the review (a reading, a correction,
the confirm) in one go, so the books, the checks and the audit log are as before. The store is the person's choice on
this path only. A failed check, such as a possible duplicate, stops it with nothing written and says why; sent again with
a reason, it goes on. HST left blank stays blank. New suite `ops/test/quick-purchase.test.ts`, seen failing first.

**Add a purchase in five taps (Dec 11, card UI-B2).** In the Operations app, admin and manager now add a slip on the
Receipts screen in one form: the photo, the store (kept for the next slip), the supplier (typed, or tapped from the
store's suppliers this month), the total and the date, then one button that says what it will do ("Add $82.14 to
cstore"). If a check fails, such as a possible duplicate, it says why and asks for a reason, or lets the photo be set
aside as a copy. Undo takes it off the books. "Only keep the photo" still sends a slip to type later. In the browser run
a slip took 5 taps (it took a reviewer 22). A payroll admin and an employee keep today's add. New suite
`ui-quick-purchase`, seen failing first; `ui-receipts` lifts the new functions, `ui-card-pad` counts the new card.

**Receipts screen: small fixes from the design review (Dec 11, card UI-L, group L-R).** In the Operations app: the books'
totals say "not recorded" instead of $0.00 when no receipt recorded a subtotal or HST; the books' days are date pickers,
with This month and Last month in one tap; Void… is no longer the dark main button; "Emails checked (0)" and the
three-line explanation at the top are gone; the old add keeps the store chosen for the next slip; and after a photo is
kept, the screen says it does not count until its figures are in, with "Enter the figures now" for admin and manager.
New suite `ui-receipts-fixes`, seen failing first; `ui-exports` re-pins the two books functions it pinned byte for byte.

**"Show these rows" on the old purchase list takes you to the rows (Dec 11).** The owner found the button did not seem to
respond on a phone. It did filter the list, but the rows are drawn below every supplier card (64 of them on the live
app), many screens down, and the cards redrew as they were. Now the button says "Loading…" and, once the rows are
drawn, the screen scrolls to them. Tests in `ui-receipts-fixes`, seen failing first.

**The app runs where the call arrives again (Dec 11).** The owner found screens slow to load. A recording from their
browser showed calls held 12 to 81 seconds before the Worker, placed next to the database in Seattle since Dec 6 (card
R8), ran them; the Worker's own work was about 100 ms. `ops/wrangler.toml` no longer has a `[placement]` in either
environment, so the Worker runs in Toronto and each database query crosses to Oregon and back (about 60 to 70 ms).
`test/staging-config.test.ts` now pins the absence; it was seen failing against the old settings. The deploy's timings
line says "no placement" when Cloudflare sends no `cf-placement` header. ADR-0040 records the change.

**The Purchases card downloads what it shows (Dec 11).** The owner downloaded September from the card and got files
with no rows: the button made the bookkeeper's books file, which holds receipts only and never the old list, and
every September purchase is on the old list. The button now reads "Download this month (CSV)" and makes a new
`purchases` file: one row per purchase the card counts (the old list before Dec 10, receipts on the books from it),
with a column saying which, summing to the card's total to the cent. The books file is unchanged under On the books.
Tests in `ops/test/purchase-summary.test.ts` and `tests/suites/ui-purchases.js` were seen failing first.

**The app has an icon (Dec 11).** The owner's icon shows in the browser tab and when the Operations app is added to an
iPhone or Android home screen. The seven files are in `ops/public`; `ops/tools/build-ui.mjs` links them in the head of
the Worker's copy of the page, so the old Apps Script page is unchanged. The new checks in `tests/suites/ops-ui-build.js`
were seen failing before the change.

**An assistant can see which receipts are already on file (Dec 11).** A mailbox scan could only tell which emails an
assistant had handed over, not which invoices a person had typed in or photographed. A new read tool,
`receipts_on_file`, takes a range of receipt dates (at most 92 days) and optionally one store, and lists the receipts on
the books and those read and waiting for a person, with supplier, invoice number, date and total, so the assistant hands
over only what is missing. Same roles as the books screen (admin, manager, payroll admin). The scan guide tells the
assistant to use it. Tests in `ops/test/mcp-on-file.test.ts`, and the pinned tool lists, were seen failing without it.

**Placement switched off by name (Dec 11).** The deploy after the lines were removed still ran the Worker in Seattle
(`remote-SEA` in its timings line): a setting left out of `ops/wrangler.toml` keeps what the Worker already had. Both
environments now say `[placement] mode = "off"`; `test/staging-config.test.ts` pins it and was seen failing against the
previous file.

**A reading goes on the books in one step (Dec 11).** The owner found confirming an assistant's reading too many
steps. Opening a row under *Read, waiting for review* now shows what was read, the store as two buttons, and one button,
"Add to <store>'s books"; the next reading opens straight after. A new call, `rpcConfirmReading` (admin, manager), takes
the reading as read, makes the supplier when it is not on the list yet, and runs the review's own checks; anything that
stops it is said in words and nothing is written. "Check every field" is the full review as before. An assistant's
upload still listed as waiting after it was read opens the same sheet. Tests in `ops/test/confirm-reading.test.ts` and
`tests/suites/ui-confirm-reading.js` were seen failing first.

**An assistant can match the supplier for you (Dec 11).** A new read tool for assistants, `suppliers`, lists the app's
suppliers with their ids, HST numbers and known spellings, and `receipt_propose` takes an optional `supplier.id`: the
supplier on the list an invoice is from, even when it prints another name. The one-step sheet then shows the listed name
with a "Printed as" line, and adding it remembers the printed name as that supplier's spelling, so the next invoice
printed that way is matched without anyone choosing. Adding or changing a supplier stays a person's step. Tests in
`ops/test/mcp-suppliers.test.ts` failed with the tool and the id taken out, and in `tests/suites/ui-confirm-reading.js`.

**PDF receipts are shown in the page (Dec 11).** The owner asked for a preview instead of only an "Open the PDF"
button. Where an original opens (its large view, the review, the one-step sheet and a receipt on the books) a PDF now
shows in a frame, from the copy the page had already downloaded, with "Open the PDF" below it. No extra download or
request, so nothing changes on the Cloudflare bill. An iPhone may show only the first page in the frame. Checks in
`tests/suites/ui-receipts.js` and `tests/suites/ui-confirm-reading.js`.

**The Shopping Helper, step 1: an assistant reads every line (Dec 11).** The owner's Shopping Helper idea (is a shelf
price a good buy against the last price paid?) rests on a price history built from receipt lines, and the first
readings on the live app carried none. `receipt_propose` now asks for every product line and answers how many it read
and how many give a cost; the one-step sheet shows the count; the mailbox-scan guide asks for lines. The rest is
planned in `docs/plans/2026-12-shopping-helper.md`. Tests in `ops/test/mcp-lines.test.ts` failed against the previous
code.

**Check a price: the Shopping Helper (Dec 11, cards SH-2 to SH-6).** More → Check a price (admin, manager, Operations app
only): find a product, see what the store paid per unit (the last price, the median of the last three, the best of six
months, how old), type the shelf price and the units in the pack, and get GOOD BUY, NEUTRAL or SKIP (5%, a setting) with
the working; Bought or Skipped is recorded. Link items lists the supplier lines with no product yet, an assistant's
suggestion first (Approve or Reject), or Link… with the units per pack. Six assistant tools answer the same from a
conversation: search_products, get_benchmark, get_price_history, check_price, unlinked_items and product_link_propose.
Migration 0027 adds products, their other names, item links, link proposals and price checks; nothing is changed in
place or deleted. ADR-0049. Not built yet: camera barcode scanning, working offline, the savings report.

**A PDF opened by "Review the next one" shows as a PDF (Dec 11).** The next receipt's review was opened with only
its id, so a PDF was drawn as a broken photo under the title "Receipt original". The review now reads the
original's name and kind from the server, and the fetched file's own kind decides frame or photo. "Open the PDF"
sits under the frame instead of beside it.

**An iPhone shows a PDF receipt's pages, and the original no longer covers the fields (Dec 12).** The PDF frame was
blank on an iPhone. The Operations app now draws each page (up to ten) with pdf.js, served from the app's own files
and loaded the first time a PDF is shown; if that fails the browser's frame comes back. In the review on a phone,
the original scrolls away with the page instead of staying pinned over the fields. ADR-0050.

**Downloads stay inside the app (Dec 12).** On an iPhone home-screen app a download replaced the app with the CSV
and no way back. The page now fetches the file itself: on a phone a sheet says it is ready and **Save or share the
file** opens the phone's share sheet (Save to Files, Numbers, Excel); on a computer it is saved as before. A refusal
(an expired ticket, an ended session) is shown in the sheet. Same single-use tickets, limits and audit. ADR-0043.

**The Purchases card says what it compares with (Dec 12).** Under December's total the line "Nov 1–11: $… −3% · all
of Nov: $…" read as if it were about November. It now says "3% less than the same days last month (Nov 1–11: $…)"
and, on its own line, "All of November 2026: $…"; a past month reads "12% more than October 2026 ($…)".

**The vape close reads the till's own close (Dec 12; card P5-03, not yet live).** The vape cashier counted the
drawer on the till and then typed the till's figures again, rounded to the dollar. Now the close sheet asks the
till: when the shift is closed and counted there, it shows the till's figures to the cent (cash, credit, debit,
delivery cash at the door, float, expected, counted, variance) and **Close with the till's figures** records them
in one tap. The day's hours end at the till's close. What the till said is kept, never changed. A shift the app
can't record exactly (still open on the till, no count, an e-transfer, cash paid in or out, a different float) is
refused in words and typed as before. Migration 0028; ADR-0051.

**Deliveries and the driver's run (Dec 12; card P5-07, not yet live).** The website's delivery orders are read in
with the items and the customer's details; an AI assistant reads them through its key (`deliveries_to_plan`) and
proposes the run (`delivery_plan_propose`); the driver, a manager or an admin approves it. The driver's screen, My
deliveries, has Open the route, each stop's items, address, Call, what to collect, Set ETA (the customer is told on
WhatsApp when the template is set), ID checked, then Delivered or Could not deliver. Customer details are wiped 7
days after a delivery is done. Built against a fake website: it goes live when the website offers the draft
`GET /deliveries`. Migration 0029; ADR-0052.

**E-transfer on the vape close (Dec 12, not yet live).** A till shift that took an e-transfer is now closed in one tap
like any other: the e-transfer goes in its own column, counts in the day's total (Sales screen, commissions, the sales
file's new E-transfer column) and never in the cash expected in the drawer. A typed close leaves it blank. Migration 0030.

**Review fixes before these go live (Dec 12).** A code review of everything since the last production deploy found ten
faults, nine now fixed: the Sales screen's daily bars and range total now count e-transfer, and an E-transfer tile shows
it; the one-tap close no longer takes an earlier shift of the day, refuses a shift with no register or impossible
times, and checks its figures before the close is written; the vape close sheet only says "close on the till first"
when the till link is on; deliveries leave out a website row they can't read (and say how many), never show a missing
quantity as 0, wipe an order nobody closed once its day is 7 days past, refuse ETA, ID check and Delivered on a
cancelled order, lock the orders while a plan is approved, and save the ETA before messaging the customer. Left as it
is: the reconcile revenue line, which is the cstore's ePOS only.

**Found by running it (Dec 12, not yet live).** On the driver's screen, a stop the website cancelled now offers only
*Could not deliver* (and says to check with the shop) and is left out of the route; the assistant's planned time stays
on each stop until an ETA is set; a typed ETA is taken as Toronto time whatever the phone's clock says; "Open the route
(1 stop)"; a driver approving their own run is told it is theirs. The website refresh now counts every order the
website gave, read or not. On the vape close, the subtitle only says "close and count on the till first" when the till
can close that shift.

**Two role gaps closed; times in Toronto time (Dec 12, not yet live).** Closing someone else's till always goes through
*Close for <name>*, with a reason: the older close call no longer lets a manager or admin do it without one. A manager
is no longer offered *Correct this till* on an admin's till (it was refused when opened). Times of day on Recent
shifts and the till cards are shown in Toronto time whatever zone the phone is in.

**Per-person access, first card (Dec 12, nothing changes yet).** The list of 20 abilities an admin will tick per person
(sales, reconcile, tills, schedule, pay, commissions, purchases, prices, deliveries, staff, settings, assistant keys,
audit log, access) and which one each of the app's 130 live calls needs. A test proves that on day one the ticks give
exactly what each role allows today. Nothing reads it yet: the router switches over in a later card.

**Per-person access, second card (Dec 12, nothing changes yet).** Migration 0031 adds the labels (the four of today,
each with its role's ticks), each person's ticks (who gave each, when and why; taken away by marking, never deleted)
and each person's label, all filled from today's role. The app may add a tick or a label but not change or delete one
yet. Nothing reads them until the router switches over.

**Per-person access: reading and changing ticks (Dec 12, not yet on screen).** Four calls of the Operations app read
everyone's label and ticks, set a person's ticks, give a person a label (with its ticks only when asked), and add or
change a label. The rails: you give or take away only what you hold; you change a person only if they hold nothing you
lack; you never take away your own Access; somebody active always holds Access, Settings and Staff; a reason every
time; one audit row per change; a tick taken away is marked, never deleted. A person added on the Staff screen gets
their role's label and ticks; a role change moves the label and leaves the ticks. Migration 0032.

**Per-person access: ticks decide (Dec 12, not yet on screen).** The router, every check inside the code and assistant
keys now decide by a person's ticks instead of their role. Nobody's access changes: on day one everyone holds their
role's ticks, the refusals keep today's words, and the comparison with the old app is unchanged. A tick given or taken
away applies on the person's (and their assistant keys') next call; a refusal for a tick taken away names it. "Whom you
act on" (fixing someone's day or till, letting someone sign in) follows the owner's rule: they hold nothing you lack.
A test fails on any role check left in the code outside the few listed with their reason.

**The Access screen (Dec 12, not yet live).** More → Access (whoever holds the Access tick; an admin on day one): each
person with a label drop-down (the four of today and any you add, such as Shift lead or Driver) and their ticks by group.
Save asks why; a label change offers its ticks without applying them silently; labels are added and changed there. A tick
you do not hold, or a person who holds what you lack, cannot be changed. In the Operations app the More menu now follows
each person's own ticks: a manager given Pay sees Payroll.

**Change an order at the door, contract 1.4.0 (Jan 1, not yet live).** When a customer does not want part of an order
to be paid at the door, the driver taps Change the order while it is out, lowers a quantity or sets it to 0, and sees
the till's new bill before anything changes. Make the change then sends it, and Delivered records the new total.
Nothing can be added or swapped, the delivery fee stays, and an order paid by e-Transfer cannot be changed. Delivered
also records the total the till has at that moment, so an order changed in the Office since the last read is right.

**Deliveries worked in Operations, contract 1.3.0 (Dec 30).** The driver's marks now go to the till as
the person who pressed them, and the till emails the customer: Out for delivery, Delivered (cash or card at the door,
and it records the photo-ID check) and Could not deliver. Setting an arrival time sends it to the till, which emails the
customer the new time. Each delivery shows what is in the bag with the till's prices and the bill. AI route planning: an
admin can make an assistant key for delivery planning only; the assistant proposes the run (it never sees names,
phones or prices), and the plan waits above the run until the driver taps Use this plan or Dismiss. It all waits for the
till to release 1.3.0; until then a mark says to use the Office.

**Deliveries: the customer's name and phone for the driver (Dec 15, not yet live).** The till side froze its
deliveries call (1.2.0) with the customer's name and phone, as the owner asked. Each delivery now shows whom to hand it
to, the phone with a **Call** button, the address and what to collect. The marks follow the till's rules: only for an
order the shop accepted or that is out; Delivered asks only cash or card (the amount is the order's total), and nothing
for one already paid, and Delivered records that the driver checked the customer's photo ID (as Delivered means in
the till); Could not deliver takes one of four reasons. An order the shop changed to a pickup shows as no
longer a delivery. The name and phone are never sent anywhere or written to the audit log, and are wiped with the
address 7 days after the delivery ended.

**Deliveries: read and mark (Dec 15, not yet live).** After the till side's answer, Operations reads the day's
deliveries from the till (address, note, what to collect, how many items, the expected time) and marks them: arrival
time, out for delivery, delivered with what was collected, could not deliver. No assistant planning, no customer name or
phone, no ETA message, no ID tick; My deliveries is gone. The marks stay in Operations until the till offers them.

**Did the WhatsApp message arrive? (Dec 14, not yet live).** Meta's "accepted" is not "delivered". The Operations
app now keeps each message Meta accepts and Meta's later delivery report: delivered, read, or failed with Meta's reason.
*Check WhatsApp setup* lists the week's messages; the Reconcile screen warns when one failed. It needs a webhook set up
once in the Meta app (free; steps on the notifications page). And a day's close message can now be sent again, with a
reason: Reconcile → *Send a day's message again*.

**One WhatsApp message when the tills open (Dec 13, not yet live).** Instead of a message per till, the Operations app
sends one once both tills are open: "Cleo Marsh and Dara Vance opened the Cstore and Vape tills", with the time. Nothing
more is sent that day. A day when only one till opens sends no open message.

**The vape open is one tap too (Dec 13, not yet live).** The float is entered on the till, so in the Operations app the
vape open sheet reads it from there: "Opened on the till at 9:05 a.m. with a float of $60.00", and one button. The till
and the day start at the till's open time. A float that is not the expected one still needs a note; anything the till
can't give is typed as before.

**The admin hears about corrections (Dec 12, not yet live).** In the Operations app, whoever holds the Audit log tick sees
a strip under the header when someone else corrected a till or a day since they last looked: who, whose till or day,
the sales or hours before and after (a blank reads "not recorded") and the reason. Seen clears it.

**Setup: fewer rows in More (Dec 12, live Dec 12).** In the Operations app More keeps the everyday screens; Settings,
Staff, Access, Assistants, Businesses, Commission Rules and the Audit log are one Setup row away. Report link is its own
row (it opens Settings at the report link), the payment records open from the foot of My Pay, Commissions links to its
rules, and Businesses shows only to whoever may edit them. An admin's More goes from 18 rows to 12. Back from a Setup
screen returns to Setup. Inside the old app nothing changes.
