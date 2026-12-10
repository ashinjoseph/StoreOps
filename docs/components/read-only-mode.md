# Read-only mode (the old app, frozen after the move)

> On the morning of the switch the owner changes one cell of the Sheet, and the
> old Apps Script app stops changing anything: it stays up for 30 days as the
> place to look things up and the way back.

![The old app's My Shift screen while frozen: one line at the top says the copy is read-only since the move and links the new app](../images/read-only.png)

## What it does

While the `config` tab's **`app_read_only`** is `TRUE`:

- **Every screen** of the old app shows one fixed line at the top: *This copy of
  StoreOps is read-only since the move: nothing can be saved here*, with a link
  to the new app when **`app_moved_to_url`** holds its address. The sign-in
  screen shows it too. Signing in and out still work, and so does every screen
  that only shows things.
- **Anything that would save is refused** by the server, before it reads or
  writes anything, with one sentence shown where the screen shows its errors:
  *StoreOps has moved to https://… This copy is read-only now, so nothing was
  saved.* (without an address: *StoreOps has moved to its new app.*). Buttons
  are not hidden: there are too many, and the server refuses anyway.
  ![A close refused while frozen: the close sheet is still open with its figures, and the red message says StoreOps has moved and nothing was saved](../images/read-only-refused.png)
- **No WhatsApp message** leaves the app, from any path. *💬 Check WhatsApp
  setup* says first that the copy is frozen (and does not ask Meta).
- **The Monday commission run** does nothing: no run, no bonus, no audit row.
- **The two public pages** (the sales page behind the close message's fixed
  button, and the 7-day report linked by old messages) say near the top:
  *These figures stopped on YYYY-MM-DD, when StoreOps moved to a new app. The
  current report is linked in the newest message.* The day is the last shift on
  record. They never show the new app's address (its report needs a secret link).

The Operations app never reads either setting and never shows the line.

## The rule

**While `app_read_only` is TRUE, no call, trigger or page load changes any tab
of the Sheet, and no message leaves the app.**
[ADR-0044](../adr/0044-the-old-app-is-frozen-by-one-setting.md)

What still writes, and where:

| What | Writes | Where |
|---|---|---|
| Signing in | the session, and the wrong-PIN count | script properties (not the Sheet). No audit row while frozen. |
| Signing out | removes the session | script properties. No audit row while frozen. |
| Any call while signed in | may extend the session's expiry | script properties |
| The owner's Sheet menu (`🏪 StoreOps`) | whatever that item does | the Sheet: these are the owner's own tools, not frozen. *Run Commission Engine*, the four *Import …* items and *Reset Data* say in their prompt that the app is frozen. |
| The Apps Script editor's `debug…` functions | `debugProductMaster` creates test products | the Sheet: run by hand only, never by the app |

## How to freeze, and how to go back

**Freeze** (the morning of the switch, before downloading the Sheet):

1. If the `config` tab has no `app_read_only` row: **🏪 StoreOps → 🔑 Sync
   config keys** adds both rows (once).
2. Type the new app's address into **`app_moved_to_url`** (for example
   `https://…`).
3. Set **`app_read_only`** to **`TRUE`**.
4. Check: reload the old app on a phone; the line is at the top, and *Open*
   or *Close* answers *StoreOps has moved*.

**Unfreeze** (going back): set **`app_read_only`** to **`FALSE`** (or clear
it). Everything works as before; there is nothing to repair. Pages already open
keep the line until they are reloaded.

**How soon it obeys:** the next call. The setting is read from the Sheet on
every call, with no cache (`Util.readOnly()`), so the first save after the cell
changes is refused (or allowed again). The line appears on a page the next
time it loads or someone signs in. The Monday trigger reads it when it fires.

The import leaves both rows out of the new database on purpose (they are
counted among the config rows left out), and the Sheet-against-database check
expects them left out: see [the dry-run guide](../guides/cutover-dry-run.md).

## How it works

```mermaid
sequenceDiagram
    actor U as Cashier
    participant UI as Index.html
    participant W as WebApp.gs
    participant C as config tab
    participant M as TillSessions
    U->>UI: Close shift
    UI->>W: rpcCloseShift(token, figures)
    W->>C: Util.readOnly()
    C-->>W: app_read_only = TRUE
    W-->>UI: Error: "StoreOps has moved to … nothing was saved."
    Note over W,M: TillSessions is never called
    UI-->>U: the sentence, in the usual error toast
```

