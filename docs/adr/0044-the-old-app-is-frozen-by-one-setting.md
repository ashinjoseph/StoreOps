# 0044. The old app is frozen by one setting, refused call by call, and proved by a whole-app snapshot

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [read-only mode](../components/read-only-mode.md), [app shell and auth](../components/app-shell-and-auth.md), [notifications](../components/notifications.md), [commissions](../components/commissions.md), [public reports](../components/public-reports.md)

## Context

The switch to the Operations app (plan section 6, card P4-05) happens on a quiet
morning: the owner freezes the old app, downloads the Sheet, imports it, checks
it, and points staff at the new address. From the moment of the download,
**anything the old app still writes is lost**, or worse, makes the two disagree.
For 30 days after, the old app stays up: it is the way back, and the place to
look things up.

Until now the old app had no freeze. Someone with the old address on their phone
could still open a till; a manager could still pay a shift; the Monday trigger
would still propose commissions; WhatsApp messages would still go out from it.
The owner is not a developer, so the freeze has to be one cell they can change in
the Sheet, and undo by changing it back.

## Decision

**One setting, refused call by call, proved by a snapshot of the whole app.**

1. **Two settings in the `config` tab**, added the house way (`Setup.gs`
   defaults; *Sync config keys* adds them to an existing Sheet):
   `app_read_only` (only `TRUE`, in any case, or a ticked checkbox, freezes;
   blank or anything else does not) and `app_moved_to_url` (the new app's
   address, shown only when it is a web address). `Util.readOnly()` reads them
   from the Sheet on every call, with no cache, so the next call obeys the cell.
2. **The rule:** while frozen, no call, trigger or page load changes any tab,
   and no message leaves the app.
3. **Every `rpc*` is classified once**, in `RPC_ACCESS_` in `WebApp.gs`: a read
   (works as always) or a write. A write's **first statement** is
   `_refuseWhileReadOnly()`, before its session, its role check and its `try`, so
   it refuses before anything is read or written, with one plain sentence:
   *StoreOps has moved to … This copy is read-only now, so nothing was saved.*
   `tests/suites/read-only.js` fails when an `rpc*` is in neither list (or both),
   or a write's first statement is not the guard, or a write touches any module
   while frozen.
4. **Signing in and out are reads.** They still work (a frozen app nobody can
   sign in to is useless for looking things up), and while frozen they write
   only the sign-in itself, in script properties: no audit row, no tab.
5. **Everything that is not an `rpc*`:** the Monday trigger returns at once
   (no run, no bonus, no audit row, no message); the Notifier sends nothing from
   any path and its check names the freeze first (and does not ask Meta);
   `doGet` writes nothing. The owner's own Sheet-menu functions are not frozen
   (the owner needs them to prepare the Sheet); the three that write business
   data (run the commission engine, the product imports, reset) say so in their
   prompt.
6. **The page learns it is frozen only from fields sent while frozen:** the
   sign-in list and the boot answer carry `readOnly: { movedTo }` then, and only
   then (the RPC contract and the 1,020 parity cases are unchanged). Inside Apps
   Script every screen then shows one fixed line at the top, with a link to the
   new address. The Operations app never shows it.
7. **The public pages** (behind the fixed button of the approved WhatsApp close
   templates, and the 7-day report linked by old messages) say in one line that
   their figures stopped on the day of the last shift and that the current report
   is linked in the newest message. No address of the new app is put on them:
   its report needs a secret link, and the app address is not for a no-login page.
8. **The new app does not inherit the freeze.** The owner sets the cell before
   downloading, so the export carries both rows. The import leaves both out on
   purpose and counts them where it counts the secrets it leaves out; the
   Sheet-against-database check expects them left out by its own statement of
   the rule; the Operations app never reads either key, and its Settings screen
   does not offer them.
9. **Proof by snapshot.** `ops/test/old-app-frozen.test.ts` boots the whole old
   app over the fictional fixture, freezes it, calls every `rpc*` as each role
   (and with no sign-in) with every argument list of the parity cases plus
   plausible ones for the areas parity does not cover, the trigger, `onOpen` and
   the three pages; then every tab must equal its snapshot cell for cell, and
   nothing may have been fetched. A read that writes as a side effect is found
   by this test, not by reading the code.

## Consequences

- ✅ The freeze is one cell; the way back is the same cell set to `FALSE`, with
  nothing to repair (sessions, data and settings are untouched).
- ✅ A new `rpc*` cannot ship unclassified, and a write cannot do anything before
  it refuses.
- ✅ The snapshot test holds the rule for the whole app, including calls added
  later, without anyone listing which reads might write.
- ⚠️ Every write call reads the config tab once more (one sheet read), whether
  frozen or not. Cheap, and it makes the cell take effect on the next call.
- ⚠️ A page that was already open before the freeze shows the line only after a
  reload; until then its writes are refused with the sentence.
- ⚠️ The owner's menu functions still write when run. They are the owner's own
  tools and are needed to prepare the Sheet; they warn instead.
- ⚠️ The public pages cannot say which day the cell was changed (nothing writes
  while frozen, not even that); they name the day of the last shift on record,
  which is the day of the freeze on a normal switch.

## Alternatives considered

- **Protecting the Sheet's tabs in Google (Data → Protect sheets and ranges):**
  rejected. The web app runs as the owner ("Execute as: Me"), and a protection
  does not stop the owner, so a script running as the owner writes straight
  through it. It would also stop the owner's own preparation, and it does nothing
  about WhatsApp messages or the Monday trigger.
- **Removing the web app deployment:** rejected. It loses the place to look
  things up for 30 days and the way back, and the public pages behind the fixed
  WhatsApp button (the close template's button opens the old sales page) would
  answer with an error page instead of saying the figures stopped.
- **Hiding or disabling the buttons only:** rejected. There are too many, a
  button hidden in the page is not enforcement (hard rule 5), and a phone with
  the page already open, or anyone calling the server directly, would still
  write. The server refuses; the page only says so.
- **One switch inside each module (refuse in `TillSessions.open`, `Payments.payShifts`…):**
  rejected. The writes are spread over 15 modules and a module call can be the
  second step of a call that already wrote; one guard at the door of each write
  call, first, is the one place a reviewer can check.
