# UI review findings (Dec 11, 2026)

The six design reviewers' notes, kept as they wrote them so the handover plan's sources survive. The working document is [the handover plan](2026-12-ui-review-handover.md); the mock-ups the notes name are in [2026-12-ui-review/mockups](2026-12-ui-review/mockups/). Each reviewer's notes below are unchanged except the two-line header above each.

---

> Reviewer 1's (receipts and purchases) notes of Dec 11, 2026, written against commit 41e70e4 on an invented store. The screenshot files they cite (`N-shots/...`) were not kept; only the mock-ups were.
> The handover plan is the working document: where it and these notes differ, the plan was checked against the code.

# Reviewer 1: Receipts and purchases

Used at 390 × 844 (and 320) as admin, manager and employee, starting empty, with invented slips, an invoice, a bill and a 300-row old list. Evidence: `1-shots/`.

## 1. In three lines

- The owner wants to know **what each store spent this month, with whom, compared with last month**, and to have the slip when the tax office asks. The app can't answer the first question on any screen. It is built to file a bookkeeper's ledger entry, so every slip goes through a 20-field review before it counts.
- Filing one $82.14 slip took **22 taps over 6 sheets**. The figures sheet doesn't show the photo. A PDF never shows beside the form. A bill shared by both stores can't be filed honestly.
- The old purchase list, the new receipts and the per-store totals are three separate parts of one 12-screen page. They never meet in one list.

**What the owner actually wants from purchases**, in order: (1) per-store spending for the month against last month, by supplier; (2) never lose a slip, and find it in seconds; (3) a list for the bookkeeper (the CSV already does this); (4) the legal detail (HST, invoice lines), which only matters for wholesale invoices. Today's screens are built for (4) and (3), only partly do (2), and do nothing for (1).

## 2. The jobs, as they went

| Job | Role | Taps / screens | Where it went wrong (screenshot) |
|---|---|---|---|
| 1. $82.14 slip, cstore | admin | **22 taps, 6 sheets, ~35 characters** | *Kept* doesn't say it doesn't count yet (`12-j1-sent`). The figures sheet has no photo (`16`). **After *Keep the draft* the app left itself: blank page** (`17-j1-review-top`, bug below). I said cstore at upload; the review still says *Needs attention: business not known* (`19-j1-review-t4000`). Confirm refused: *Supplier on the list* (`22`). *Confirm…* is cut off at 390 px. |
| 2. 8-line invoice PDF, vape | manager | **~75 fields**; the sheet is 4,968 px (6 screens) | The PDF is only an *Open the PDF* button to a new tab (`34-j2-review-pdf`): invoice and form are never on screen together. Greyed sign offers for a manager (`36`). *$1191.25* without a separator; *Inc..* |
| 3. Power bill for both | admin | 12 taps, then stuck | Only one store (`41`); a second upload is *Already on file* (`40`). All $454.02 lands on cstore (`42`). |
| 4. Month end per store, with whom, vs last | admin | **~24 taps + 80 characters** (store, From, To, Show, ×4) (`70-*`, `71-*`) | **"With whom" is not answered**: no supplier totals; add by eye or use the CSV on a computer. Comparison is mental. Dates typed YYYY-MM-DD. **"subtotal $0.00"** when none was recorded (ADR-0004) (`70-j4-books-cstore-dec`). Old list totals live elsewhere. |
| 5. Slip from 3 weeks ago | manager | 8 taps + 20 characters | Works; the original shows well (`73-j5-found-slip`). No search by supplier or amount; sorted by confirm time, not purchase date (`56`); store unknown = do it twice. |
| 6. Entered twice | manager, admin | Flagged (`53`), confirmed anyway with a reason (`54`); fix = **14 taps, 2 reasons** | Void puts the original back in review (`59`, `60`), so it must also be *Set aside* (`62`): two ideas for one mistake. *Void…* is the dark main button (`57`). |
| 7. Old purchase list | admin | 1 tap opens **9,600 px** (12 screens): 39 spelling cards, then 300 rows each with a store dropdown (`80`, `82`) | Can learn: total per spelling, per-store total for typed dates (*34 rows · $10,728.99*, cstore Oct), word search. Cannot: month by month, supplier per store, "Oakridge" + "oakridge grocer" together, or alongside new receipts. |
| Employee adds a slip | employee | 5 taps | Good (`52`). |
| 320 wide | admin | | *Download (CSV)* runs off the edge (`97-books-320`). |

**Bug (S, fix whatever else is chosen):** when a sheet closes and another opens at once (original → by hand → review; → *Change business*; review → *Set aside*), `closeSheet()`'s async `history.back()` eats the new sheet's `pushState`. Closing that sheet then goes back one page too far: out of the app, right after *Keep the draft*. Reproduced with `history.state`; `sheetDropHistory_`/`sheetPushHistory_`, `src/Index.html` ~2124–2156.

## 3. Proposals, best first

### P1 (build first): a **Purchases** screen per store, for the owner (mock-up `mock-2-overview.png`)
- **What they see:** More → **Purchases** (renamed, in the top five). The Sales screen's *Both stores / Cstore / Vape* switch and *‹ November 2026 ›*. Per store: the month's total, last month and the % change, then suppliers ranked by amount with counts. One card: *Not counted yet: 3 slips to file*. Buttons: *+ Add a purchase*, *For the bookkeeper* (today's CSV). A supplier opens that store's list (P3).
- **Why:** it is the owner's four-column list, summed as they asked ("separately for the two stores", "in the dashboard"). Job 4: from ~24 taps and no "with whom" to 2.
- **Underneath:** one new read, `rpcGetPurchaseSummary {month, business}`: confirmed receipts through `BOOKS_JOIN_SQL` (matches the CSV to the cent) plus sorted old-list rows before the cut-over day, grouped by supplier (`supplier_id`, linked supplier, else spelling). No new column. Plus one line on Sales: *Purchases this month: cstore $X · vape $Y →*.
- **Size:** M. **Risk:** an old row and a receipt for one purchase counted twice: a fixed cut-over date prevents it.

### P2: **Add a purchase** in 5 taps (mock-up `mock-1-quick-add.png`)
- **What they see:** photo first (optional), two store buttons (last choice remembered), *Supplier* with chips of that store's frequent suppliers (any spelling), *Total paid*, *Today ▾*. Links: *+ HST*, *+ Note*, *Invoice with lines…* (today's full form, behind the door). **Add $82.14 to cstore**, toast with *Undo*.
- **Why:** job 1 from 22 taps to 5. The person typing it is the person confirming (ADR-0029 holds); the photo is kept as sent.
- **Underneath:** `rpcQuickPurchase`, one transaction through the existing `drafts.writeReading` and confirm path: business `{person}`, kind = the supplier's last (else stock), supplier matched or created, HST blank if not typed (never 0). Checks still run; a *possible duplicate* stops it with *It is a copy, drop it* / *Add it anyway*. Undo = void.
- **Size:** M. **Risk:** fewer HST figures for the bookkeeper (see Not sure 1).

### P3: **One list per store**, old and new together (mock-up `mock-3-one-list.png`)
- **What they see:** search (*supplier, amount or note*), month chips, rows by day: a slip thumbnail, *PDF*, or a grey **old list · no slip** tag, plus *to file* rows. Tap = the original (as `57`).
- **One list? Yes to read, no to store.** Keep the two tables and the rule that an old row is never on the books or in the bookkeeper's file, but show the owner one stream, old rows marked. Sorting and linking go behind *Sort the old list*.
- **Underneath:** one read merging both by date with a text filter. **Size:** M. **Risk:** an old row taken for a filed one; the tag covers it.

### P4: a **To file** pile in place of Waiting / Read / Set aside / Emails
- One pile: photos with no figures, assistant drafts, anything that needs attention. An assistant draft with every check passed and a known supplier gets **Looks right: file it** (photo shown first). *Set aside* and *Emails checked* fold under *Also on file*. **Size:** S–M. **Risk:** rubber-stamping, hence the narrow condition.

### P5: **The original on screen while typing**
- The photo on top of the by-hand sheet (S); a PDF inline from its blob with *Open full size* (M; check on iPhone Chrome).

A shared bill (job 3) waits for Not sure 2; a split means two receipts per original, against today's index: **L**.

## 4. Quick wins (each under a day)

1. Fix the sheet-history bug above.
2. A business the person chose at upload counts as `{person}`: no yellow *Needs attention* for it. Say *cstore (you said so when adding it)*.
3. At Confirm with no supplier on the list: *Add "Maplefield Foods" as a new supplier and confirm* in one tap, instead of the refusal → scroll up → New → Add.
4. After *Kept*: a button **Enter the figures now**, and the words *It doesn't count until its figures are in*.
5. Totals line: *subtotal not recorded on 10*, never *$0.00*. Format *Counts as $1,191.25*. Drop the doubled full stop.
6. Review bar: move *Close* to the ✕ and *Set aside* into a smaller link, so *Save* and *Confirm* fit at 320–390. Wrap *Download (CSV)* at 320.
7. *On the books*: sort by purchase date. Add *This month / Last month* chips and native date pickers in place of typed YYYY-MM-DD.
8. *Void…* as a red secondary button, not the dark main one.
9. Keep the store choice after *Send*, for a stack of slips.
10. Hide *Emails checked (0)* while `assistants_enabled` is off.
11. A void also offers *and set the original aside (it was a copy)* in the same sheet.