- `RPC_ACCESS_` in `WebApp.gs` lists every `rpc*` once, as a **read** or a
  **write**. A write's first statement is `_refuseWhileReadOnly()`, before its
  session, role check and `try`, so the refusal is never prefixed with the
  call's name.
- The page learns it is frozen only from fields sent while frozen: the sign-in
  list (`rpcGetActiveStaffForLogin`) and the boot answer (`rpcGetBootstrap`)
  carry `readOnly: { movedTo }` then, and only then. `noteReadOnly_` puts the
  line in, inside Apps Script only (`isOpsApp_()`).
- `Notifier`'s one send loop returns `{ sent: false, reason: 'read_only' }`
  while frozen; `commissionsTriggerHandler` returns at once; the public pages'
  payload carries `frozen: { lastDay }` while frozen.

## Data

| Tab | Reads | Writes |
|---|:-:|:-:|
| `config` (`app_read_only`, `app_moved_to_url`) | ✓ | (the owner) |
| `till_sessions` (the last shift's day, for the public pages) | ✓ | |

Keys: [schema reference](../reference/schema.md#config).

## Rules it must not break

- Nothing frozen writes a tab or sends a message; a new `rpc*` must be added to
  one of the two lists, and a write must start with the guard.
- Only a true value freezes; a cell that cannot be read is not frozen (as every
  config read in the old app).
- No answer gains a field while NOT frozen (the RPC contract and parity stay
  as they are).
- The Operations app never reads either key and never shows the line; the
  import never loads them.
- The public pages keep [ADR-0003](../adr/0003-public-pages-inline-their-data.md):
  the one inlined payload, no other scriptlet, no RPC, and no address of the new
  app.

## Code map

| What | Where |
|---|---|
| The setting | `src/Util.gs`: `readOnly`, `readOnlyRefusal`; `src/Setup.gs`: `configDefaults_` |
| The classification and the guard | `src/WebApp.gs`: `RPC_ACCESS_`, `_refuseWhileReadOnly`, `_frozenNotice` |
| Sign-in without an audit row | `src/Auth.gs`: `audit_` |
| No message | `src/Notifier.gs`: `dispatch_`, `diagnose_` |
| No Monday run | `src/Commissions.gs`: `commissionsTriggerHandler` |
| The owner's menu warning | `src/Setup.gs`: `frozenMenuWarning_` |
| The line | `src/Index.html`: `readOnlyLineHtml_`, `noteReadOnly_` |
| The public pages' line | `src/Public.html`, `src/PublicSales.html`: `frozenLine` |
| Left out of the import, expected by the check, hidden in Settings | `ops/src/import/sheet-to-db.ts`: `configKeyLeftOut`; `ops/src/cutover/compare.ts`: `OLD_APP_ONLY_KEYS`; `ops/src/modules/settings.ts`: `OLD_APP_ONLY` |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/old-app-frozen.test.ts` | the whole old app booted over the fixture and frozen: every `rpc*` as each role and with no sign-in, with every parity case's arguments and plausible ones for the rest, the Monday trigger, `onOpen` and `doGet` for the app and both public pages; every tab equal to its snapshot cell for cell, nothing fetched; each write refused with the sentence; a ticked checkbox freezes; anything but true does not; unfreezing lets a write through; signing in and out work and write no tab |
| `tests/suites/read-only.js` | every `rpc*` in exactly one list; each write's first statement is the guard, and frozen it reaches no module; the setting's parsing; no new field while not frozen; Notifier and its check; the trigger; the public pages' line (escaped, one scriptlet, no address); the page's line (Apps Script only, escaped, a web address only) |
| `ops/test/old-app-freeze-keys.test.ts` | the import leaves both keys out and lists them; the fixture with the keys (frozen values) and without them imports with zero rejects and reconciles with zero differences; planted in `ops.config`, a till opens and closes and no answer carries a read-only field; Settings does not offer them and refuses a save; no Operations code but the three left-out rules names them |
| `ops/test/cutover-tool.test.ts` | the check lists the two rows under "not loaded" (6 left-out config rows on the fixture) |

## History

- **Dec 2026 (card K1):** the old app can be frozen by one setting, with a line
  on every screen, a refusal in one sentence, no messages, no Monday run, and a
  line on the public pages; the import leaves the settings out
  ([ADR-0044](../adr/0044-the-old-app-is-frozen-by-one-setting.md)).
