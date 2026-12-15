# Test suites

Node suites that load the **real** module source — `src/*.gs` through
`new Function`, `src/*.html` by lifting the inline script — and run it over
stubbed Apps Script globals. No production test hooks, no copied logic: a suite
that passes is exercising the code that ships.

Run everything (CI runs this on every push and pull request):

```
npm test
```

Or one suite, by substring:

```
node tests/suites/run.js lotto
node tests/suites/lotto-payout.js
```

Each suite runs in its own process, so a crash in one cannot take the rest with
it and global stubs never leak between suites — the old scratchpad harnesses
shared globals, which hid at least one ordering-dependent pass.

## What is covered

| suite | what it holds down |
| --- | --- |
| `cash-handling` | oldest-first allocation across companies, overpayment and partial guards |
| `commission-fixed` | fixed weekly amounts beside sales commissions: once a week, no mutual blocking, `source_rule_id` |
| `docs-guard` | docs stay in step with the code: schema, indexes, links, images, this table |
| `import-perf` | a bulk paste costing a fixed number of master reads, and the dedup keys |
| `link` | the dashboard link on the close message — appended view, or no link at all |
| `lotto-payout` | netting, reserve-fed-to-till derived from two counts, no double-counted top-up |
| `no-archive-class` | card R11: no file under `docs/` or `ops/` tells a reader to add the paid Infrequent Access storage class or a rule moving files into it (a "do not" sentence is allowed only in four listed files); `ops/wrangler.toml`, `ops/tools`, the workflows, `ops/package.json` and `ops/src` set no storage class and no lifecycle transition; the rules are shown failing on the old checklist sentence |
| `notifier` | the wire payload, flattening, and what a Meta rejection reports back |
| `ops-schema-contract` | the Postgres contract covers every migrated tab and column, leaves out the deprecated ones by name, no money default, append-only audit grants |
| `ops-ui-build` | the Worker's copy of the page: no template tags, transport loaded first, the three unmoved screens out of the More drawer and nothing else changed, build fails loudly on altered input; the Settings screen (opsOnly, admin only, its two calls named only by its own functions, escaped) |
| `parity` | the app and the public page rendering one payload the same way |
| `perf` | the dashboard read path, counted |
| `public-chart` | bar labels, proportional heights, and opening on the newest day |
| `public-inline` | a cashier's note can't close the public page's inline script |
| `public-render` | the whole PublicSales page rendering rather than going blank |
| `public-report` | what a no-login payload may carry, and sections that fail politely |
| `read-only` | card K1 (ADR-0044): the old app frozen by `app_read_only`: every `rpc*` in exactly one list (read or write) in `WebApp.gs`; each write's first statement is the guard, and frozen it throws the one sentence without touching any module or the session; only a true value freezes; no answer gains a field while not frozen; no WhatsApp send and the check names the freeze without asking Meta; the Monday trigger does nothing; the public pages' stopped line (escaped, one scriptlet, no new address); the page's line in Apps Script only, never in the Operations app |
| `reconcile` | not-configured vs outage, no fictional variance, shape follows the template |
| `routing` | what each `?v=` serves, the clamped window, and a degraded report |
| `rpc-guards` | privilege read from the session, never from the payload |
| `sales-cards` | two card shapes, mutually exclusive per row, blank never zero |
| `sales-insights` | per-trading-day averaging over a 61-day fixture |
| `shopping-gate` | a needs-detail product can't be ordered until completed |
| `syntax` | every `.gs` file and inline page script compiles |
| `template-guard` | the Apps Script scriptlet contract, read as the preprocessor reads it |
| `ui-assistants` | the Assistants screen: opsOnly and admin only; a new key shown once, in the sheet only (not the read cache, a toast, storage or the address bar) and wiped when the sheet closes; the built page carries it |
| `ui-audit-log` | the Audit log screen: `opsOnly` and admin only, never inside Apps Script; hostile text (`<script>`, quotes) is escaped in the list, the before/after sheet and the filters; changed keys are marked, a missing key is a dash and a blank is the word blank (never 0); Older asks for the page after `nextBefore`; the Commissions screen shows "The Monday run is paused (Settings)." only in the Operations app and only when paused, and Apps Script makes no call; the built page carries the screen |
| `ui-staff-change-log` | card R9: in the Operations app the Audit log screen asks for the database's record of changes to people beside the log; the warning line ("1 change to people's role, pay, PIN or on/off switch was made outside the app in the last 90 days.") only when the server counts some, with "See them" asking for those only; each row in words (role, switched on/off, pay rate, tills, PIN; "by the app as", "by the tool", "outside the app (database login …)"); a hidden rate reads "pay rate changed"; everything escaped; a failed record does not take the log with it; inside Apps Script the screen byte-identical to a frozen copy (`_lib/audit-screen-before-r9.txt`, commit c67cbcd), with the same one call, even with a record planted in its state |
| `ui-close-sheet` | card shape, the lotto pot, the sign button, and the running sums |
| `ui-dashboard` | tender tiles that never lose a tender, and where the chart sits |
| `ui-picker` | chips show a whole category, needs-detail rows listed but not addable |
| `ui-products` | no cost is "no cost recorded", not a 100% margin; margin sort |
| `ui-exports` | card S2: the three download buttons (the books, pay, sales by day): who is offered which (pay to admin and payroll admin only; none inside Apps Script), where each is, what a sheet pre-fills and sends, the ticket and token in a hidden form's body and never a URL; the touched functions byte for byte as before with the Operations-only lines taken out |
| `ui-receipts` | the Receipts and Businesses screens: both `opsOnly` (Receipts for every role, Businesses for admin, manager and payroll admin); an employee is shown only their own additions and no set-aside or business control; a photo over the limit refused before any request; the token only ever in an Authorization header, never in a URL, a toast or storage; blob URLs revoked when a view closes; the built page carries both; receipt drafts (card P5-05a): the *Read, waiting for review* group, the read-only draft per role with blanks as words and failed checks as sentences, hostile text escaped, and the by-hand sheet sending exactly the fields typed; the old purchase list (card P5-16): its group and one sentence offered to admin, manager and payroll admin and not to an employee, *supplier not written*, hostile and formula-looking text shown as text, the sort and link controls for admin and manager only, the empty state; archived files (card P5-12c): a screen of only recent files makes the same requests as before, an archived original is never fetched unasked (the row, the large view, the review, a confirmed receipt), its tile and words, the review notice, one press fetching once, hostile text escaped, the page doing no date arithmetic |
| `ui-purchases` | cards UI-A1, UI-A2: the Purchases summary on the Operations app's Receipts screen. A past month and this month (against last month to the same day); a store with nothing recorded says so, never $0.00; every name and note escaped; the store switch without a call; the arrows and no month after this one; a supplier with receipts opens that store's books for the month's days from the cut-over; the bookkeeper's file for the same days; a refusal is one line; an employee is never asked; inside Apps Script the screen is byte for byte the frozen copy (`_lib/receipts-tab-before-ua2.txt`) and the read is never asked for |
| `ui-buy` | the Shopping Helper's Check a price screen: admin and manager in the Operations app only; Find, the product's per-unit figures, the check and its working (escaped), the packs helper in cents, Bought, Link items with an assistant's suggestion and Approve. |
| `ui-confirm-reading` | Dec 11: a reading to the books in one step: the sheet's contents (escaped), the store buttons, one `rpcConfirmReading` call, a failed check with a reason box and nothing sent without a reason, the next reading opened, "Check every field" the full review, routing in the Operations app only. |
| `ui-quick-purchase` | card UI-B2: the quick add on the Receipts screen. Offered to admin and manager in the Operations app only; nothing sent before a photo, a store, a supplier and a total; the button says what it will do; the photo sent once, then `rpcQuickPurchase` with a chip's supplier id or the typed name and HST only when typed; a failed check in words with a reason box, "Add it anyway" resending the same original, "It is a copy" setting it aside; Undo a void with its reason; the store kept; an upload that fails, the same file again and a refused call each said in the page's words; the two style rules under `html.ops-app` |
| `ui-receipts-fixes` | card UI-L (group L-R): the Receipts screen's small fixes in the Operations app. The books' totals say "not recorded" (or on how many) instead of $0.00, and show no sums for no receipts; date pickers and This month / Last month (Toronto's month, across a new year); Void… a red secondary button; no "Emails checked (0)"; no three-line explanation; today's add keeps the store; after a photo is kept, it does not count until its figures are in, with "Enter the figures now" for admin and manager only |
| `ui-card-pad` | a card whose content is placed directly inside `.payroll-card` carries `card-pad` (card P5-17): every use in the page is classified, the next screen that forgets fails; the Payroll rules pinned byte for byte; hostile text still escaped in the cards touched |
| `ui-signin-devices` | card R1: in the Operations app the sign-in page sends the phone's device token for the chosen name and keeps the one handed back, one per name, never in `state.me` or `storeops_me`, kept on sign-out; inside Apps Script the handler is the old one byte for byte but for the Operations-only lines (two arguments, the same three writes); every refusal shows the server's words; the Staff screen's "Let them sign in" is offered to an admin for anyone switched on and to a manager for an employee, and goes through `call` |
| `ui-login-pin` | the sign-in page takes the PINs the server takes: in the Operations app 4 to 8 digits are sent and anything else is refused in words; inside Apps Script the four-digit check and its words are exactly as before; the box lets eight digits be typed |
| `ui-costs` | the Costs screen (card P5-15): the drawer entry `opsOnly` for admin, manager and payroll admin and hidden inside Apps Script; a flag as one sentence a manager can act on; a worked-out cost says so; a cost that is not there is never `$0.00`; a unit cost keeps its decimals; the screen cannot be asked for without a business (no call is made); admin and manager act, payroll admin only reads, only an admin sees the catch-up; hostile text escaped; the confirm and void sheets repeat the server's cost summary; the built page carries the screen |
| `ui-pay-sheet` | card S1: on the old code a day scheduled 8h and worked 6.5h is no mismatch and pays (the guard never fires); no mismatch panel on the pay sheet; the pay toast counts the days ("2 shifts (1 in part)"); a one-person rule names the person; inside Apps Script the pay sheet, its toast and the Rules screen byte-identical to a frozen copy |
| `ui-no-rate` | a day worked with no pay rate (card P4-11b): My Pay, Payroll, the pay form and the Schedule cell sheet inside Apps Script byte-identical to a frozen copy for every role and every answer (even null and the added fields); in the Operations app null reads "no rate set" and 0 reads $0.00; the no-rate days listed with dates and hours, the fix sentence, "not counted" on the totals, no Pay Shifts for no-rate-only; hostile text escaped |
| `ui-recon` | reconcile history shows "not verified", never a $0 measurement |
| `ui-recon-unverified` | today's Reconcile panel: a till whose cards were not measured reads "not verified" with no difference and no red, whatever the reason; measured tills unchanged |
| `ui-reconcile-cashiers` | card S1: the Reconcile screen lists each cashier under a till's net (today, the history, a past day's sheet), minor as an amber badge, cards nothing measured as entered (credit and debit, or one total); the no-login page's net-of-N note and "run again at"; inside Apps Script the screen and the public page's reconcile section byte-identical to frozen copies; hostile text escaped |
| `ui-reconcile-past` | "Run again for a past day" only in the Operations app and only for the roles that open the Reconcile screen; the Apps Script screen renders the same HTML as before; a day with several sets of results shows the newest and says how many it replaced; the form says no message is sent and earlier results are kept; the built page carries the control |
| `ui-schedule-corrections` | "Correct this day" only for an admin in the Operations app, today or earlier; Toronto instants across both clock changes; the Apps Script cell sheet unchanged |
| `ui-staff-admin` | the Staff screen: `opsOnly`, offered to admin and manager only; a manager's sheet has no rate, role, email or notes; a blank rate is "no rate set", never $0.00; the PIN goes only to `call`, never to the read cache, a toast or storage; the raise preview and the after-save words |
| `ui-till-link` | "Till logins" on the Staff screen only for an admin in the Operations app (a manager's screen makes no till call and has no section; Apps Script unchanged); each state of the link shows its message and, when the till cannot be read, no matching control, with the stored matches read-only; a suggestion sends nothing until the confirm's Match button; choosing someone else, ending a match and matching the store; the key's expiry warning at the top of the section and above the Till group on Settings, only when the server says so; every server string escaped; the built page carries the section |
| `ui-backups` | the nightly copy's line and "Make a copy now" on Settings, Operations app only: the line is the server's sentence at the top, above the groups; each state of `lastBackup` (never, ok, stale, failed) renders its words; a warning is visibly one (amber, an alert, marked) and a good copy is not; the control is there for an admin and only when the server sent the line; pressing it calls rpcRunBackupNow with the token only, shows the result in words and reloads, a refusal as written, a lost session to the sign-in handling; everything escaped; the built page carries it |
| `ui-review-r2` | card R2: the handover sheet's **Handed to** list never offers the giver and names the receiver in the call; History tells a manager (Operations app) and an employee the list is their own payments; Settings' report link (the warning, set / not set, the button for an admin only, the confirm step, the two links shown once with Copy, escaped); a copy of an invoice on the books gets its own sheet with Set aside and no Confirm |
| `ui-sales-channels` | "From the till" on the Sales screen only in the Operations app and only for the All and Vape views, drawn after the screen with a placeholder and never delaying it; each state's message and no figures (off said only to an admin); "no figures" against $0.00; negatives; the "to check" and "did not all add up" notes; the side-by-side of entered and rung with no verdict; everything escaped; the Sales screen inside Apps Script byte-identical to a frozen copy for every role; the built page carries it |
| `ui-till-corrections` | "Correct this till" only for an admin in the Operations app, on a closed till; the Apps Script Sales screen unchanged; the close's inputs in the row's card shape; a blank shown in words and sent as null |
| `ui-missed-shifts` | "Enter a shift that was not put in" only for an admin in the Operations app, on a day before today; the Sales day byte-identical for every other role and in Apps Script; the close's inputs for each till and card shape (redrawn in the shape the server names); the server's preview, debounced, and its refusals as worded; a blank in words; what was created and what went stale |
| `ui-dates` | a day shown on the right day (card R3, review A5): in the Operations app `fmtDate` reads a day's three numbers and never a time zone (a table: every month end, Dec 31/Jan 1, both Feb 29s, both clock-change days), and "today" is Toronto's day, not the device's; the suite runs itself under Toronto, UTC, Kiritimati and Pago Pago and asserts the result is the same in each; Recent shifts, the lotto log and the close sheet's hint render inside Apps Script byte-identically to a frozen copy (`_lib/screens-before-r3.txt`, commit 574e51a) |
| `ui-money-format` | money that can be read (card R3, review A10): `money`, `compactMoney` and `signedMoney_` print thousands separators in the Operations app (`$238,076.51`, `-$1,234.50`, never `-$0.00`) and exactly what the frozen copy prints inside Apps Script; a blank is still 0 for sums; the Sales day row says "cash not entered" for a blank cash figure in the Operations app only; nothing in the page reads displayed money back as a number |
| `ui-errors` | a failed call is never a code on the screen (card R3, review A9): in the Operations app an ended session during a write from an open sheet opens the sign-in form over the sheet, the same person signing in has the same call sent again with every figure intact, a different person is signed in and told the figures were discarded, "Not now" keeps the sheet; NETWORK_ERROR, SERVER_ERROR, FORBIDDEN and other codes become plain words with the sheet and the button kept; inside Apps Script `call()` is as it was |
| `ui-phone` | card S3: the Operations app on a phone. The card's CSS is all under `html.ops-app` and says what it should (the sticky name column's cause fixed: the grid as wide as its columns; the PIN masked; the sheet a column whose body scrolls and whose action row stays above the home bar on `dvh`; 44 px buttons, 16 px fields, a 12 px floor list built from the page's own CSS); the discard question as sequences on a small sheet and on the real missed-shift and till-correction sheets (typed then backdrop, ✕, Cancel, Escape or Back asks; Keep editing keeps every value; Discard closes; untouched closes at once; a save closes without asking; a body drawn again does not reset what the sheet opened with; a figure typed in the first 60 ms counts); the card R3 in-place sign-in returns to the same values; the PIN fields and the viewport are changed at run time in the Operations app only; Apps Script's `openSheet`/`closeSheet` are byte for byte the frozen `_lib/sheet-before-s3.txt` once the Operations-only lines are removed |
| `ui-sheet-history` | card K8: a pop-up sheet never takes the person out of the app. The page's real sheet code (open, close, the discard question, the history entry, Back, the confirm sheet, the in-place sign-in) over a small browser history that behaves like a real one where it matters: entries and an index, `pushState` that truncates, a `back()` that lands on a later tick with its target taken when asked (Chromium) or when it lands (WebKit), a step that never lands, a reload on a stale entry. Every flow that closes a sheet and opens another, at six landing delays and three call times, never reaches the page before the app or reloads it; once still, one Back leaves; Back with a sheet open closes it or asks; Apps Script adds no entry or listener |
| `ui-schedule-phone` | card K6: the Schedule on a phone in the Operations app. The card's CSS is all under `html.ops-app`; the number of days to the screen is worked out from the rules for every width from 320 to 1400 (whole days: at least 88 px a day, the most that fit; 2 at 320, 3 at 360 to 430, 7 wide); snapping, 44 px cells, no text under 12 px, text wrapping inside its cell; Apps Script's grid is byte for byte the frozen `_lib/schedule-grid-before-k6.txt` for every role and week and runs no extra statement; the Operations app's grid is that one but for the differ flag's words and a line saying the days scroll; the same cells are tappable, for the same roles, asking for the same sheet; this week opens at today's column, another week at its Monday, behind `isOpsApp_()` |
| `ui-schedule-save` | card K7: Save on the Schedule's cell sheet in the Operations app. A blank Save (empty day or existing shift), one box, a bad time (`25:00`, `24:00`, `9am`, `9:5`, `9:60`…) and an end equal to or before the start call nothing, leave the sheet open and say why under the boxes; `9`, `09`, `9:30` are sent as `HH:MM`; a change is ONE `rpcScheduleShift` call and never a cancel, so a refusal by the server loses nothing; the toast says *Scheduled 09:00–17:00* or *Changed to 10:00–18:00*, never a bare Saved; unchanged times call nothing; a stored free-text time opens and can be fixed; the boxes are `type=time`, 44 px high, text 12 px or more; inside Apps Script the sheet and its calls (blank, one box, both, with and without a server refusal) equal the frozen `_lib/schedule-save-before-k7.txt`; the new code sits behind `isOpsApp_()` |
| `ui-settings-s5` | card S5: Settings warnings (one amber line each, in its own group, escaped), the cash manager shown by name, and inside Apps Script the screen is the frozen `_lib/settings-before-s5.txt` for any answer; the message that was not sent in plain words for an employee, a manager and an admin (close, open, Reconcile today), the old line unchanged with no setup check inside Apps Script |
| `ui-taps` | card R8: a tap is seen at once in the Operations app (the pressed look is CSS under `html.ops-app`, opacity and brightness only, on every kind of tappable thing; one passive touch listener for iOS `:active`); a call waiting past 150 ms shows one thin line, counted, off after an answer, an error or a sign-out; the same write sent twice 50 ms apart (till open, till close, handover, payment) is one request; sign-out shows the sign-in page at once and a failure of its call is not shown; an answer sent under a person who has left is dropped, so no "Session expired" over the sign-in page (the owner's toast, reproduced first); a toast goes at the first touch; Apps Script's `call`, sign-out, `leaveApp`, `enterApp` and `toast` are byte for byte what they were. Runs the page's own functions over the real `ops/public/transport.js` and a scripted fetch |
| `ui-close-for` | a manager or admin can close a till someone left open (card R3, review A6): "Close for <name>" only for those two roles in the Operations app, an employee reads "In use by <name>" with no button, Apps Script's card is byte-identical to a frozen copy; the sheet says whose cash it is, asks for a reason of 3 to 300 characters, and sends `rpcCloseTillFor`; an ordinary close is unchanged |
| `ui-till-close` | the vape close from the till (card P5-03): in the Operations app the vape sheet asks the till, shows its figures to the cent with one button that sends the session and the till shift shown, a manager's reason first, the server's words and "Ask the till again" otherwise, nothing when the link is off; the typed form kept below; Apps Script and the cstore sheet unchanged |
| `ui-till-open` | The vape open from the till (Operations app): the till's float and open time, one tap, the note first when the float differs, the server's words otherwise, the typed float kept; Apps Script and the cstore sheet unchanged |
| `ui-resend-day` | Sending a day's close message again (Operations app): the sheet, the reason, the call, the answer in words; the week's messages and what became of each, escaped; the Reconcile warning when one failed |
| `ui-deliveries` | The Deliveries screen, read and marked (ADR-0056): one item by the Deliveries tick, no My deliveries; a card's address, note, what to collect and items, escaped, with no name, phone, ID or route; the buttons each state offers; the calls each tap sends; Delivered asks what was collected |
| `ui-access` | The Access screen (per-person access, card C1): each person's label drop-down and ticks by group; a tick the viewer does not hold, or a person holding more than the viewer, cannot be changed; Save sends the ticked list with a reason; a label change offers its ticks unticked; a refusal stays in the sheet in the server's words; names escaped; the menu entry (Operations app, the Access tick). |
| `ui-setup` | More keeps the everyday screens and one Setup row (Operations app): per person type with the day-one ticks; no Setup row when nothing is in it; Report link opens Settings at the report link; Back from a Setup screen goes to Setup, from History to My Pay; Apps Script's drawer as before. |
| `ui-correction-notices` | The corrections notice (Operations app): the Audit log tick sees who corrected whose till or day, the figures (blank reads "not recorded") and the reason; Seen clears it; no tick or Apps Script: no call, no strip; an answer after sign-out is dropped |
| `ui-overnight-till` | card K9: a till still open from an earlier Toronto day says so in the Operations app, on the holder's own My Shift card and on the card a manager or admin closes it from (*Open since Thu Dec 10. Paid hours stopped at midnight. Count the cash and close it.*), the card marked; nothing for a till opened today (byte for byte as before) or for someone who cannot close it; the day is Toronto's from the till's start (23:50 Thursday is Friday in UTC); the styles under `html.ops-app`; inside Apps Script My Shift byte for byte the frozen `_lib/shift-card-before-k9.txt` (e21233b) for every role and till |
| `ui-commission-recalc` | card R6: "Recalculate this week" on the Commissions screen, Operations app only, for an admin or a payroll admin, on each week's first run (a forced re-run's row unchanged), with "Sales changed since this run" when the server says so and when, by whom and why the week was last recalculated; a manager and an employee are offered none of it and the marks are never asked for; the sheet's preview as a three-column table, the server's sentences ("paid more … nothing is taken back"), the totals, a blank sales figure as "no sales recorded", the reason required, Recalculate disabled when nothing would change, the apply sent with the fingerprint; everything escaped; inside Apps Script the screen byte-identical to a frozen copy (`_lib/commissions-before-r6.txt`, commit 986e830) for every role and answer, with the same calls |
| `ui-confirm` | card S4: every confirm( of the page asks in the app's own sheet in the Operations app (`confirmSheet_`). A scan finds no confirm( reachable there; for each of the 12 sites (the 11 that asked, and commission Approve) the sheet opens and sends nothing, says the facts in plain words, has Cancel and the action in its own words (red when it takes something back), never focuses the action, asks a reason where the card says, sends exactly the old call plus the reason, closes with a toast and loads the screen again; the reason's refusals in the page (2 and 301 characters, a line break, an emoji at the edge counted as one character); two taps send one call (pay, undo, void); a refusal stays in the sheet; Approve and Cancel 44 px and 8 px apart. Inside Apps Script the ten functions are byte for byte `_lib/confirm-before-s4.txt` (a84dc85) once their Operations-only lines are taken out, and run there with the box answering OK and Cancel they ask and call exactly as the frozen copy |
| `wiring` | every close-sheet field, from the browser's payload to the ledger |

One suite from the lost set is **not** rebuilt: `realdata`, which read the live
spreadsheet and asserted against the store's actual figures. It cannot run
offline, and a version that ran against a fixture would be a different test
wearing its name. Its checks belong in a script run against the sheet, not here.

## Writing one

```js
const H = require('./_lib/harness');
const t = H.suite('what this covers');

H.sheets({
  till_sessions: { headers: [...], rows: [[...]] },
  config: { variance_ok_threshold: 1 },        // plain object is fine
});
const M = H.load(['Util.gs', 'TillSessions.gs'], { Staff: {...} });

t.eq('label', actual, expected);
t.done();
```

`H.load` evaluates the real source and returns both module objects (`Sales`,
`TillSessions`) and top-level functions (`rpcCloseShift`) — `WebApp.gs` has no
module object, so its endpoints come back by name. `H.clientScript('Index.html')`
lifts the inline script for client-side assertions, and `H.fnSource` pulls one
function out of a file so it can be run in a sandbox.

**Stub only what the module calls.** If a stub is thinner than the real
collaborator the suite fails loudly rather than silently diverging — that is the
point.

## Why they live here

They used to live in a session scratchpad and were lost when the container was
recycled — roughly 620 assertions across 26 suites, gone in one step, right in
the middle of diagnosing a production defect. Anything worth re-running belongs
in the repo.

`clasp push` uploads `rootDir: src` only, so nothing here reaches Apps Script.

## The house rule

**Every new assertion must be confirmed to FAIL against the commit it fixes.**
It has caught wrong tests more than once — a test written after the fix, against
the fixed code, proves nothing. Run the suite with the change stashed before
trusting it.

## Syntax gate

Now the `syntax` suite, so CI runs it. The one-liner below does the same check
without the harness — Apps Script reports a template or parse error as a
runtime failure blamed on an unrelated line:

```
node -e 'const fs=require("fs"),vm=require("vm");let b=0;
for (const f of fs.readdirSync("src")) { const p="src/"+f,s=fs.readFileSync(p,"utf8");
 try { if (f.endsWith(".gs")) new vm.Script(s,{filename:p});
  else if (f.endsWith(".html")) { const re=/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g;let m;
   while ((m=re.exec(s))) new vm.Script(m[1].replace(/<\?[\s\S]*?\?>/g,"null"),{filename:p}); } }
 catch(e){ b++; console.log("FAIL "+f+": "+e.message); } }
console.log(b?"SYNTAX FAILURES":"syntax gate ok");'
```