## 5. Take away or hide

- **Everyone:** the three-line explanation at the top of Receipts, file names (*slip.jpg*, *IMG_4821.jpg*) as row titles once a supplier is known, file sizes on rows.
- **Admin / manager:** in the review, move behind *More details*: supplier's HST number, *What it prints about the buyer*, currency, *Tax inside the price*, *What it is*, *Where it was read*. The by-hand sheet already folds these; the review shows them all. Hide the sign offers on the confirm sheet for a manager (greyed noise). Move the old list's 39 spelling cards behind *Sort the old list*, and its per-row store dropdown behind a tap.
- **Payroll admin:** only Purchases (P1) and the bookkeeper's file. Not the inbox.
- **Employee:** as today (*Add a purchase* and their own last 7 days). Good.
- **Keep, unchanged:** originals kept as sent, the duplicate check, void-not-delete, the CSV, Businesses (it is one short screen, `90`), and the assistant's hand-off.
- **Behind an "advanced" door:** the full review form (*Invoice with lines…*), signs and sign offers, sorting and linking the old list, *Set aside*, and *Emails checked*.
- **Remove:** *Kind of purchase* as a required question on a slip (default it), the four separate headings Waiting / Read / Set aside / Emails (P4 replaces them), and the old list's per-row dropdowns.

**The assistant route** (`connect-an-assistant.md`) is sound and safe, and it targets the real typing cost (emailed wholesale invoices, job 2). It does nothing for paper supermarket slips, the owner cannot set it up alone (MCP URL, header), and without P4 each draft still costs the full review.

## 6. Not sure (answer in a word)

1. Does the bookkeeper need the HST of a **supermarket** slip, or only of wholesale invoices? (Decides whether P2 asks for HST at all.)
2. A bill for both stores: **one store**, **half each**, or **a fixed share**?
3. The day the old list ends and slips begin: **Dec 9**?
4. Should a manager be able to confirm a *possible duplicate* with a reason, or **admin only**?
5. Purchases on the Sales screen: **one line**, or **its own tab** beside All / Cstore / Vape?
6. Do you want bills' **due dates** (no row of the old list had one)? Yes / no.

---

> Reviewer 2's (costs and price rises) notes of Dec 11, 2026, written against commit 41e70e4 on an invented store. The screenshot files they cite (`N-shots/...`) were not kept; only the mock-ups were.
> The handover plan is the working document: where it and these notes differ, the plan was checked against the code.

# Reviewer 2: Costs and price rises

Worktree at 41e70e4. Local app on port 8812, own database (cluster ux2). Started empty and entered 7 invented receipts through the screens: Northbay Cash & Carry (prints item codes; 4 invoices, Oct 30 to Dec 8; cola up 8% on Dec 8; the chips box went from "X30" to "X24" at the same price on Nov 27) and Lakeview Supermarket (prints no codes; 3 slips, one a PDF; one line reworded on Dec 5 at +7.2%). Used as Priya (admin) and Daniel (manager), at 390 x 844 and at 320 wide. Screenshots and mock-ups are in `2-shots/`.

## 1. In three lines
- Costs answers two good questions: "is my wholesaler creeping prices?" and "what did we pay last time?". But it only learns from **receipt lines**. Typing a 3-line invoice by hand took about 41 taps, and the owner's 300 old rows have no lines. So for this store the screen will stay empty until the assistant reads lines.
- When it does find something (a real 8% rise), it says so on one screen only: More → Costs → choose cstore. Nothing on Home or on the More list shows it. On the confirm result, the line "1 price rise flagged" sits under the green toast. The screen misses a pack that shrank at the same price, and a line the supplier reworded.
- It cannot answer "which supplier is cheapest" or "should I raise the shelf price", because it has no selling prices and never matches the same goods across suppliers. **It should be a "Prices" view inside Purchases, not a screen of its own.**

**Bug found on the way (Receipts, not Costs, but it blocks every cost):** after **Keep the draft**, the browser goes **Back, out of the app**, to whatever page came before it. In Chromium this happened every time; a trace showed a `historyDifferentDocument` navigation. **Set aside** pressed in the review does the same. The cause is in `src/Index.html`: `closeSheet()` runs `history.back()` (`sheetDropHistory_`), and a new sheet opens straight after it (`openReceiptReview_`, `openReceiptAsideSheet_`), so the delayed Back goes one entry too far. Shot: `30-after-keep-left-app.png` (blank: the page before the app was `about:blank`). This needs a fix before the pilot. I could not try WebKit, which is what Chrome on an iPhone runs on.

## 2. The jobs, as they went

| Job | Role | Taps and screens | Where it went wrong |
|---|---|---|---|
| 1. From empty to the first useful fact | admin | Day one: More, Costs, a paragraph, then **Choose a business** (`03-costs-choose-business.png`), then four chips all at 0 and a search form; the empty message sits below the fold (`04-costs-cstore-empty.png`). To get a fact: one receipt with lines, about 41 taps plus about 20 fields typed, across 6 sheets (upload, original, by-hand, review, confirm, result), then 3 more taps to Costs. | The lines are folded under **More details** in the by-hand sheet (`10-first-e-byhand.png`), and each line takes a whole screen of fields (`10-first-f-lines-typed.png`). The original is not in view while you type. The app left itself after Keep the draft (+3 taps to get back). First fact, "we paid $6.00 for COLA 12PK on Oct 30" (`11-costs-after-one.png`): it is below the fold. A first **flag** needs a second receipt from the same supplier with the same code. |
| 2. A price went up 8% at one supplier | admin | Confirm result: "1 price rise flagged", hidden by the toast (`30-i-on-books.png`). Home shows nothing (`40-home-after-rise.png`). More → Costs → cstore (3 taps), then scroll (`42-costs-flag.png`). | The flag sentence is good: "$6.00 → $6.48 each, up 8.0%, on the receipt of Dec 8". **History** works (`43-flag-history.png`). Next steps: **Price raised** only records it (`44-price-raised-sheet.png`), the invoice cannot be opened from the flag, and no selling price or margin is shown to decide with. The chips box shrank (X30 → X24, same $18.50, so 25% more per bag if it holds fewer) and nothing was flagged. The list still calls it "X30 BOX" (`46-chips-history-shrink.png`, `42-costs-flag.png`). |
| 3. The same goods from two suppliers | admin | Type "cola", Find: 3 rows, 2 taps (`45-find-cola.png`) | The rows are in name order, not by price. "each" means per pack, as invoiced. "water" did not find Lakeview's "SPRING WTR 24". Lakeview's reworded "COLA 12 PACK CANS" became a new item, so its +7.2% was not flagged. Joining the two takes History → This is the same item as… → Find → pick → reason (5 taps and typing, `47-join-picker.png`), and only works within one supplier. |
| 4. Manager on a phone at the wholesaler: what did we pay last time? | manager | After sign-in: More, Costs, cstore, type, Find = 5 taps (`52-mgr-cstore-320.png`, `53-mgr-find-water-390.png`) | This works, with no sideways scrolling at 320. The row already shows "latest $4.25 each, Dec 8". The business has to be chosen every visit. History is oldest first, so the last price paid is at the bottom (`54-mgr-water-history-320.png`). |

**What decision is it for?** "Is my wholesaler creeping prices?" (the flag) and "what did I pay last time?" (the latest price on the search row). It does not help with "should I raise the shelf price of X" (no selling price anywhere in the app) or "which supplier is cheapest" (items are per supplier by design, ADR-0030). **How many receipts before it says anything:** one receipt with lines for a "last paid" fact. For a flag, two receipts from the same supplier that print the same code, or the same wording.

## 3. Proposals, best first

**P1. A "Prices" view inside Purchases, opened from a dashboard alert. BUILD FIRST.** Mock-up: `mock-b-lots-of-data.png`.
- **What the person sees:** Purchases → [Corner store | Vape shop] (remembered) → Receipts · **Prices** · Old list. At the top, a search box: "What did we pay for…". Under it, **Changed since you last looked (3)**: one card per change, newest first, each with the old → new price, the invoice date and **Seen / I raised the shelf price / Invoice**. Then search results as **Last paid, cheapest first**, across suppliers, with the date. On Home, for admin and manager: "1 price went up at Northbay: COLA 12PK +8.0%" opens this view.
- **Why it is better here:** the one fact that matters reaches the owner without three taps and a scroll. The manager's question is the first box on the screen.
- **What it needs:** no new tables. A read for "last seen" per person (a config row or the audit log). A read that searches every wording an item was printed with, not only the first. A Home tile. Costs moves from More into Purchases.
- **Size:** M. **Risk:** the home tile adds noise if the threshold is too low.

**P2. Flag a pack that changed, and a likely rewording.** The cards in mock B marked "Pack changed" and "New wording?".
- **What the person sees:** when a coded item's printed wording changes (X30 → X24) at the same or a higher price, a card says "Pack changed? If the box holds fewer, each costs 25% more", with **Yes / Not a change**. When a supplier with no codes prints a new line that looks like an old one (same supplier, most words shared), the card offers **Same item / Different item**. That button is the existing join, with the reason filled in.
- **What it needs:** a read that compares the wording of consecutive costs of one item, and a word-overlap match within one supplier. Saying "Yes" needs a new flag kind (one column on `price_flags`, appended).
- **Size:** M. **Risk:** false positives from harmless rewording; they cost one tap each.

