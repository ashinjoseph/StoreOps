# App shell and auth

> One page that signs a person in with a PIN, shows them the tabs their role
> allows, and talks to the server through a small, cached RPC layer.

| Sign in | The More drawer (admin) |
|---|---|
| ![Login: pick your name and enter your PIN](../images/login.png) | ![More drawer listing the role-gated screens](../images/more.png) |

## What it does

- **Sign in** with your name and a PIN (exactly 4 digits inside Apps Script; 4
  to 8 digits in the Operations app). The last name used is
  remembered on the device. After 5 wrong PINs in an hour, that name is locked
  for the rest of the hour (Apps Script). In the Operations app the lock lasts
  **a day** by default (`login_lockout_mins` 1440; card R5): it only holds back
  phones that have not signed in before, and its words say hours from an hour
  left (*Try again in about 23 hours, or ask a manager to let you sign in.*).
  A value stored in Settings still wins; the Settings screen warns while it is
  under 1440.
- **In the Operations app, a phone you have signed in on before is never
  locked out by someone else's wrong PINs** (it keeps a device token for you).
  A new phone meets three limits: 5 wrong tries for a name (then a day's lock), 20 an hour from
  one network, 200 in the whole store; each says so in words and ends "or
  ask a manager to let you sign in" (the Staff screen's **Let them sign in**).
  A wrong name, a wrong PIN, a switched-off person and a person with no PIN
  all get *Invalid name or code*
  ([ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md)).
- **Stay signed in** for a day of use. The session renews itself while you use
  the app, and a phone that discards the tab doesn't log you out.
- **Four tabs for everyone:** My Shift, Schedule, My Pay, More. The **More**
  drawer lists the screens you can use (`MORE_ITEMS` in `Index.html`). In the
  Operations app (Dec 12) it follows your ticks ([access](access.md)) and keeps
  only the everyday screens; the ones opened once in a while are one row,
  **Setup** ([ADR-0054](../adr/0054-setup-is-a-screen-of-its-own.md)):
  - **More, admin:** Cash Handling, Sales, Reconcile, Payroll, Commissions,
    Receipts, Costs, Check a price, Deliveries, Report link
    (opens Settings at the report link), Setup.
  - **Setup, admin:** Commission Rules, Settings, Staff, Assistants, Audit log,
    Businesses, Access. A manager's Setup holds Staff; a payroll admin's,
    Commission Rules. The Setup row shows only if something is in it (an
    employee has none: Cash Handling, Receipts; My deliveries went on Dec 15, ADR-0056).
  - **History** (payment records) opens from the foot of **My Pay**;
    **Commission Rules** also from the top of Commissions; **Businesses**
    follows the "edit the businesses" tick.
  - **Back** from a Setup screen returns to Setup, from History to My Pay.
  - Shopping List, Suppliers and Product Master are not moved (the build
    leaves them out).
  Inside Apps Script the drawer is as it was: an employee sees Shopping List,
  Suppliers, Product Master, Cash Handling and History, and a manager also
  Sales, Reconcile and Commissions.
- **Refresh** (↻) reloads the current screen; **⏻** signs out and clears the
  device. In the Operations app the sign-in page shows **at once** and the
  server is told afterwards (card R8).
- **A tap is seen at once** (Operations app only, card R8): everything the
  finger can press dims the moment it lands; a call that has waited more than
  150 ms shows one thin line at the top of the page; the same write is never
  sent twice while the first is on its way.

## How it works

```mermaid
flowchart TD
    open(["Open the deployment URL"]) --> doget["doGet → Index.html"]
    doget --> tok{"token in<br/>localStorage?"}
    tok -- no --> login["Login screen<br/>rpcGetActiveStaffForLogin"]
    login --> rpclogin["rpcLogin(name, pin)"] --> store["save token"]
    tok -- yes --> boot
    store --> boot["rpcGetBootstrap<br/>me + shift state in one call"]
    boot --> ok{"NOT_LOGGED_IN?"}
    ok -- yes --> login
    ok -- no --> app["Render My Shift<br/>set role visibility"]
    app --> pre["prefetchTabs (1.2 s later)<br/>warm the caches for likely tabs"]
```

**The RPC layer** is two functions in `Index.html`:

- `call(method, ...args)` wraps `google.script.run` in a Promise. Any
  successful **write** clears the read cache, so the next screen can't show
  stale data.
- `cachedCall(method, args, ttl)` serves reads from a short-lived in-memory
  cache with three lifetimes (60 s live, 5 min semi, 30 min reference). It also
  **de-duplicates in-flight calls**, so a prefetch racing a tap makes one
  request, not two.

Any RPC that throws `NOT_LOGGED_IN` sends the user back to the login screen.
Other errors, `FORBIDDEN` included, show in place of the screen or as a toast.

**What the person sees while a call waits** (Operations app, card R8,
[ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md)) is
done in `ops/public/transport.js`, which Apps Script never loads, so `call()` is
byte for byte what it was there:

- **The line.** Every call in flight is counted; the first to wait past 150 ms
  switches on `#opsProgress` (a 3-pixel line under the status bar, styled by
  the page under `html.ops-app`), and it goes when the last one ends, whether
  by an answer, an error, a sign-out or after 90 s with no answer.
- **One write, once.** A write (anything that is not `rpcGet…`) with the same
  name and arguments as one already on its way joins it and gets its answer;
  once it has finished the same write can be made again.
- **Not for the next person.** The page changes `window.STOREOPS_SESSION` in
  `enterApp` and `leaveApp`; a call remembers the value it was sent under, and
  an answer that arrives under another value is dropped without a word (so
  no "Session expired" toast over the sign-in page of someone who just signed
  out, and nothing of one person drawn for the next). The same person signing
  back in over a sheet is not a change.
- **Sign-out** (`$('logoutBtn')`) hides any toast, shows the sign-in page, and
  only then calls `rpcLogout` with the old token; a failure of that call is not
  shown, and a second tap finds nobody signed in.

**The server side** of every request is the same three lines: validate the
token, require a role, call the module with `actorId = session.staffId`. See
[security](../architecture/security.md) for sessions, lockout and the role
table.

## Data

| Store | Holds |
|---|---|
| `staff` | names, PINs, roles, active flag |
| Script properties | `session:<token>`, `loginFails:<name>` |
| `audit_log` | `login.success`, `login.fail` (with reason), `login.logout` |
| Browser `localStorage` | `storeops_token`, `storeops_last_name`; in the Operations app also `storeops_devices` (one device token per name; kept on sign-out) |
| `ops.login_failures`, `ops.signin_refusals` (Operations app) | refused sign-ins per name; per address (keyed hash), overall and per known phone; 24 hours (a name's rows for the whole lock when Settings makes it longer) |
| `ops.device_tokens`, `ops.signin_passes` (Operations app) | SHA-256 of each known phone's token; one-time passes from "Let them sign in" |

## Rules it must not break

- **The role comes from the server session**, never from the client
  ([ADR-0002](../adr/0002-pin-login-with-server-side-sessions.md)).
- **Wrong name and wrong PIN get the same answer**, so the login can't be used
  to discover names. In the Operations app so do a switched-off person and a
  person with no PIN, at the same cost (one PIN hash each), counted the same
  way; only the right PIN of a switched-off account is told so.
- **A stranger cannot lock a person out of a phone they have used**: a valid
  device token for the name typed is counted on its own and never stopped by
  the name, address or overall limit
  ([ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md)).
- **A name's lock lasts exactly its length** (Operations app): a day by
  default, ending at 1440 minutes from the first refusal, not a minute before;
  housekeeping never removes a name's rows while its lock holds.
- **The audit log never holds a typed name** of a refused sign-in, and an
  address is never stored in clear.
- **The page inside Apps Script is unchanged:** it sends `rpcLogin(name,
  pin)` and stores what it always stored; only the Operations page sends the
  device token.
- **Writes invalidate reads.** A cached read must never outlive a write the
  same person just made.
- **Hidden isn't enforced.** The drawer hides what a role can't use; the
  `Auth.require` in each RPC is what actually stops it.
- **A failed call is never shown as a code** (Operations app). `call` hands
  every failure to `failedCall_`: NETWORK_ERROR, SERVER_ERROR, FORBIDDEN and any
  other code become plain words; an ended session sends the person to the
  sign-in page, except during a write from an open sheet, where the sign-in form
  opens over the sheet and the same call is sent again for the same person (a
  different person is signed in as themselves and told what was discarded).
  Apps Script's `call` is unchanged: its transport has no NETWORK_ERROR and its
  codes were not proven the same.
- **A tap is answered before the server is** (Operations app, card R8). Every
  tappable thing has a pressed state (`:active`: opacity and brightness only,
  so nothing moves) under `html.ops-app`; a new kind of tappable thing joins the
  list in that block (a test reads the page's own `cursor: pointer` classes). iOS
  WebKit paints `:active` on a plain element only while a touch listener exists
  above it: the page adds one passive `touchstart` listener for the Operations app.
  A toast goes at the first touch (`pointerdown`), except on its Undo button.
  Nothing of this runs inside Apps Script: the CSS is under `html.ops-app`, the
  transport is not loaded, and the page's `call`, sign-out, `leaveApp`,
  `enterApp` and `toast` are held byte for byte by hash.
- **A form is not lost by a stray tap, and its buttons stay in reach** (Operations
  app, card S3). A tap on the backdrop, the ✕, a Cancel or Close button, Escape or
  the phone's Back asks "Discard what you typed?" (**Keep editing**, the default, or
  **Discard**) when any input, select, textarea or checkbox of the sheet differs from
  what the sheet opened with; a sheet nobody typed in closes at once, and a save
  closes without asking because the sheet's own code calls `closeSheet()`, which
  never asks. The check is one general function (`sheetChanged_`) beside
  `openSheet`/`closeSheet`; the sheet's author writes nothing for it.
  **No sheet ever takes the person out of the app** (card K8): at most one history
  entry belongs to the sheets, this page load's own (its state carries an id made at
  load); the next sheet reuses it, nothing is pushed while the page's own step back is
  on its way, and the page steps off it only when no sheet has been open for 300 ms,
  and only from that entry. Back with a sheet open closes it (or asks); with none open
  it leaves the app as before. No count of `history.back()` calls is kept
  ([ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md#changed-dec-11-one-sheet-entry-never-a-counted-step)).
  A sheet is a column (header, a body that scrolls, the action row that stays at the
  bottom above the home bar) on the dynamic viewport. Fields are 16 px or more and
  the viewport lets the person pinch-zoom; no text is under 12 px; every button is
  at least 44 x 44 and 8 px from the next. The PIN is not shown as it is typed (the
  sign-in page, the in-place sign-in, the Staff screen). All of it is CSS under
  `html.ops-app` or run-time code behind `isOpsApp_()`; Apps Script's `openSheet` and
  `closeSheet` are held byte for byte by a frozen copy.
  **What a sheet's author must know now:** (1) a successful save closes with
  `closeSheet()`, and `openSheet()` again for a result sheet; never call
  `requestCloseSheet_()` from a save. (2) Put the Save/Done buttons in `actionsHTML`,
  not at the end of `bodyHTML`: the action row is the part that stays; the body is
  what scrolls. (3) A Cancel or Close button is `<button class="sheet-cancel"
  onclick="closeSheet()">`: that exact attribute is what asks the question; a button
  that does something else has its own handler and class. (4) A field the sheet
  draws or sets itself as it opens (markup `value`, `onShown`, a body drawn again with
  the same ids) is what it opened with; what a person types is not, so never "reset"
  a field to clear it after open without `openSheet` again. (5) A new inline
  `font-size` under 12px, a new class with text under 12px (add it to the floor list in
  the S3 block, a test names it) and a button under 44px are caught by the suite;
  write new CSS under `html.ops-app`, or the suite fails. (6) To ask before an action
  (card S4), call `confirmSheet_({ title, facts, note, reason, action, danger, go, done,
  after })`, never `confirm(`: it draws the facts, the reason field (the server's rule,
  3 to 300 characters) and Cancel plus the action in its own words, keeps the action
  from being the default focus, sends one call for two taps, and closes with a toast.
  Inside Apps Script keep the old `confirm(` and add one line before it,
  `if (isOpsApp_()) return ask…_(…);` (`ui-confirm` checks the rest is the old code).
- **Days and money on the shared page** (Operations app): a day is shown as
  that day (`dayDate_`, never a time zone); "today" is Toronto's day
  (`todayMidnight`, `todayISO`); `money` prints thousands separators. Inside
  Apps Script each is exactly what it was.

## Code map

| What | Where |
|---|---|
| Server | `src/Auth.gs`: `login_`, `validate_`, `require_`, `logout_` · `src/Staff.gs`: `verifyLoginCode_` |
| RPC | `src/WebApp.gs`: `doGet`, `rpcGetActiveStaffForLogin`, `rpcLogin`, `rpcLogout`, `rpcGetMe`, `rpcGetBootstrap`, `_session` |
| UI | `src/Index.html`: `call`, `cachedCall`, `showLogin`, `enterApp`, `prefetchTabs`, `setupRoleVisibility`, `switchTab`, `handleRpcError`, `toast` · `opsSessionChanged_`, `hideToast_` and the `html.ops-app` pressed-look block (card R8) |
| Operations transport | `ops/public/transport.js`: the line, the one-write guard, the drop of an answer for someone who has left (card R8) |
| Timings | `ops/src/rpc/router.ts` (`Meter`, the `Server-Timing` header), `ops/src/index.ts` (`timed`), `ops/tools/staging.ts` (`timings`) |

## Tests

| Suite | Holds down |
|---|---|
| `rpc-guards` | no session gets nowhere; a role the client claims is ignored; per-RPC role checks for cash, products and imports |
| `routing` | what `doGet` serves for each `?v=` |
| `ui-login-pin` | the PIN lengths the page takes, in each app |
| `ui-signin-devices` | the Operations page sends and keeps the device token per name, never elsewhere; the Apps Script handler is the old one byte for byte; each refusal's words are shown |
| `ops/test/signin-limits.test.ts` | through the real router: each limit at its edge and its hour running out; a stranger locking a name while the known phone signs in; a new phone let in once by a manager; the device token's life; twelve at once; one answer (bytes and timing); the audit rows and their cap; a 5,000-character name; no address in clear |
| `ops/test/signin-lockout-day.test.ts` | card R5: the default lock is a day, through the real router: the words in hours then minutes, one minute before the day is up, at it, one minute after; housekeeping does not end it early; a known phone is never stopped; a stored 60 still wins; a stored 2880 lasts 2880; the Staff screen's "locked out" follows the default |
| `ops/test/auth-login.test.ts` | the port against the real `Auth.gs`, with card R1's differences stated once |
| `ui-errors` | a failed call is plain words; an expired session mid-close keeps the sheet's figures, and the same person signing in has the call sent again |
| `ui-taps` | card R8: the pressed look on every kind of tappable thing and only under `html.ops-app`; the line after 150 ms, counted, off after an answer, an error or a sign-out; two taps 50 ms apart on the till open, the till close, a handover and a payment send one request; sign-out at once, its failure not shown, a second tap sends nothing; an answer for someone who has left is dropped (the owner's "Session expired" toast over the sign-in page, reproduced first); a toast goes at the first touch; Apps Script's `call`, sign-out, `leaveApp`, `enterApp` and `toast` are the old code byte for byte |
| `ops/test/transport.test.ts` | the transport: what it posts and how an answer reaches a handler |
| `ops/test/rpc-round-trips.test.ts` | card R8: round trips to the database counted by a wrapper on the real client, for the fixed part of a call (3, it was 6) and the calls a phone makes most |
| `ops/test/server-timing.test.ts` | card R8: `Server-Timing` on every `/rpc` answer, in one shape, numbers only |
| `ops/test/staging-timings.test.ts` | card R8: the deploy's one timings line; never a token, a PIN or a name; a slow call is not a failure |
| `ops/test/page-cache.test.ts` | card R8: the app page is `no-cache` with its ETag (a 304 on a repeat open); anything without an ETag, and the public pages, stay `no-store` |
| `ops/test/staging-config.test.ts` | the staging Worker's bindings and buckets, and no placement in either environment (Dec 11; card R8 had placed it next to the database) |
| `ui-phone` | card S3: the card's CSS all under `html.ops-app` (sticky name column's cause, masked PIN, the sheet as a column with its buttons kept, 44 px, 16 px, 12 px floor list made from the page's own CSS); the discard question as sequences on a small sheet and on the real missed-shift and till-correction sheets (typed then backdrop / ✕ / Cancel / Escape / Back asks; Keep editing keeps; Discard closes; untouched closes at once; a save closes without asking; a body drawn again does not reset what the sheet opened with; a figure typed in the first 60 ms counts); the R3 in-place sign-in returns to the same values; the PIN fields and the viewport changed at run time in the Operations app only; Apps Script's `openSheet`/`closeSheet` byte for byte (frozen `_lib/sheet-before-s3.txt`) |
| `ui-sheet-history` | card K8: the page's real sheet code over a small browser history (entries, an index, `pushState` that truncates, a `back()` that lands later, its target taken when asked as Chromium does or when it lands as WebKit does, a step that never lands, a reload on a stale entry): every flow that closes a sheet and opens another (same tick, after a call, over an open sheet, a confirm sheet, closed twice, a failed call's handler, the in-place sign-in) never reaches the page before the app; once still, one Back leaves; Back with a sheet open closes it or asks; Apps Script adds no entry or listener |
| `ui-dates` | a day shown on the right day and "today" Toronto's, in four process time zones |
| `ui-money-format` | thousands separators in the Operations app; Apps Script's text unchanged |

## History

- **Dec 12, 2026: Setup** (the owner: "put certain things into a setup tab ... we don't need those tabs
  everyday"). In the Operations app More keeps the everyday screens and one Setup row holds the rest; Report
  link is its own row; History opens from My Pay; Commissions links to its rules; Deliveries stay (the owner).
  ADR-0054; `tests/suites/ui-setup.js`.
- **Dec 11, 2026 (card K8, a design reviewer, Dec 10):** in the Operations app a sheet
  never takes the person out of the app. On the Receipts screen, Keep the draft and Set
  aside went Back out of the app every time: a sheet closed and another opened in the
  same tick, the step back off the first sheet's history entry landed after the second
  pushed its own, and a later step went one entry too far. Now one entry, this page
  load's own, is kept under any open sheet and reused, and stepped off only when no
  sheet has been open for a moment; nothing is counted
  ([ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md#changed-dec-11-one-sheet-entry-never-a-counted-step)).
- **Dec 2026 (card K1):** the old app can be frozen after the move (`app_read_only`): every `rpc*` is listed once as a read or a write in `RPC_ACCESS_`, a write refuses first with one sentence, signing in and out still work and leave no audit row then, and every screen shows a read-only line ([read-only mode](read-only-mode.md), [ADR-0044](../adr/0044-the-old-app-is-frozen-by-one-setting.md)).

- **Dec 6, 2026 (card S4, review B5):** one confirm sheet, `confirmSheet_`, replaces
  every `confirm(` of the page in the Operations app (pay, undo, void, cancel, force
  re-run, deactivate, the shopping list) and asks before commission Approve; reasons
  where asked, one reason rule on the server
  ([ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md#changed-dec-6-one-confirm-sheet-one-reason-rule)).
- **Dec 6, 2026 (card S3, the mobile review, items B3 and B4):** in the Operations app the
  Schedule's name column stays beside the days while the grid scrolls (it never did:
  `position: sticky` is held inside the box of the element it sits in and the grid was
  only as wide as the screen), with an edge on the side that scrolls; the sign-in PIN
  is shown as discs; a sheet with something typed in it asks before a stray tap, Escape
  or Back closes it; a sheet's buttons stay at the bottom above the home bar on the
  dynamic viewport; the title wraps clear of the ✕; the viewport allows pinch-zoom and
  fields are 16 px; text is 12 px or more; buttons are 44 x 44 and 8 px apart
  ([ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md#changed-dec-6-forms-on-a-phone)).
- **Dec 11, 2026 (the owner): the app has an icon.** The browser tab, an
  iPhone's home screen and Android show the owner's icon. The files are in
  `ops/public` and the page build (`ops/tools/build-ui.mjs`) links them in the
  head of the Operations app's page only; inside Apps Script the page is
  unchanged (`tests/suites/ops-ui-build.js`).
- **Dec 11, 2026 (the owner: screens slow to load):** the Worker no longer
  has a placement hint and runs where the call arrives. With it, the owner's
  browser recorded calls held 12 to 81 seconds before the Worker in Seattle ran
  them, while the Worker's own work was about 100 ms
  ([the deploy guide](../guides/hosted-deploy.md#where-the-worker-runs)).
- **Dec 6, 2026 (card R8, the owner: taps are "glitchy"):** the Worker runs next
  to its database (`placement` `aws:us-west-2`); a call's fixed part is 3 round
  trips, not 6; every `/rpc` answer carries `Server-Timing` and the deploy prints
  one timings line; in the Operations app a tap is seen at once (pressed look,
  the line after 150 ms), the same write is sent once, sign-out is immediate and
  an answer for someone who has left is dropped (the "Session expired" toast over
  the sign-in page of someone who had just signed out is gone); the app page is
  revalidated, not downloaded, on a repeat open
  ([ADR-0040](../adr/0040-a-tap-is-answered-by-the-page-before-the-server.md)).
- **Dec 6, 2026 (card R5, the owner): in the Operations app the name's
  wrong-PIN lock lasts a day by default (`login_lockout_mins` 1440, was 60),
  said in hours; housekeeping keeps a name's rows for a lock longer than a day;
  the Settings screen warns while the stored value is under 1440
  ([ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md#changed-dec-6-the-owner)).
  The More drawer no longer offers Commissions to a manager there.
- **Dec 2026 (card R3, review items A5, A9, A10):** days are shown on the right
  day and "today" is Toronto's; money has thousands separators; a failed call
  is plain words and an expired session no longer loses a sheet's figures (all
  in the Operations app).
- **Dec 2026 (card R1):** in the Operations app, sign-in limits per address
  (20 an hour) and overall (200 an hour) beside the name's, known phones that
  a stranger cannot lock out, "Let them sign in" on the Staff screen, one
  answer for every refusal, no typed name in the audit log
  ([ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md)). Migration
  0021.
- **Dec 2026:** in the Operations app the sign-in page takes a PIN of 4 to 8
  digits, as its server and Staff screen do; inside Apps Script the page
  still asks for exactly four (`tests/suites/ui-login-pin.js`).
- **Nov 2026:** the Operations app gets calls and screens of its own
  ([ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)).
  A drawer entry marked `opsOnly` shows only there; inside Apps Script
  nothing changes.
- **Batch 6:** the token moves to `localStorage`, ending constant re-logins;
  the product catalogue is no longer loaded at login.
- **Batch 4:** the single-page web UI.
- **Batch 1:** auth, sessions, roles, audit log.
