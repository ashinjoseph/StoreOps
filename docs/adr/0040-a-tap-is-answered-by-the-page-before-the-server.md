# 0040. A tap is answered by the page before the server, and the Worker runs next to its database

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [app shell and sign-in](../components/app-shell-and-auth.md)

## Context

The owner tried the hosted app on an iPhone and said the functions were right
but taps were "glitchy": nothing happened, then it worked; signing out; a toast.
Three causes, found by measuring (card R8), not by reading:

- The Worker ran in the Cloudflare location nearest the person (Toronto) and
  the database is in Oregon. A call made six round trips before its own work
  (begin, settings, session, commit, begin, commit), then its own.
- The page gave no sign that a tap was taken: a pressed look was missing on most
  controls, and a slow call looked like a missed tap, so people tapped again.
- Sign-out waited for the server. A read started under the old session could be
  answered `NOT_LOGGED_IN` before the sign-out answer came back, and the page then
  said "Session expired" over the sign-in page of someone who had just left (seen in a
  browser with every call delayed; the second tap on sign-out was not a cause:
  `rpcLogout` answers success for any token).

Inside Apps Script the same page is live, and it must render and behave exactly as
it did.

## Decision

- **The Worker is placed next to the database** (`[placement] region = "aws:us-west-2"`,
  and again under `[env.staging.placement]`). The region is the database's: if the
  database moves, both lines change (a test pins both).
- **The session step of a call is one statement and needs no transaction.** The
  session row and the one setting it needs (`session_hours`) are read together; the
  renewal, when due, is one more statement that commits by itself, which is all the
  old transaction was there to keep. `resolveSession.withoutTransaction` carries it;
  a resolver without it is wrapped as before. Nothing is kept between requests: a role
  or a setting changes on the next call. A session call's fixed part went from 6
  round trips to 3.
- **Every `/rpc` answer carries `Server-Timing`** (`total`, `conn`, `db`, `q`: numbers
  only), and a `timings` step prints one line from the deploy so each deploy records
  what a call costs.
- **The three things a person sees live in the Operations transport, not in the
  page's `call()`**: the thin line while a call waits more than 150 ms, the same
  write (same name, same arguments) sent once while the first is on its way, and
  the silent drop of an answer sent under a person who is no longer signed in. The
  page tells the transport who is signed in by changing `window.STOREOPS_SESSION`
  (in `enterApp` and `leaveApp`). Apps Script never loads `transport.js`, so `call()` is
  byte for byte what it was, by construction; a test holds its hash.
- **Sign-out shows the sign-in page at once** and tells the server afterwards; a failure
  of that call is not shown. The pressed look is CSS under `html.ops-app` (opacity and
  brightness only, so nothing moves), with one passive touch listener because iOS
  WebKit paints `:active` on a plain element only when one exists.
- **The app page is `Cache-Control: no-cache`** when it has an ETag (it is a static
  asset: the ETag changes with every deploy), so a repeat open is a 304; a response with
  no ETag, and every public page, stays `no-store`.

## Consequences

- ✅ A tap is seen at once (pressed, then the line if the answer is slow), a double tap
  cannot book a till or a payment twice, and sign-out cannot be undone by a late answer.
- ✅ Apps Script is untouched: no new code runs there.
- ⚠️ A write joined to one in flight shares its answer: both handlers run their "it
  worked" steps (a second toast replaces the first; a refresh is asked twice). The
  buttons that start writes already disable themselves, so this is the second line of
  defence, not the first.
- ⚠️ An answer dropped for being from an earlier person never reaches its caller, so
  that caller's promise stays pending. The screens it belonged to are gone.
- ⚠️ The session step is no longer inside a begin/commit: a test pins that the renewal
  still stays when the call is then refused.

## Alternatives considered

- **`mode = "smart"` placement:** Cloudflare recommends the explicit region for a Worker
  that talks to one database in a known region.
- **Guarding in `call()`:** it would change the text Apps Script runs and need a
  hash-with-lines-removed check on a 30-line function; the transport is Operations-only.