**P3. Spending by supplier, from totals, so the view is useful on day one.** Mock-up: `mock-a-little-data.png`, card A.
- **What the person sees:** "Spent this month, by supplier" with bars, and "so far vs by this day last month". It is built from receipt totals and the old purchase list, which the owner already has.
- **Why it is better here:** the owner's real data is date + supplier + amount. This answers a question he can ask today. Card C says plainly that price checks start with the next invoice that has lines.
- **What it needs:** a read over `purchase_receipts` and the old list, grouped by supplier. The old list's 60 spellings need the spelling links P5-16 already offers.
- **Size:** M. **Risk:** bills (power, a licence) mixed in with stock. Group them by the receipt's "kind of purchase".

**P4. "Prices only" line entry.** In the by-hand sheet and the review, a compact row per line: description and unit price, with quantity and code optional. One row per line, not one screen per line, and lines not hidden under More details.
- **What it needs:** nothing new on the server. A line with a printed unit price already records a cost.
- **Size:** S. **Risk:** lines without totals leave "lines add up" unchecked. That is already allowed.

**Should Costs be its own screen?** No. It belongs in Purchases, beside the receipts it comes from, one business at a time (P1). Its alert belongs on the dashboard the owner asked for.

## 4. Quick wins (each under a day)
- Put the result's cost line above the toast, or move the toast up. Make "1 price rise flagged" a link to the flag.
- Remember the business chosen on Costs (per person, in browser storage). Open on it.
- Fold the intro paragraph into "What is this?", so the first flag or item is above the fold at 390 × 844.
- Item history newest first, so the last price paid is the first line.
- Name an item by its **latest** wording in the list, not the first (the "X30 BOX" that is now X24).
- An **Invoice** button on each flag and history row, to open that receipt beside its original.
- A count on the More → Costs entry: "Costs · 1 new price rise".
- Search every printed wording of an item, so "water" also finds a line printed "WTR"… once a person has joined them.
- Write "$6.48 a pack, as invoiced" rather than "$6.48 each" when the line is a pack.

## 5. Take away or hide
- **"Work out costs for earlier receipts"** (admin card at the bottom): it is for a one-time catch-up. Hide it when nothing is left to work out.
- The **Withdrawn (0)** chip and the zero-count chips on day one: show a chip only when its count is above 0, with **New** always shown.
- The sentence about the Settings percentage: move it to the "What is this?" fold.
- Payroll admin: Costs is read-only and harmless. But if no one in that role buys stock, take it off their More list.

## 6. Not sure (for the owner, a word each)
1. Do your wholesalers' invoices print an item code on each line? (yes / no / some)
2. Will you type invoice lines yourself, or only if the assistant reads them? (type / assistant)
3. Do you often buy the same goods at two places, and want them compared? (yes / no)
4. Have you seen a pack shrink at the same price? (yes / no)
5. Should a price rise show on the dashboard, for you and the manager? (yes / you only / no)
6. Is 5% the right size of rise to flag? (yes / a number)
7. Would "spent this month, by supplier" be useful now, before any lines? (yes / no)

Also: the app's own default business name appears on the confirm screens. It came from the repo's settings defaults (`ops/src/lib/config-keys.ts`), not from me. I redacted it in `30-i-on-books.png` and kept no other shot that shows it. Someone should check whether that default is a real name.

---

> Reviewer 3's (the admin's screens) notes of Dec 11, 2026, written against commit 41e70e4 on an invented store. The screenshot files they cite (`N-shots/...`) were not kept; only the mock-ups were.
> The handover plan is the working document: where it and these notes differ, the plan was checked against the code.

# Reviewer 3: the admin's screens (Settings, Staff, Businesses, Assistants, Audit log)

Used at 390 and 320 wide as the admin and the manager, on a fresh local import (41e70e4). Shots: `3-shots/`. Every Settings key: `3-settings-table.md`. Mock-ups: `mock-settings.png`, `mock-staff-sheet.png`.

## 1. In three lines

- Settings is a 6,400-pixel list (about nine phone screens) of 42 settings in code names. The four jobs the owner had on switch day sit 2, 5 and 7 screens down. The most important one, the report link, shows its "shown once" links off screen in 4 of 6 tries, and a refresh loses them for good.
- The warnings tell you what is wrong but rarely let you fix it from where you are. The WhatsApp one sends you to "Cloudflare… wrangler secret put", and the WhatsApp check on Reconcile says to "paste a token into whatsapp_api_token", which no longer exists.
- Staff and the Audit log mostly work. Their gaps are in words and placement: a raise "from next Monday" cannot be entered; "Deactivate" has no confirm step and its error is hidden under the buttons; the Audit log says "attendance A_20261212_S_003" where it means "Maya's Saturday shift".

## 2. The jobs, as they went

| Job | Role | Taps / screens | Where it went wrong (shot) |
|---|---|---|---|
| 1a Make the report link, send it | admin | More, Settings, scroll 5 screens, Make, Make the new link = 4 taps. Then the page reloads | In 4 of 6 runs the page lands at the top: only a toast. The links are 5 screens down (`11-after-make-6000`, `12-report-links-where-they-are`). ↻ or leaving the screen wipes them, and making another breaks the link just sent. No **Share**: copy, leave, open WhatsApp, paste |
| 1b Lockout to 1440 | admin | More, Settings, scroll 2 screens, row, type, Save = 5 taps | The warning says "a day (1440) is recommended" but offers no button. The number is in minutes. "Use the default" would do it, but nothing says the default is a day (`05-signin-group`, `06-lockout-sheet`) |
| 1c Is the WhatsApp key set? | admin | More, Settings, scroll 7 screens to the last group | It shows "not set" twice per row, then "Cloudflare dashboard… wrangler secret put NAME" (`16-kept-by-cloudflare`). The Reconcile check says "Paste a permanent System User token into whatsapp_api_token" (`52-320-whatsapp-check`) Neither is something a non-developer can act on |
| 1d Back up now, know it worked | admin | More, Settings, Make a copy now = 3 taps, 2 s | **Good.** The line turns green: "Last copy: …, 34 tables, 2300 rows" (`15-backup-done`) |
| 2 Cashier locked out | admin | More, Staff, Let them sign in = 3 taps; she was in 5 s later | The same grey button sits on **every** row, the admin's own included. My first try pressed the wrong person's (`19-staff-admin-top`). The cashier is told to "ask a manager", but the manager's list shows no *locked out* badge (`34-staff-manager`) |
| 2b Forgot PIN | admin | More, Staff, person, Set a new PIN, PIN twice, Set PIN = 5 taps, about 30 s | Works (`25-set-pin-done`). A manager cannot do it, so when the owner is away a cashier who forgot their PIN waits |
| 3a Add a part-timer, rate, PIN | admin | More, Staff, Add, 5 fields, Add | Tills start **unticked**, and saving with none is silently allowed: the list then says "Employee · no till", so the person cannot open a till (`26-add-person-sheet`, `27-added-no-tills`) |
| 3b Raise from next Monday | admin | Person, rate, "Also apply to unpaid days from" = Dec 14 | **Cannot be done.** "The date … cannot be in the future" (`29-raise-next-monday`). |
| 3c Switch someone off | admin | Person, Deactivate → nothing seems to happen. Scroll, type a reason, Deactivate → done | The reason error is under the button bar (`30-deactivate-pressed`, `33-deactivate-reason-message`). There is no confirm step. The $1,615.97 they hold is mentioned only **after** (`31-deactivate-after-reason`). At 320 wide "Deactiva" is cut off (`51-320-staff-sheet`) |
| 4 Who changed that shift | admin | More, Audit log, person filter = 3 taps **if you know who** | Otherwise "Kind of action" lists 34 code-like entries ("All of attendance.*", "login.allow (login.allow)"). "Shift" is filed under "attendance". Rows say whose by id only ("attendance A_20261212_S_003"). Sign-ins fill most rows (`36-audit-top`, `38-audit-filter-daniel`). The entry sheet itself is good: before/after with ● (`39-audit-row-sheet`) |
| 5 Fresh-import warnings | admin | top of Settings and in groups | **Backup:** clear, with its button. **Lockout:** clear, but no fix button. **WhatsApp token:** not actionable (1c). **Report link:** "press Make a new report link" with the button right below, but the row under it still shows an old Google address next to "not set" (`08-public-report-group`) |
| 6 Every setting | admin | see `3-settings-table.md` | About 20 of 42 are set-up details the owner will never change (templates, addresses, limits). Several belong on their own screens (business names → Businesses; assistants door → Assistants; price rise flag → Costs) |

Businesses works and is clear (`41-businesses-empty`); Assistants works, with two wording slips (quick wins).

## 3. Proposals, best first

**P1. Settings: "Needs you" and "Do something" first, everything else folded. BUILD THIS FIRST.** (mock-up `mock-settings.png`)
- *What the owner sees:* a search box, then **Needs you (n)**: one line per warning, each with its fix on the line (**Make it 1 day**, **Make it**, **Back up now**, **What to do**). Then **Do something**: six rows for the jobs people come for (report link and share, back up, check WhatsApp, who gets messages, who holds the cash, lockout), each with its current value on the right. Then the full list in 8 folded topics, values in words ("$250.00", "1 day"), key names only inside a row's sheet, and about 20 set-up keys under **Set-up details**.
- *Why:* each switch-day job becomes one or two taps from the top.
- *Needs underneath:* nothing new on the server. `warnings`, `reportLink`, `lastBackup` and `secrets` are already in `rpcGetSettings`; a warning needs only a "fix" kind the page maps to a button.
- *Size:* M. *Risk:* the ui-settings-s5 and ops-ui-build suites pin today's layout and wording, and need updating. A hidden setting must stay reachable (search finds every key, folded or not).

