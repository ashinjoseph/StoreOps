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