- **Caching the session or the settings between requests:** a role change must take
  effect on the next call and a setting change at once.
- **Disabling every write button while pending:** the main ones already do; the audit
  found no button worth a change, and one guard in the transport covers the rest.
- **A full-screen spinner:** it would hide the screen the person is looking at.

## Changed (Dec 6): forms on a phone

Card S3, from the mobile review (measured at 320 and 390 wide). Same rule as the rest of this
record: the Operations app only; inside Apps Script the page renders and behaves as it did.

- **The Schedule's names stay.** The name cell was `position: sticky` already; it stayed only
  while the grid was as wide as the screen. A sticky element is held inside the box of the
  element it sits in, and the grid (a block-level grid) was 288 px wide with 618 px of columns
  running out of it. The grid is now `width: max(100%, 740px)`.
- **The PIN is masked, not typed as a password.** The sign-in and in-place sign-in fields are
  `type=text inputmode=numeric` with `-webkit-text-security: disc`, `autocomplete=off` and the
  opt-outs the password managers read (`data-lpignore`, `data-1p-ignore`, `data-bwignore`):
  iOS and Android bring up the number pad for `inputmode=numeric`, and a field that is not
  `type=password` is never offered to Keychain, Google Password Manager or a browser's "save
  password". Where the browser does not know the property (`CSS.supports` says so) the page sets
  `type=password` instead: it hides whatever else it does. Not run: iOS WebKit (not installed
  here), a phone, or a password manager. Reasoned from the standards; in Chromium the discs
  and the attributes were measured, the number pad and the (absent) save prompt were not. The Staff screen's PIN fields were
  `type=password` already.
- **A sheet asks before it throws away what was typed.** A tap on the backdrop, the ✕, a
  Cancel / Close button, Escape or the phone's Back asks "Discard what you typed?"; the values
  are compared with what each field opened with (one check, `sheetChanged_`, no per-sheet
  code). `closeSheet()` itself never asks, so a save, a result sheet and the sign-in of another
  person close as before. The sheet adds one history entry so Back closes the sheet, not the
  page.
- **A sheet is a column.** Header, a body that scrolls, an action row that stays at the bottom
  above the home bar, on `dvh` with a `vh` fallback; the title wraps clear of the ✕.