**P2. The report link opens in its own sheet that stays, with Share.**
- *Sees:* after **Make the new link**, the same sheet turns into "Your new links", with **Share** (the phone's share sheet, straight into WhatsApp) and **Copy** for each, and **Done**. It does not close on its own. Closing it asks "Have you sent or copied them?"
- *Needs:* nothing (`navigator.share` with Copy as fallback). *Size:* S. *Risk:* low; the ui-review-r2 suite checks "shown once".

**P3. The Staff person sheet, rebuilt around what is wrong now** (mock-up `mock-staff-sheet.png`).
- *Sees:* the person's status chips in the header (locked out, till open, holds $X). If they are locked out, a red box with **Let her in now** / **New PIN**. Pay as "$17.60/hour since Sep 1", then a new rate with **From: Today · Next Monday · Another day · An earlier day**. Tills as two big buttons. Rare fields folded. **Switch off** kept apart at the bottom; it says what blocks it (open till) and what it leaves (cash held), and asks to confirm.
- *Needs:* lockout time in the answer (a new read field). *Size:* M without future dates. *Risk:* the staff-admin UI suite.

**P4. A raise from a day that has not come yet.**
- *Sees:* "From: Next Monday, Dec 14", and the list shows "$17.60/h → $18.25 from Dec 14".
- *Needs:* a new table (or two columns) for a pending rate and its day, read when a till closes, and audited. *Size:* M–L (it touches money: large-model work). *Risk:* a rate read at close must be the right one on the day. *Cheaper interim (S):* the error says "Come back on or after Dec 14 and choose Dec 14 here: the days in between are re-rated", plus a reminder.

**P5. The Audit log in the owner's words.**
- *Sees:* sign-ins hidden by default (**Show sign-ins**). The kind filter as 8 plain topics (Shifts, Tills, Pay, Cash, People, Settings, Receipts, Sign-ins). Each row names the person and day ("Daniel moved **Maya's Sat Dec 12** shift 09:00–17:00 → 13:00–21:00"). Raw ids only inside the sheet.
- *Needs:* nothing new (the attendance id carries the date and staff id; names are already in the page). *Size:* S–M. *Risk:* low.

## 4. Quick wins (each under a day)

- The lockout warning gets **Make it 1 day**. Show the lockout as "1 hour / 1 day", not minutes.
- WhatsApp: correct the Reconcile check's token advice for this app ("Ask whoever set up the app to add the WhatsApp key"), add **Check WhatsApp** inside the Settings WhatsApp group, and say "not set" once.
- Report links: scroll to them and keep them until **Done** (the minimum of P2).
- "Let them sign in" only on rows that are locked out (or behind a small "…" on others), never on the viewer's own row. The manager's list gets the *locked out* badge (not pay data).
- New person: tick both tills by default, or warn "No till ticked: Riley cannot open a till".
- Deactivate: a confirm sheet naming cash held and open tills; the reason box shown in that sheet; errors placed above the button bar.
- Staff sheet buttons: two rows below 400 px wide ("Deactivate" and "Cancel" are cut off at 320).
- Audit words for `login.allow`, `config.report_link`, `backup.*`, `product.created`, `shopping_list.add`, `attendance.reopen/give/take`, `till_link.*`. "Let in by a manager" should name who actually let them in (it said "manager" when the admin pressed it).
- Assistants: "Choose a person" when none is chosen; an **Open the door** switch on the Assistants screen.
- Businesses: after saving an HST number, offer "Also use it to recognise receipts?"

## 5. Take away or hide

- **Settings, for the owner:** key names on every row; the six WhatsApp template keys, the API and Clover addresses, merchant ids, the till group, the three assistant limits, receipt size and archive days, session length and max fails (to *Set-up details*); `public_report_url` (made by the button). "wrangler secret put NAME" anywhere.
- **Staff:** the *Till logins* section while the till link is off; "S_003" under the name; "Let them sign in" on people who are not locked out.
- **Audit log:** sign-ins by default; "Row: 185", "Action: attendance.schedule_update".

## 6. Not sure (one word each)

1. Should a **manager** be able to set a new PIN when you are away? (yes / no)
2. Do you want a raise to start on a **future** day, or will you change it on the day? (future / on the day)
3. Have you ever changed a **float** or the **OK / minor** limits after setting them? (yes / no; if no, fold them)
4. Should a new person get **both tills** by default? (yes / no)
5. Do you want **Share to WhatsApp** for the report link? (yes / no)
6. Is a day's lockout right for everyone, so the setting can go entirely? (yes / no)

(The "10 changes outside the app" warning I saw came from my local seed; not counted.)

---

> Reviewer 3's (every Settings key) notes of Dec 11, 2026, written against commit 41e70e4 on an invented store. The screenshot files they cite (`N-shots/...`) were not kept; only the mock-ups were.
> The handover plan is the working document: where it and these notes differ, the plan was checked against the code.

# Reviewer 3: every Settings group and key, and what to do with it

Goes with `3-admin.md` and the mock-up `3-shots/mock-settings.png`. The groups named here are the mock-up's groups. In every case the key name moves off the row and into the row's sheet ("Technical name: …").

| Today: group · key (today's description, short) | Verdict |
|---|---|
| (top) Last copy line + **Make a copy now** | **Move to** *Do something*: "Back up now · last: today 03:00 ✓". Keep the green "Copy made" line, but drop "34 tables, 2300 rows, folder nightly/…" to the second line |
| Tills and cash · `cstore_default_opening_float` | **Rename to** "cstore float" and show **$250.00**; group *Till cash* |
| · `vape_default_opening_float` | **Rename to** "Vape float"; *Till cash* |
| · `lotto_reserve_default` | **Rename to** "Lotto reserve"; *Till cash* |
| · `variance_ok_threshold` | **Rename to** "Cash off by this is OK" ($); *Till cash* |
| · `variance_minor_threshold` | **Rename to** "…up to this is minor" ($); *Till cash*; show the two as one band "OK ≤ $1 · minor ≤ $30 · more: look into it" |
| · `card_variance_threshold` | **Move to** *Cards and the card machine*; rename "Card total off from Clover by this is OK" |
| · `cstore_card_split` | **Move to** *Cards*; one question per till: "cstore till's card report: [Credit + debit] [One card total]" instead of Yes/No + "blank counts as yes" |
| · `vape_card_split` | same as above |
| · `cstore_epos_from` | **Move to** *Cards*, directly under the cstore question: "New card machine since (date)". Show the disagreement warning there |
| · `cash_manager_staff_id` | **Keep** (it already shows the name); also in *Do something* as "Who holds the shop's cash" |
| · `cash_handover_stale_days` | **Rename to** "Flag cash held longer than" **7 days**; *Till cash* |
| Sign-in · `session_hours` | **Hide** in *Set-up details* (24 h is right; nobody tunes it) |
| · `login_max_fails` | **Hide** in *Set-up details* |
| · `login_lockout_mins` | **Keep**, but as choices **[1 hour] [1 day] [1 week]** and shown as "1 day", not 1440; the warning gets **Make it 1 day**. Also in *Do something* |
| WhatsApp · `notifier_enabled` | **Keep**: "Send WhatsApp messages [On/Off]" |
| · `whatsapp_target_number` | **Keep**, as a list of phones, one per line ("+1 416 555 0100 ✕", **Add a phone**), not one comma string that wraps mid-number |
| · `whatsapp_api_url` | **Hide** in *Set-up details* |
| · `whatsapp_template_name` | **Hide** in *Set-up details* |
| · `whatsapp_template_lang` | **Hide** in *Set-up details* |
| · `whatsapp_template_shift_open` | **Hide** in *Set-up details* |
| · `whatsapp_template_shift_close` | **Hide** in *Set-up details* |
| · `whatsapp_template_shift_close_cstore` | **Hide** in *Set-up details* |
| · `whatsapp_template_shift_close_vape` | **Hide** in *Set-up details* |
| (WhatsApp group) | **Add** a **Check WhatsApp** button here (today it is only on Reconcile) |
| Clover · `clover_enabled` | **Move to** *Cards*: "Check card sales against Clover [On/Off]" |
| · `clover_base_url` | **Hide** in *Set-up details* |
| · `clover_cstore_merchant_id` | **Hide** in *Set-up details* |
| · `clover_vape_merchant_id` | **Hide** in *Set-up details* |
| Till · `till_enabled` | **Hide** in *Set-up details* until the till link is real; the Staff screen's *Till logins* section goes with it |
| · `till_api_url` | **Hide** in *Set-up details* |
| · `till_key_expires_on` | **Hide** in *Set-up details*; its expiry warning still rises to *Needs you* |
| Commissions · `commission_run_paused` | **Keep**, renamed "Pause Monday's commission run [On/Off]"; better still, **move to** the Commissions screen as a switch |
| Public report · **Make a new report link** | **Turn into** a task: "Make the report link and share it", in *Do something*; the links open in a sheet that stays until closed, with **Copy** and **Share** |
| · `public_report_url` | **Hide** (it is made by the button and cannot be typed usefully; today it shows an old Google address next to a "not set" warning) |
| Other · `cstore_business_name` | **Move to** the Businesses screen (its "Change" sheet), where legal name and HST already are |
| · `vape_business_name` | same as above |
| · `receipt_max_mb` | **Hide** in *Set-up details* |
| · `receipt_archive_after_days` | **Hide** in *Set-up details* (it is off by design and its description is a paragraph of warning) |
| · `hst_rate_percent` | **Keep** in *Receipts and costs*, renamed "HST rate" **13%** |
| · `price_rise_flag_percent` | **Keep** in *Receipts and costs*: "Flag a cost that rose more than 5%"; better still, **move to** the Costs screen |
| Assistants · `assistants_enabled` | **Move to** the Assistants screen as the switch ("The door is closed" → **Open it**); keep a copy in Settings |
| · `assistant_calls_per_minute` | **Hide** in *Set-up details* |
| · `assistant_proposals_per_day` | **Hide** in *Set-up details* |
| · `assistant_show_max_mb` | **Hide** in *Set-up details* |
| Kept by Cloudflare · `WHATSAPP_API_TOKEN` | **Rename to** "WhatsApp key: missing / set" and show it inside the WhatsApp group. Replace "wrangler secret put NAME" with "Ask whoever set up the app to add it". Say "not set" once, not twice |
| · `CLOVER_CSTORE_TOKEN`, `CLOVER_VAPE_TOKEN` | **Hide** in *Set-up details* while Clover is off; same wording otherwise |
| · `TILL_API_KEY` | **Hide** in *Set-up details* while the till link is off |
| Other saved values (unknown rows) | **Hide** in *Set-up details* |

Result: the owner's main view goes from 46 rows (42 settings and 4 keys) to about 17 named things, plus a search box. About 20 settings go under *Set-up details*, where they still work exactly as today.

---

> Reviewer 4's (the cashier's and manager's day) notes of Dec 11, 2026, written against commit 41e70e4 on an invented store. The screenshot files they cite (`N-shots/...`) were not kept; only the mock-ups were.
> The handover plan is the working document: where it and these notes differ, the plan was checked against the code.

# Reviewer 4: the cashier's and manager's day

Used at 390 wide (and 320 once) as Maya (cashier), Jordan (cashier), Daniel (manager). Local copy, fictional people. Shots are in `4-shots/` (named below). The local copy has no WhatsApp set up, so the "message could not be sent" toasts I saw are probably a local artefact; see Not sure.

## 1. In three lines
1. The day's basic taps are short and the sheets are clean, but the app never **tells a cashier what a mistake means**: a $4.50 short close ends in a 3-second toast and a small amber pill, with no word on what to do.
2. **Nothing is checked before it is saved**: a count typed with one digit too many closes at +$11,205 with no pause, a blank Schedule save says "Saved", and a handover is booked with no one confirming it.
3. **Fixing things afterwards is buried** (a till correction is under Sales, 2,200 px down; "when was I paid" is under More, in raw IDs), and **Schedule is slow to fill**: about 90 actions for three people for a week, no till, no checking of times.

## 2. The jobs, as they went

| # | Job (role) | Taps / screens | Where it went wrong (shot) |
|---|---|---|---|
| 1 | Sign in, open cstore (cashier) | Name list, PIN, Sign in, Open CSTORE, type float, Open shift: 6 taps, 2 screens, about 20 s. | Float box shows grey "250" that looks filled; tapping Open with it untouched says "Enter a valid count" (12). Name list is all five staff, admin first (01). If a colleague forgot to close, the till says "In use by Maya Chen" and offers nothing (03). |
| 2 | Close, $4.50 short (cashier) | Close CSTORE, 3 figures typed, Close shift: 5 taps. | Live variance is only a coloured number at the bottom, partly under the buttons (07). After saving: toast "closed · variance -$4.50" for 3 s, then replaced by the next toast (09). Only trace: amber pill "± -$4.50" in Recent shifts. No "minor", no "count again", no "tell the manager". Card sales start as "0" and lotto as "500": prefilled, not blank. |
| 3 | Mistyped close (cashier, then manager) | Before saving: none. After: manager does More, Sales, scroll to the day, Correct this till: 4 steps + a 2,200 px scroll. | $12,455 counted shows red "+$11,205.00" but saves on one tap (06). The cashier has no way to fix or to ask; the fix sheet is thorough (53) but lives in the sales dashboard. |
| 4 | Hand cash over / see who holds what | Cashier: Hand over, Hand $X, Record handover: 3 taps. Manager: More, Cash Handling: 2 taps, answer on screen. | "Takes effect immediately, there is no confirmation step" (16): the cashier alone books it, and can pick any of four people. Manager's own card "Cash in your hands $0.00, nothing outstanding" comes first (22). Receive opens a sheet titled "Hand over cash" with the amount pre-filled to what is owed, not what he counted (23). Dates show as 2026-12-07 here and "Dec 9, 2026" on My Shift. The ledger is grouped by person, not by date. |
| 5 | Schedule 3 people for next week; replace a sick one (manager) | Per shift: tap cell, tap start, type, tap end, type, Schedule = 6 actions. Three people x 5 days = about 90, plus 2 swipes per week. Sick: tap shift, Cancel shift, confirm, tap other cell, type 2 times, Schedule = about 9. | Times are free text: "9", "9am", "25:00" all saved and shown as typed (33). Next day's box opens empty (34). **Saving two blank boxes says "Saved" and does nothing; saving blanks on an existing shift cancels it, still saying "Saved".** A future shift has no "Give this shift to…" (only today and past have it) (40). Cells do not say which till. A cell says "Status: in_progress" and "use admin tools" right above a "Correct this day" button (36). |
| 6 | "What am I owed, when last paid" (cashier) | My Pay: 1 tap gives owed. Last paid: More, History, Show items: 3 taps. | My Pay answers only "owed" (70). Nothing about the last payment. History shows "shift · A_20260812_S_004 · $127.60" and "110 items" in one row (75). The table has its own inner scroll that clips the first row under the header. |
| 7 | Wrong PIN three times | 3 tries. | Message is the same each time: "Invalid name or code" (word "code", the field says PIN) with no count of tries left (60). It locks on the 6th try, for an hour, even for the right PIN, and then says "ask a manager" (63). The manager can do it ("Let them sign in" on Staff, 64) but the screen does not say where. The owner's note says phones that signed in before are never locked out; I used a new browser, so I saw the lock. |
| 8 | Lose signal during close | Tap Close shift offline. | Good. Toast "Could not reach the server. Your figures are still here: try again." and every figure kept (80, 81). Retry worked, one close. |

Both tills in one day (Maya's cstore closed, Open VAPE offered at once) work and need no words. At 320 wide nothing scrolls sideways; dates wrap ("2026-/12-07") and the name chip is cut (92).

## 3. Proposals, best first

### P1. "Check before you close" step on the close sheet (BUILD THIS FIRST)
- **Sees and does:** the same sheet; Close shift no longer saves. It opens a second view (mock-ups `mock-close-check.png`, `mock-close-check-big.png`): the typed figures as a list, one large line "$4.50 short" with a sentence in plain words ("under $30 is minor; the manager sees it; count the notes again"), and "You keep $995.50 to hand to Daniel". Buttons: **Go back** / **Close CSTORE**. A miss of more than the "minor" limit ($30 today) or a count more than about 3 times the expected cash turns the line red, asks "Is a digit extra?" and makes the safe button the dark one (big mock).
- **Why:** it answers the cashier's real question ("am I in trouble, what now") and catches the one error that costs the owner time (a slipped digit that then needs a manager's Sales correction). It uses `variance_ok_threshold` and `variance_minor_threshold`, which already exist.
- **Needs:** nothing underneath; all numbers are already computed in the sheet. Words come from the two thresholds, so Settings changes them.
- **Size:** S to M. **Risk:** one more tap on every close (about 2 s); keep the first view's keyboard open and the check on one screen.

### P2. Make the handover two-sided (M)
- **Sees and does:** the cashier taps Hand over; it becomes "Handover waiting for Daniel: $995.50". Daniel's Cash Handling shows it at the top as "Maya says she handed you $995.50. **How much did you count?**" with an empty box (not pre-filled). Equal: settled. Different: it books what he counted and shows the gap as "$4 short" on both screens. His own "$0.00 in your hands" card goes (he has none).
- **Why:** now the cashier alone says it happened; the manager's side is a rubber stamp. The owner's reason for this screen is to know where cash is.
- **Needs:** a new status on handovers ("proposed"), and an update grant for it (the R7 list). A manager-only "Receive" that takes the counted amount keeps working as today for cash left unrecorded.
- **Size:** M. **Risk:** a cashier leaving without the manager there: keep today's one-sided entry as a fallback ("Manager not here: record it now") so cash is never stuck.

### P3. Schedule: copy last week, pick times, check them (M)
- **Sees and does:** a button "Copy last week" on an empty week (shows shifts to confirm, then saves in one call); times become two time pickers (as "Correct this day" already uses) with 4 quick choices; a till word on the cell ("cstore 9 to 5"); Save with no times is refused ("Pick a start and an end, or Cancel shift"). A future shift gets **Give this shift to…** like today's.
- **Why:** 90 actions drops to about 20 for a normal week; the free-text times and the false "Saved" can corrupt what My Pay later uses.
- **Needs:** a bulk schedule call (new, owned by the Operations app); the till on the shift would be a new column. The rest is the page.
- **Size:** M (L with the till). **Risk:** copy-week must not overwrite days that already hold a record.

### P4. A "Fix my close" door in the places people are (S to M)
- After saving, the cashier's Recent shifts row for a variance opens a small sheet: what you entered, and **Ask for a fix** (a one-line note kept in the audit log; the manager sees "1 close to check" on his My Shift). Manager: that item opens the existing Correct this till sheet directly. 
- **Needs:** a note column or an audit-only entry; no new money path. **Risk:** nobody answers requests; keep it a visible count, not a chat.

### P5. One "My pay" answer (S)
- Add a line at the top of My Pay: "Last paid: Dec 10, $120.00 by e-transfer" and, under it, the owed total. Move the History rows to plain words: "Dec 2 to Dec 8: 7 shifts, $893.20" instead of IDs.
- **Needs:** one read already behind History; reformatting only. **Risk:** low.

## 4. Quick wins (each under a day)
- Float box on Open: prefill the expected value (editable), not a grey placeholder.
- Save with blank times: refuse it; never say "Saved" when nothing was saved or a shift was cancelled.
- Validate times to HH:MM (24 h) and show them back the same way.
- Wrong PIN: "Wrong PIN" (one word, not "code"); on the 4th try say "1 try left"; on lock-out say "Ask Daniel or Priya: Staff, Let them sign in".
- Keep the variance toast (or the pill) up until tapped for a short; do not let a later toast replace it.
- Raw ISO dates ("2026-12-07") to "Mon Dec 7" on Cash Handling, My Shift and Sales.
- "Cash in your hands" on My Shift: add "oldest 4 days ago" in an amber word when stale (the stale-days setting exists).
- Replace "Status: in_progress" with "In progress"; drop "use admin tools" when "Correct this day" is shown.
- Schedule: tint the signed-in person's own row.
- Today's hours: "13h 05m" everywhere, not "13.09h" in some and "Running: 13h 04m" in others.
- My Shift for a till held by someone else: if you are a manager, put "Close for Jordan Reyes" first (it is, good); for a cashier, say "Ask Maya or a manager to close it".

## 5. Take away or hide
- Manager's Cash Handling: the "Cash in your hands $0.00" card when it is zero.
- More drawer for a manager: "Staff: Add people, PINs, roles, pay rates". A manager sees no pay, so "pay rates" is wrong for him.
- Handover "Handed to" list: show only people allowed to receive (cash manager first, admin), not every cashier.
- Cashier: "Sales" and the trend page are not theirs; for a manager they are the only door to correct a till, which is why that button should also live on the Cash Handling and My Shift cards.
- "Misc sales" folded away is fine; keep it.

## 6. Not sure (answers in a word help)
1. Does WhatsApp send in the live store? If yes, does anyone but the owner receive the close message (a manager)?
2. Is a close short by more than a few dollars ever taken out of pay? If yes, the check step must say so; if no, say "nothing happens to your pay".
3. Should a handover need the manager's count, or is the cashier's word enough on busy nights?
4. When Daniel is the one holding cash, who receives it?
5. Do cashiers share phones (kiosk) or each have their own? It changes whether the lock-out for a new phone matters.
6. Do you want a cashier to see the other cashiers' rows on Schedule?
7. Should a cashier see their own next shift on My Shift (not just on Schedule)?

---

> Reviewer 5's (the owner's money screens) notes of Dec 11, 2026, written against commit 41e70e4 on an invented store. The screenshot files they cite (`N-shots/...`) were not kept; only the mock-ups were.
> The handover plan is the working document: where it and these notes differ, the plan was checked against the code.

# Review 5: the owner's money screens

Reviewed: More → Sales, Reconcile, Payroll, Commissions, Commission Rules, History, Cash Handling, the three CSV downloads, and the two no-login pages. Used at 390 wide as admin (Priya), manager (Daniel) and employee (Maya); 320 wide for the main screens (no sideways scroll anywhere). No console errors. Pictures are in `ux-review/5-shots/`.

## 1. In three lines
1. The owner signs in to **My Shift** (a till screen). Nothing says what needs them. To learn "what is wrong today" takes **five screens and about nine taps**, and no menu item carries a badge or a number.
2. Every money screen is a **list of everything**, not an answer: Payroll is oldest-first with no week, Reconcile is 60 shifts in one flat list with the bad days buried, Commissions has no week label on what you approve, Sales has no "this month vs last month".
3. The no-login pages are useful for a partner, but the 7-day page **names each person and how much cash they hold**, and the sales page is two screens of chart before the answer.

## 2. The jobs, as they went

| Job | Role | Taps / screens | Where it went wrong |
|---|---|---|---|
| 1. Monday: what needs me | admin | Till open: 0 (it is the home screen, if you read it). Unpaid: More → Payroll (2). Not reconciled: More → Reconcile → open History → scroll (4+). Cash: More → Cash Handling (2). Bonuses: More → Commissions (2). **5 screens, ~10 taps.** | Nothing is flagged. `admin-more.png` shows 14 plain rows, no counts. Reconcile opens on "Not reconciled yet today" and a collapsed history (`admin-recon.png`). |
| 2a. Pay everyone for last week | admin | Per person: More → Payroll once, then Pay Shifts → Pay Full → "Pay $1,456.40" = **3 taps each**, plus Pay Bonus separately (another 3). For three people with bonuses: about 20 taps. | The sheet lists days oldest first (`admin-paysheet.png`), good. But there is no "last week": it pays everything unpaid back to Nov 30. Method starts on **Cash**, while this store's history is e-Transfer; easy to confirm the wrong method. Shifts and bonuses are two separate payments, so one person gets two rows in History. |
| 2b. Undo a payment by mistake | admin | More → History → find the row → Undo → type a reason (3 to 300 characters) → Undo = 4 taps and typing. | The wording is clear (`admin-undo-dialog.png`). But History rows say only "Dec 10 · cash · 10 items": no week, no days, no way to tell which of four Maya rows is the mistake without opening "Show items". After a pay, nothing links to the row you just made. |
| 3. Yesterday did not reconcile: why | admin | More → Reconcile → History (60 SHIFTS) → scroll. | `admin-recon-history.png`: each shift is a 7-line card, two per day, 60 in a row. The only "investigate" days (Dec 1, 2, 3) are 8 to 10 cards down; a day is not marked as a day. The cstore card says "OK" while its cashier line says "Sam Patel -$32.90 investigate" (Dec 3): a person reads the big OK and stops. "Reconcile today" gave only a short-lived toast, "Nothing to reconcile yet" (the till was open), and the screen kept saying "Not reconciled yet today" (`admin-recon-today2.png`). Fixing is not on this screen: it needs Sales → tap the day → "Correct this till". |
| 4. Is this month better than last, per till | admin | Sales: Cstore toggle, two date fields, Apply, read; repeat for the other month, other till. About 12 taps and a calculator. | `admin-sales.png`: it opens on 60 days. The Trend card compares with "the previous window of the same length" (shown as "2026-08-13 → 2026-10-11 window"), so a month is only compared with last month if the dates are typed exactly. Day-of-week bars and "part of month" answer questions the owner did not ask. |
| 5. Approve last week's commissions | admin | More → Commissions → 7 cards → Approve → confirm sheet, **2 taps per card = 14 taps**. | `admin-commissions.png`: the proposed cards show no week (only the past runs do). Each card says "cstore sales of $8,017.21 over $6,000 @ 3%" which is understandable, but the $8,017 is not tappable: you cannot see which days made it. "Cancel" on a card means reject, but looks like "close". No "Approve all" for the 6 that are routine. |
| 6. Download the books | admin | Pay file: History → button → Download (3). Sales file: Sales → scroll to foot of the filters card → button → Download (4). Books file: Receipts → a business → "On the books" → button. Each worked and the files looked right (`admin-export-pay.png`). | Three files, three screens, three places, none of them the Reports screen the bookkeeper would look for. The books file lives under Receipts, the screen the owner called not useful. |
| 7. Open the report link, no login | none | Settings → "Make a new report link" → confirm → links appear **lower down the Settings page** after the sheet closes (`admin-reportlink-made.png`); the toast says made, but you must scroll to find the links; shown once. | Sales page (`public-sales.png`): 59 bars with every date, then the answers. The 7-day page (`public-recon.png`): see below. |

## 3. Proposals, best first

### P1. A "Today" screen for the owner and manager (BUILD THIS FIRST). Size M. Mock-ups: `5-shots/5-mockup-today-admin.png`, `5-shots/5-mockup-today-manager.png`.
**What they see.** Admin and manager (and payroll admin) open the app on **Today** instead of My Shift. Top: **Needs you**, one line per thing, red for "today", amber for "this week", each line leading to the screen that deals with it, with a number and a date:
- a till still open (since when, who) → My Shift/close;
- a day that did not reconcile and has not been looked at (date, till, who, how much) → that day on Reconcile;
- cash still with staff (people, oldest day, amount) → Cash Handling;
- commissions waiting (how many, which week, total) → Commissions;
- owed to staff (people, shifts, oldest day, total) → Payroll.
When there is nothing, one green line: "Nothing needs you."
Below: **How the store is doing**: a This week / This month switch; per till, the figure and the percent against the same days of the last week or month (not the last 60 days); yesterday's takings and whether every till matched; "Bought this month" per business (what the owner asked for, from Receipts, labelled as a pilot).
**Roles.** Admin and payroll admin: everything. Manager: only the till, the cash to receive, the sales per till and the matched check; no owed, no commissions, no purchases (`viewerCanSeePay`). Employee: no Today; the first tab stays My Shift. A "Today" tab name replaces "My Shift" only for these three roles, and the till card sits on it as a line, so a manager who also works a shift is not lost (ask the owner, section 6).
**Why for this store.** Two people decide here and both use a phone: the answer to "do I need to do anything" should cost zero taps; the money screens then become where you do it, not where you look.
**Needs underneath.** No new tables. Each line is computed from reads the page already calls (`rpcGetOwedSummary`, `rpcGetProposedBonuses`, `rpcGetCashOutstandingFor`, `rpcGetReconciliation`, `rpcGetOpenTillsToClose`, `rpcGetSalesDashboard`), so the first version can be built in `Index.html` alone, as a few parallel `cachedCall`s. Month-on-month needs one new read (a window compared to the same days of the previous window) or two calls to the existing dashboard; purchases need the Receipts total per business. If it is too slow, one new RPC that returns the five counts.
**Risks.** The round-trip test pins statements per call, so do not add work to the sign-in call; load Today after sign-in, each line on its own so one failure does not blank the page. A red line that is wrong teaches the owner to ignore it: only show "did not reconcile" for days not yet looked at.

### P2. Reconcile: show days, problems first. Size S to M.
Open on **Needs a look (n)**: one line per bad day, e.g. "Dec 3 · cstore · Sam Patel −$32.90 · investigate" → tap for the card and the fix. Below: "All other days OK (57)" collapsed, one line each. The till row should never say OK while a cashier on it says investigate: the till status line should show the worst. Add "Correct this till" on the card so the fix is one tap away, not a trip through Sales. Needs: nothing new (the data is in `rpcGetReconciliation`).

### P3. Commissions: name the week and approve in one go. Size S.
Put "Week Nov 30 – Dec 6" over the proposed list. Add "Approve all 7 · $360.73" with one confirm sheet that lists them (names and amounts) and keep the single Approve for exceptions; rename the card's "Cancel" to "Reject". Make the "$8,017.21" a tap that shows the days. Needs: approve-all is a loop of the existing approve call (check the audit still records each one).

### P4. Payroll: pay a week, one person, one tap. Size M.
Pay sheet: a **Week** choice ("Nov 30 – Dec 6" default last full week, "Everything owed") with a total that updates, and one **"Pay shifts and bonuses"** option that makes one payment for both. Method remembers the last one used. Needs: payments already take a list of items; the engine's "oldest first" rule stays. Risk: money: needs the review a money change gets, and the undo must still undo it whole.

### P5. Sales: "This month vs last month" first. Size S.
Replace the first card with: This week / This month / Last 60 days, per till, against the same days earlier. Keep the day bars and day-of-week below for the curious, collapsed. Needs: nothing for the week, a small new read for "same days last month".

### P6. One "Downloads" place. Size S.
A **Reports** row in More (admin, payroll admin) with the three files together and "Last month" as a one-tap range. The buttons on the old screens can stay. Needs nothing underneath.

## 4. Quick wins (each under a day)
- After "Make a new report link", scroll to the new links and say so in the toast ("links are above/below"); better, show them in the sheet itself.
- Payroll pay sheet: start the method on the one used last time, not "Cash".
- Reconcile: keep a visible line after "Reconcile today" when a till is open ("Cstore is still open, nothing to check yet") instead of a toast that disappears.
- Put a count on the More tab and on the Payroll, Commissions, Cash rows ("7", "$4,942").
- History: show the days a payment covered ("Nov 30 – Dec 6") instead of "10 items", and sort undone rows apart.
- Public 7-day page: the lotto bar chart is cut at the right edge at 390 (`public-recon.png`, the last bar shows "$").
- Public sales page: put the totals and the trend before the 59-bar chart; the chart's labels are 59 dates.
- Public 7-day page says "all matched" while a day inside the window may carry a minor; say how many minor.
- Sales: rename "window" in "vs … in the 2026-08-13 → 2026-10-11 window" to "the 59 days before" and write dates as "Aug 13 – Oct 11".

## 5. Take away or hide
- **No-login 7-day page:** remove people's names and their cash balances ("Sam Patel $1,615.97", "Jordan Reyes → Daniel Okafor $3,122.10"). Anyone holding the link learns who carries cash, how much and when. Show "3 people · $4,627 not yet handed over" only. Also the handover lines and cashier names in the reconcile rows.
- **Cash Handling "Cash in your hands $0.00"** is the biggest card on the screen for the owner when it is zero; show it only when there is something to receive.
- **Reconcile:** "Check WhatsApp setup" and "Run again for a past day" are admin tools; put them under a small "Tools" fold so the first screen is the answer.
- **Sales for the owner:** "By part of month" and "By day of week" below a fold (a store of this size reads them once).
- **Commission Rules** (`admin-rules.png`) is fine: three rules, clear words, nothing to remove.
- A manager still reaches Payroll and Commissions screens by the page's own switch and is refused with "You are not allowed to do that" (the drawer hides them). It is safe, but a manager who gets there should see the Today screen instead of a warning.

## 6. Not sure (answer in a word)
1. Does the owner also work cash shifts, so Today must still hold the till card? (yes / no)
2. Is last week Monday to Sunday the unit you pay and approve by? (yes / no)
3. Do you pay shifts and bonuses on the same day, in the same transfer? (yes / no)
4. Is e-Transfer your normal way to pay? (yes / no)
5. May the 7-day page show names of people who hold cash? (yes / no) If a partner needs it, it should go behind the sign-in.
6. Should purchases appear on Today at all before the pilot ends in January? (yes / no)
7. Does the bookkeeper want one file a month, or one per business? (one / per business)
8. Is "this month" calendar month, or the last 30 days? (calendar / 30 days)

---

> Reviewer 6's (finding your way) notes of Dec 11, 2026, written against commit 41e70e4 on an invented store. The screenshot files they cite (`N-shots/...`) were not kept; only the mock-ups were.
> The handover plan is the working document: where it and these notes differ, the plan was checked against the code.

# Reviewer 6: finding your way (navigation, words, consistency)

Used at 390 × 844, 320 × 568 and in landscape, as employee (Maya Chen), manager (Daniel Okafor) and admin (Priya Nair), on commit 41e70e4 with the fictional fixture. I also added five people (one with a 40-letter name) to get to ten. Screenshots are in `6-shots/`; mock-ups are in `6-shots/mockups/`.

## 1. In three lines

- The owner gets a cashier's app. Her first screen is two tills, two of her four tabs (My Shift, My Pay at $0.00/hr) are no use to her, and her own questions sit at the bottom of long screens behind a 14-item More list in no order.
- The names are the builders' words, not hers: Reconcile, History, Businesses, Costs, Assistants, Audit log. One store has five names (CSTORE, Cstore, cstore, "company", the legal name). On one screen, one date is written three ways.
- You can't find your way back. The browser's Back button leaves the app from any screen. A reload always drops you on My Shift. "← More" always goes to More, even when you came from My Shift.

## 2. The jobs, as they went

Taps are counted from the first screen after sign-in. Typing isn't counted.

| Job | Role | Taps / screens | Where it went wrong (shot) |
|---|---|---|---|
| Open a till | employee | 2 / 1 sheet | Fine. In landscape the bottom bar takes a third of the height (`landscape-employee-first.png`) |
| Close my till | employee | 2 + form | Fine to reach |
| Hand my cash over | employee | 3 / 2 | "Hand over ›" opens Cash Handling, whose back link says "← More", not My Shift (`job-emp-handover.png`). Same screen shows dates as 2026-12-07 |
| See my week | employee | 1 | Fine. In the shift sheet times are "24-hour format", but everywhere else they're 8:02 AM (`job-sched-tap-cell.png`) |
| Add a receipt | employee | 5 / 2 | Under More → Receipts, below a paragraph. After sending, the same file shows "added 2026-12-10 21:14" and "Dec 10, 09:14 p.m." (`job-emp-receipt-sent.png`) |
| Close a till for someone | manager | 1 + form | Fine |
| Take cash from a cashier | manager | 4 / 3 | He taps **Receive** and the sheet is titled **Hand over cash**. The date field shows 12/10/2026 above lines dated 2026-12-07 (`job-mgr-receive-sheet.png`) |
| Change a shift | manager | 2 + sheet | Fine. With ten people, names break mid-word: "Malhotr/a", "Konsta/ntinopo" (`schedule-ten-people.png`) |
| Add a cashier | manager | 4 + form | Fine |
| Yesterday's takings | manager/admin | 3 + 3 screens of scrolling | Sales opens on a 59-day trend. Yesterday is the last bar of a chart about 2,700 px down |
| Pay a person | admin | 4 | Payroll opens with the admin herself on top: "$0.00/hr · All settled" (`offline-payroll.png`) |
| Did the cash match yesterday | admin | 3 | Reconcile says "Not reconciled yet today", and the answer is inside a closed "History (60 shifts)" (`slow-recon-3s.png`, `admin-recon-history-open.png`) |
| Change the cstore float | admin | 4 | Found. The setting shows its code name (cstore_default_opening_float) under the sentence |
| What each store bought | admin | 3 + scroll past 6 headings | The drawer says Receipts is to "Add a photo or PDF". The list is "On the books", under five empty headings, and you have to pick a business (`admin-d-receipts.png`, `job-admin-oldlist-open.png`) |
| Make the report link | admin | 4 + 6.4 screens of scrolling | Settings → group 9 of 11, at 4,485 px (`job-admin-reportlink-found.png`). The owner already failed this one |

**The cold-start test.** I picked ten things an owner who has never seen the app might be told to find, and judged each by the labels alone:

| Task | Found alone? |
|---|---|
| Where to see what each store bought | **No.** Nothing in the list says "purchases" |
| Make the report link | **No.** It's in Settings, near the bottom |
| Yesterday's takings per store | Partly: she'd find Sales but not the day |
| Pay Maya | Yes |
| Did the cash match yesterday | Partly: "Reconcile" means nothing to her, and its first line misleads |
| Who is holding cash | Yes (Cash Handling) |
| Fix a till close that was wrong | **No.** "Correct this till" is at the bottom of Sales |
| Add a cashier | Yes |
| Change the float | Yes |
| Undo a payment | Partly: "History · Payment records" is guessable but she'd try Payroll first |

That's four yes, three partly, three no. All three failures come from the same cause: the thing lives in a screen named after something else.

**Other checks:**
- Offline, a screen read before shows its old figures with no sign they're old (`offline-payroll.png`). A new screen says "Could not reach the server. Try again." Fine.
- On a slow line, the only sign of life is a thin bar at the top.
- At 320 wide nothing scrolls sideways.
- Sheets are good: Back closes a sheet, and typed text asks "Discard what you typed?" (`sheet-back-asks.png`). A reload loses the sheet without asking.
- Text: Settings is entirely 12–13 px, and Sales is mostly 12 px. Tap targets are 44 px or more.
- Colour is never the only signal: every badge also has a word.
- Shopping List, Suppliers and Product Master are already gone from every role's drawer here. Their loaders are still in the page and fail with "Something went wrong" if called (`dead-shopping.png`).

## 3. Proposals, best first

### P1 (BUILD FIRST): a More drawer grouped by job, with plain names, a back that goes where you came from, and Back/reload that keep your place
- **What she sees:** headed groups instead of one list:
  - Money: Sales, Daily check, Purchases, Supplier prices
  - Cash: Cash with staff
  - Pay: Commissions (with its rules), Payments made
  - People: Staff
  - Store setup: **Report link**, Settings, Company details, Who changed what, AI helpers

  Each row has a live one-liner where cheap ("$4,627.46 out with 3 people", "2 to check"). The employee sees 2 rows, the manager 5. Mock-ups: `mockups/more-admin.png`, `mockups/more-manager.png`, `mockups/more-employee.png`.
- **Also:** the back link names the screen you came from ("← Tills"). The phone's Back button walks the same path instead of leaving the app. A reload reopens the screen you were on.
- **Why it's better here:** two of the owner's three failed finds (report link, purchases) become one tap from More. Nothing in the drawer is named after how it's built.
- **Underneath:** `MORE_ITEMS` gets a `group` and new labels. "Report link" opens Settings scrolled to that group. One `history.pushState` per `switchTab`, and the current tab in `sessionStorage`. No server change.
- **Size:** M.
- **Risks:** the parity and doc screenshots must be redone, and staff who learned the old names need a week. Keep "(was Reconcile)" under each new name for a month.

### P2: a "Today" first screen for the admin, and admin tabs Today · Schedule · Pay staff · More
- **What she sees:** yesterday's takings per store, each with "✓ cash matched" or the shortfall. What each store bought this week. A "Needs you" list: pay owed, commissions to approve, receipts to check, no backup yet. Under "Right now": tills (one line) and cash with staff. Every line taps through to its screen (`mockups/first-admin.png`).
- **The tabs:** My Shift and My Pay leave the admin's bar. Tills is one tap away from Today. Schedule stays, because she uses it.
- **Why:** it answers her questions without hunting. It's also where she asked purchases to be ("in the dashboard").
- **Underneath:** one new read that combines existing ones (yesterday's day summary, reconcile status, receipts on the books by business for the week, payroll total, proposed commissions count, last backup). Admin and payroll admin only.
- **Size:** M–L.
- **Risks:** one more call at sign-in, so keep it to one query round. Purchase totals stay "not complete" during the pilot, and the card must say so.

### P3: one way to write stores, dates, times and rates
- **Rules:**
  - Stores: **Cstore** and **Vape** everywhere. The legal name only on Company details. Never "company".
  - Dates: "Wed Dec 9". The year only when it isn't this year. Never 2026-12-09 on screen.
  - Times: "8:02 am", including the schedule sheet.
  - Rates: "$17.60/hr" (Staff says "/h" today).
  - Date fields: write the chosen day in words under the field, because the browser shows 12/10/2026.
- **Why:** on one sheet today, "12/10/2026" and "2026-12-07" both appear. 12/10 reads as October in Canada.
- **Underneath:** three client helpers (`storeName`, `dayLabel`, `timeLabel`) and a sweep of the call sites.
- **Size:** M.
- **Risks:** CSV exports must keep ISO dates, so change only what's on screen.

### P4: the manager's and employee's first screens carry their next step
- **Manager:** tills, then "To do today": collect cash (3 people, $4,627.46), who is in today, yesterday OK or not (`mockups/first-manager.png`).
- **Employee:** tills, cash with you, **your next shift**, and add a receipt (`mockups/first-employee.png`). History (payments received) moves into My Pay as a "Paid" section, so the employee's More shrinks to two rows.
- **Underneath:** reads that already exist (cash summary, schedule week, recon status).
- **Size:** M.

## 4. Quick wins (each under a day)
- The manager's **Receive** opens a sheet titled "Receive cash from Sam Patel", not "Hand over cash".
- Schedule names don't break mid-word. Use first name + initial when the column is narrow ("Dev M.").
- Hide the admin's own row in Payroll when she has no rate.
- Sign-in: "INPUT PIN" → "PIN". A till you may not open says "Not your till: ask a manager", not "Not authorized".
- Reconcile's first line shows yesterday's result, not "Not reconciled yet today". Its drawer line stops saying "vs Clover" while Clover is off.
- Commissions: drop "engine" and "Idempotent: … unless forced". Say "Work out last week's commissions (running it twice changes nothing)".
- Settings: hide the code names (cstore_default_opening_float) from the owner.
- A screen shown from memory while offline says "Offline: showing what was loaded at 9:14 pm".
- Drop the second page title under the header (Receipts, Settings, Staff, Costs, Businesses, Assistants, Audit log).
- Employee Cash Handling: hide the All / Cstore / Vape switch.
- My Pay's 70-word explainer goes behind a "How is my pay worked out?" link.
- Put space between ↻ and ⏻ in the header (they sit side by side, 44 px each). Signing out doesn't ask first.
- Remove the dead shopping, suppliers and products entries from `DRAWER_TABS` and the tab loaders.

## 5. Take away or hide
- **Admin:** My Pay and My Shift as bottom tabs (P2). Her own Payroll row. Assistants until they're switched on (it can live in Settings until then). Commission Rules as a separate item (merge into Commissions).
- **Manager:** Businesses. It's read-only legal names and HST numbers, which he never needs. History: one $120 payment doesn't need its own screen (move it into My Pay).
- **Employee:** History (into My Pay). The three empty headings on Receipts ("Waiting (0)", "Set aside (0)", "Emails checked (0)"): an employee only adds.
- **Everyone:** the paragraph under every screen title on Receipts, Costs and Businesses. One line is enough.

## 6. Not sure (answer in a word)
1. Do you ever open or close a till yourself? (If no, P2 stands as drawn.)
2. Should the manager see Sales totals and Supplier prices? (He sees both today.)
3. Do staff say "cstore", "store" or "convenience"?
4. Is the 12-hour clock (8:02 am) right for everyone, including the schedule?
5. Does anyone have the payroll admin role?
6. Should Purchases show the old spreadsheet list mixed in by date, or kept apart as now?

## Glossary: the names in the navigation

| Now | Plain word |
|---|---|
| My Shift | **Tills** |
| Schedule | Schedule (keep) |
| My Pay | My Pay (keep; gains "Paid") |
| More | More (keep) |
| Cash Handling | **Cash with staff** (employee: **Cash with me**) |
| History | **Payments made** (into My Pay for staff) |
| Sales | Sales (keep) |
| Reconcile | **Daily check** ("Did the cash match?") |
| Payroll | **Pay staff** |
| Commissions | Commissions (keep) |
| Commission Rules | inside Commissions |
| Settings | Settings, plus **Report link** as its own item |
| Staff | Staff (keep) |
| Assistants | **AI helpers** |
| Audit log | **Who changed what** |
| Receipts | **Purchases** (its button: "Add a receipt") |
| Businesses | **Company details** |
| Costs | **Supplier prices** |

Inside screens: "Old purchase list" → **Before Dec 10**. "On the books" → **Confirmed**. "Run engine" → **Work out commissions**. "Company is set by the toggle above" → **Store: choose above**.

**One word, two things:** "History" names both the pay list and the Reconcile list. "Hand over" is used for both giving and receiving cash. **One thing, many words:** the store is called till, business, company and its legal name.