- **Zoom and size.** Fields are at least 16 px (iOS zooms the page on focus below that), the
  viewport tag is changed at run time to allow zoom (`opsViewport_`: the tag is shared with
  Apps Script, which keeps forbidding it), text is at least 12 px (a floor list the suite builds
  from the page's own CSS), and every button is at least 44 x 44 and 8 px from the next.

### Alternatives (this change)

- **`type=password` for the PIN:** fails closed, but a password manager may offer to save a
  PIN that opens a till; kept only as the fallback.
- **A scroll listener for the fading edge and a wrapper for the grid:** would change the
  grid's markup, which a frozen test holds in both apps; the CSS-only fade is on the body rows.
- **Per-sheet "dirty" flags:** dozens of sheets, each needing the same code; one comparison with
  what each field opened with covers them and the next one.

## Changed (Dec 6): one confirm sheet, one reason rule

Card S4, from the review of Dec 5 (item B5: UI finding 3, functional finding 10, mobile finding 12). Same rule as
the rest of this record: the Operations app only; inside Apps Script every `confirm(` of the page stays exactly as it
is (a frozen copy of the ten functions that hold one is compared byte for byte, and run there).

- **Every `confirm(` is one sheet in the Operations app.** Paying, undoing a payment and voiding a handover were one
  tap on the browser's own OK box, which on a phone cannot show what will happen; the newer screens already used a
  sheet with a reason. Now the 11 places that asked (pay shifts, pay a bonus, undo a payment, void a handover, cancel
  a scheduled shift, cancel a proposed commission, force a re-run, deactivate a commission rule, deactivate a
  product, clear and send the shopping list) and commission **Approve**, which did not ask, open `confirmSheet_`:
  a title that says the action, the facts in plain words (who, how much, which days or week, what it undoes), a
  reason field where one is asked, **Cancel** (*Keep it* where the action is itself a cancel) and the action in its
  own words (*Pay $240.00*, *Undo this payment*, *Void this handover*, *Approve $52.32*), never the default focus,
  red when it takes something back. Each site gained one line, `if (isOpsApp_()) return ask…_(…)`, before its
  `confirm(`; the sheet sends exactly the call the old code sent, plus the reason. A second tap does nothing while
  the call is on its way (the transport's one-write guard, above, would join it anyway). Then the sheet closes, a
  toast says what happened in the button's words, and the screen loads again as before.
- **A reason is asked** for undoing a payment, voiding a handover, cancelling a proposed commission, a forced re-run
  and deactivating a rule; not for paying (the sheet states the amount and the days: that is the confirmation) or
  approving. The page refuses a bad one at its field, in the server's words.
- **The server takes the reason without requiring it.** `rpcUndoPayment` (which already read a reason after the id),
  `rpcVoidCashHandover` and `rpcRunCommissionEngine` read it as one more argument after their own; `rpcCancelBonus`
  had a reason argument already (the old page sent *Cancelled from Commissions view*); `rpcUpdateCommissionRule` reads
  `reason` from its input object. Each checks a reason that is given and keeps it in the change's audit row
  (`after.reason`; an undo also on the payment's `void_reason`). None is refused for having no reason: the old app and
  the frozen contract send none, and the parity cases pass untouched. The page always sends one; the API accepts none
  until the old app is retired. `ops/contracts/rpc.json` is unchanged: the router has always passed extra arguments
  through, and the old app ignores them.
- **One reason checker**, `ops/src/lib/reason.ts`. The rule was written out eight times (the six the review counted:
  the till correction, the day correction, a past day's reconcile, the Staff screen, ending a till match, a receipt's
  confirm and void; and two more: setting a receipt original aside, withdrawing an assistant's key), some counting
  UTF-16 units and some code points, some refusing U+2028/U+2029 and some not. Now one function: text, no control
  character anywhere, direction marks dropped, trimmed, white space made single, 3 to 300 code points (an emoji is one
  character). Each caller passes its own words for a refusal, so no refusal's words changed; none of the eight is
  seen by a parity case, and their own tests pass unchanged. What the merge changed: a line break at the end of a
  reason is refused where some callers trimmed it away, a reason with an emoji is counted as a person counts it, and
  runs of spaces are stored single everywhere.

### Alternatives (this change)

- **Requiring the reason on the server now:** the parity case *rpcUndoPayment: a shift payment; owed goes back to
  exactly what it was* (and every other undo and void case) sends none and would fail; the old app cannot send one.
- **A second call to note the reason after the undo:** two calls, and a reason lost when the second fails; one more
  argument on the same call is written in the same transaction as the change.
- **A per-screen confirm for each place:** twelve copies of the same sheet; one function keeps the words, the focus
  and the double-tap guard the same everywhere.

## Changed (Dec 11): one sheet entry, never a counted step

A design reviewer found (Dec 10, Chromium, the live code) that on the Receipts screen **Keep the draft** and **Set
aside** took the browser out of the app, every time. The Dec 6 change pushed an entry when a sheet opened and stepped
back with `history.back()` the moment it closed, keeping a count of its own steps to ignore their `popstate`. A step
back lands later. When the next sheet opened in the same tick (the receipt sheet's *Enter the figures by hand*, the
review's *Set aside*), its entry was pushed before the step landed; Chromium had taken the step's target from the
entry it knew when the step was asked, so it landed on the app's own entry, the count was used up, and the page
believed the new sheet still had its entry. Closing that sheet stepped back once more: off the app, onto the page
before it (a `historyDifferentDocument` navigation in the reviewer's trace).

**Decision.** At most one history entry belongs to the sheets, and it is this page load's own: its state carries an
id made when the page loads. A sheet that opens while the page is on that entry reuses it; no entry is pushed while
the page's own step back is on its way (the sheet gets its entry when the step lands). The page steps off the entry
only when no sheet has been open for 300 ms, and only from that entry. A `popstate` while the page's own step is on
its way is that step; any other `popstate` that leaves the entry with a sheet open is Back, which closes the sheet or
asks, as before. Nothing counts steps. A page shown again from the back-forward cache drops the "on its way" mark
(no step of its own can still be pending there). Operations app only; Apps Script's `openSheet` and `closeSheet` are
the old code byte for byte, and its page adds no history listener.

**Why it cannot leave the app (to check against the HTML history rules).** The page calls `history.back()` in one
place, and only when (a) `history.state` is this load's own sheet entry, which the page pushed with `pushState` from
an entry of the same document (a push truncates what is ahead, and nothing is pushed from the sheet entry itself, so
the entry just before it is always this document's); (b) no step of its own is on its way; (c) no sheet is open.
Between that call and its landing the page pushes nothing, so the list of entries is the same when the step is asked
and when it lands: a target taken at either time (Chromium takes it when asked; WebKit's scheduled history
navigation and the standard's traversal queue take it when it runs) is the entry just before the sheet entry, a
same-document entry of the app. The page never pushes while it is not on the app's document, and a reload makes a
new id, so an entry left by an earlier load is never taken for this one's: the page never steps from it.
What remains is the person's own Back: a Back pressed in the 300 ms after a sheet closed is a Back with no sheet
open, and where it crosses the page's step it can leave the app, which is what that Back does anyway.

**What a person notices.** Back with a sheet open closes it (or asks); Back with no sheet open, once the sheet has
been closed for a moment, leaves the app as it always did, with no extra press. Back pressed within 300 ms of a
sheet closing either leaves the app or needs one more press. After a reload made while a sheet was open, the
earlier load's entry stays in the history: the first Back with no sheet open goes to it (the app loads again)
rather than out of the app; the page cannot remove an entry, only step off it, and stepping across documents would
reload the app by itself. Back between screens (with no sheet open) is unchanged and is a later card's.

### Alternatives (this change)

- **Keep the count and fix its timing:** the count of steps on their way is only right if every engine fires one
  `popstate` per step, in order, and never cancels one; Chromium and WebKit already differ on where a step lands when
  a push comes between. Reading `history.state` needs no count.
- **Never step back (leave the entry and make it harmless):** safe, but every sheet would cost an extra Back press
  to leave the app afterwards; stepping off after a quiet moment gives that press back without risk.
- **`history.go(-n)` to the app's entry, or `replaceState` instead of a push:** the first is a counted step again;
  the second gives Back nothing to close the sheet with.

## Changed (Dec 11): no placement

The first bullet of the decision is reversed: `ops/wrangler.toml` switches
placement off in both environments (`mode = "off"`; leaving the lines out was
not enough, the first deploy without them still ran in Seattle), and the
Worker runs where the call arrives (Toronto). On Dec 11 the owner reported screens slow to load; a
recording from their browser showed calls held 12 to 81 seconds before the
placed Worker (`cf-placement: remote-SEA`) ran them, while the Worker's own
`Server-Timing` was about 100 ms and its `Date` header was as late as the
wait. Calls sent while one was held came back together. The hand-off from
the location a call arrives at to the placed Worker is the only step between
the two, so it is removed. `test/staging-config.test.ts` now fails if a
placement comes back.

What it costs: each of a call's queries crosses to the database in Oregon and
back (about 60 to 70 ms), so a call takes roughly 0.4 to 0.8 s instead of 0.1
to 0.3 s. That is an estimate from the number of queries, not a measurement.
The other parts of this decision (fewer round trips, the tap seen at once)
stand and matter more now.

### Alternatives (this change)

- **Keep placement and wait for Cloudflare.** Rejected for now: staff are
  using the app, and a stall of a minute is worse than a steady half-second.
  The request IDs can still go to Cloudflare support.
- **`mode = "smart"`.** Rejected: it too moves the Worker away from where the
  call arrives, so it keeps the same hand-off.
- **Move the database to a Canadian region.** Not now: a new Supabase project
  and the setup steps again; worth it only if the half-second proves too slow.

