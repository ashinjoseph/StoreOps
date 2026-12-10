# Settings

> An admin changes the floats, limits, WhatsApp recipients and Clover address
> from a screen, where it used to be a cell of the Sheet's `config` tab.

<!-- No screenshot: this screen exists only in the Operations app (ADR-0023),
     and the docs runtime (scripts/docs/runtime.js) runs the Apps Script server,
     which has no rpcGetSettings. Nothing in scripts/docs/screens.js can render it. -->

## What it does

**More → Settings** (admins only, and only in the Operations app: inside Apps
Script the entry is hidden, because the Sheet is still the place to edit a
cell). The screen lists every setting under a heading: *Tills and cash*,
*Sign-in*, *WhatsApp*, *Clover*, *Till*, *Commissions*, *Public report*, *Other*
and *Assistants*.
Each row shows the setting's plain-language description, its key, and its
current value, or **default: X** in grey when nothing is set. The words are
written from the code that reads the key (card S5): they say what the setting
does, whatever the Sheet's old row said, and the cash manager is shown by
**name** (the stored value stays the staff id). A key that nothing in the
Operations app reads (`commission_run_day`, `commission_run_hour`, `timezone`)
is **not listed**; it stays in the table and the old app keeps using it
(`NOT_SHOWN` in `modules/settings.ts`).

**Warnings.** Where settings disagree with each other, or one is on without
what it needs, the screen shows an amber line at the top of the group, in the
form of the till key's and the lockout's. Never a refusal of a save. They are:
the cstore's card layout against its ePOS date (the close sheet follows the
layout; a correction of a day follows the date first); the minor limit below
the OK limit (as imported: a save refuses it, below); messages on with no
access token, no phone number or no Meta address, or with no template at all;
Clover on without a merchant ID or token for a till; the till link on without
its address or key; a cash manager who is gone or no longer active; and any
receipt-archive number below 3650 (archiving is off unless one is stored; the
app cannot read the storage's rule, so it says the number is only right with a
rule that moves files to cheaper storage, which costs more than it saves at
this size, and to clear it to switch it off). Blank and 3650 are never warned
about.
The sentences come from the server (`warnings` in `rpcGetSettings`, written by
`warningsFor`); inside Apps Script there is no Settings screen.

Tap a row to change it. The sheet shows the description and the default, an
input that suits the setting (Yes/No buttons, a number box, the staff list for
the cash manager, text otherwise), **Use the default** (sends a blank) and
**Save**. If the server refuses the value, its message is shown under the
input exactly as written; nothing is saved.

Below the settings, **Kept by Cloudflare** lists the four credentials (the
WhatsApp token, the two Clover tokens and the till's key) by name, as *set* or
*not set*. They
are never shown, never stored in the table and cannot be changed here: the
screen says where they are changed (the Worker's secrets in Cloudflare).

Rows in `ops.config` that the app does not know (for example the shopping-list
template name) appear under *Other saved values* and can be edited as plain
text. This screen edits settings; it never invents one.

## How it works

```mermaid
sequenceDiagram
    actor A as Admin
    participant UI as Index.html (Settings)
    participant R as Router
    participant M as modules/settings.ts
    participant DB as ops.config
    A->>UI: tap a setting, Save
    UI->>R: rpcUpdateSetting(token, { key, value })
    R->>R: admin only (contract), session from the token
    R->>M: update (one transaction)
    M->>M: refuse a secret, an unknown key, a value its reader would misread
    M->>DB: insert the row if absent, select for update
    M->>DB: update value (blank = NULL)
    M->>DB: audit_log config.update (before, after)
    M-->>UI: { key, value, isDefault, changed }
```

`rpcGetSettings(token)` answers `{ settings, other, secrets, tillKeyExpiry,
reportLink, warnings, lastBackup }`. Each setting
carries `key`, `value` (the stored text, or `null`), `default`, `blankReads`,
`read` (how the code reads it: text, number, boolean, list), `description`,
`isDefault`, `group` and, for the cash manager only, `shown` (the person's name). A secret is `{ key, binding, isSet }`: the binding's name and whether
it holds a value, never the value, its length or any part of it.

`rpcUpdateSetting(token, { key, value })` stores `value` after checking it
against the rule of the code that reads the setting (below). A blank value
(empty, missing, or only spaces) stores `NULL`, meaning "use the default"; the
database role cannot delete from `ops.config`, and no row is ever deleted. The
row is locked before it is read, so two edits of one key cannot interleave and
the audit rows chain (the second's `before` is the first's `after`). Setting a
value to what it already is changes nothing and writes no audit row
(`changed: false`).

Both RPCs are listed in `ops/contracts/rpc-ops.json` (not `rpc.json`), with
roles `["admin"]`. The handlers check the role again themselves.

## The settings and what is refused

| Key | Kind | Default | Refused when | Why |
|---|---|---|---|---|
| `cstore_default_opening_float`, `vape_default_opening_float`, `lotto_reserve_default` | number | 250, 100, 500 | negative, or over 1,000,000 | zero is a real figure (the reader keeps it); a slip of a digit is not |
| `variance_ok_threshold`, `variance_minor_threshold`, `card_variance_threshold` | number | 1, 30, 1 | zero or less, or over 1,000,000 | the readers turn zero into the default, so a stored 0 would look set and do something else. **Also (card S5): the minor limit below the OK limit, or the OK limit above the minor limit**, each read as it would be read (a blank is its default, 30 or 1): *The most that counts as a minor variance cannot be less than the most that counts as OK ($10.00 now)…*. Equal is allowed (no minor band). Before, the close read minor-below-OK as OK up to OK and *investigate* above it, never *minor* |
| `cstore_card_split`, `vape_card_split` | boolean | false, true | anything but true/false | see the note on blanks below |
| `cstore_epos_from` | text | blank | not a real date `yyyy-mm-dd` | from this day a **correction or an entered missed shift** of a cstore day offers one card total, before it credit and debit (`shapeForDate`); it is not reporting only. The close sheet follows `cstore_card_split`, so the two must agree: a warning says so |
| `cash_manager_staff_id` | text | blank | not the id of an active person on the staff list | cash handovers go to this person |
| `cash_handover_stale_days` | number | 7 | not a whole number from 1 to 365 | the reader turns zero or less into 7 |
| `session_hours` | number | 24 | not a whole number from 1 to 720 | a zero is read as 24; a month is the longest sign-in |
| `login_max_fails` | number | 5 | not a whole number from 1 to 100 | zero would be read as 5 |
| `login_lockout_mins` | number | 1440 (card R5; was 60) | not a whole number from 1 to 10080 | zero would be read as the default; a week is the longest lockout. While the stored value is under 1440 a warning shows above the *Sign-in* group: *Wrong-PIN lockout is N minutes. Phones that have signed in before are never locked out, so a day (1440) is recommended.* Saving 1440 (or a blank) clears it. The real Sheet stores 60 and the import carries it |
| `notifier_enabled`, `clover_enabled` | boolean | false | anything but true/false | the readers take anything else as off |
| `whatsapp_target_number` | list | blank | an entry that is not 8 to 15 digits (spaces, `+`, `-`, brackets are removed first), or more than 20 | stored as comma-separated digits; a repeat is kept once |
| `whatsapp_api_url` | text | blank | not an `https://graph.facebook.com` address | the token is only ever sent there (`isMetaUrl`) |
| `clover_base_url` | text | `https://api.clover.com` | not one of Clover's addresses | the token is only ever sent there (`isCloverUrl`) |
| `till_enabled` | boolean | false | anything but true/false | the switch of the [till link](till-link.md); off until the address and key are set |
| `till_api_url` | text | blank | not one of the till's own addresses (`isTillUrl`: https, no user name, port or query, an exact host of the contract's `servers`, under `/ops/v1`) | the till's key is only ever sent there |
| `till_key_expires_on` | text | blank | not a real date `yyyy-mm-dd` | recorded by the admin when the key is installed; from 14 days before it (and after) a warning shows above the *Till* group and on the Staff screen ([till link](till-link.md)) |
| `public_report_url` | text | blank | not an `https:` address; an address carrying a `k=` (card R2) | the reconcile message links to it, **only while it carries this app's current report secret**; in the Operations app it is set by **Make a new report link** and listed with its key hidden (`k=•••`) ([public reports](public-reports.md)) |
| `public_report_secret` | stored secret (card R2) | none | always: it is never typed | the report pages' key, made by **Make a new report link**; never listed, shown or returned (`reportLink` says only *set* / *not set*); Operations only (`OPS_ONLY_KEYS`) |
| `commission_run_day`, `commission_run_hour` | | 1, 9 | **not listed (card S5)** | nothing reads them: the weekly run's time is the constant `RUN_HOUR` and the cron schedule (card P3-10b); they stay in the table and in the old app (`NOT_SHOWN`) |
| `commission_run_paused` | boolean | false | anything but true/false | **pauses the weekly run** (card P4-13): when true, the Monday morning run does nothing except write one audit row, `commissions.run_skipped`; no bonuses are proposed. It stops that run only: **Run engine** on the Commissions screen still works. In the Sheet an admin paused the run by removing the trigger; here the schedule is part of the app. See [commissions](commissions.md) |
| `assistants_enabled` | boolean | false | anything but true/false | opens the door for AI assistants ([assistants](assistants.md)); off, `/mcp` answers nothing |
| `assistant_calls_per_minute`, `assistant_proposals_per_day` | number | 30, 200 | not a whole number from 1 to 600, or from 1 to 5000 | the door's limits per key |
| `assistant_show_max_mb` | number | 8 | not a whole number from 1 to 25 | the largest receipt original an assistant is shown in one answer (card P5-12b); a larger one is not shown, never shrunk |
| `receipt_max_mb` | number | 10 | not a whole number from 1 to 25 | the largest receipt original (photo or PDF) the app keeps (card P5-12a; [receipts](receipts.md)) |
| `receipt_archive_after_days` | number | 3650 | not a whole number from 1 to 3650 | **off unless a number below 3650 is stored** (since Dec 7: blank and 3650 both mean off, and so does a bad stored value). A stored 1 to 3649 makes a receipt file count as **archived** after that many Toronto calendar days and the Receipts screen no longer opens it unasked (card P5-12c; [receipts](receipts.md#archived-files-card-p5-12c)). That is only right if the receipt storage has a rule that moves old files to cheaper storage after the same number of days, which is not advised: at this size the rule costs more than it saves ([cost table](../guides/hosted-deploy.md#what-this-costs); [hosted setup checklist](../guides/hosted-setup-checklist.md)). Any stored number below 3650 shows one warning. Operations only (`OPS_ONLY_KEYS`), group *Other*; the default 3650 is the off value, so the screen shows "default: 3650" |
| `hst_rate_percent` | number | 13 | below 0, above 30, more than three decimals | the HST rate a receipt draft's tax is checked against (card P5-05a; [receipts](receipts.md)); read as exact text, so 0 means 0% (not the default), in group *Other* and `OPS_ONLY_KEYS` |
| `price_rise_flag_percent` | number | 5 | below 0.1, above 500, more than two decimals | a cost more than this percent above the one before it, from the same supplier, is flagged on the Costs screen (card P5-15; [costs](costs.md)); read as exact text; a change applies to receipts confirmed after it and never rewrites a flag already raised; in group *Other* and `OPS_ONLY_KEYS` |
| business names, template names and language, merchant ids | text | | over 500 characters, or a line break or other control character | a newline in a name would break a WhatsApp template parameter |

Every number must be written in plain decimal form (`250` or `250.50`): no
`1e3`, `Infinity` or `0x10`.

A blank for `cstore_card_split` is read as *yes* by the code that reads it
(as the old app did), although the registry's default for cstore is *no*. The
screen says so in the description and shows what a blank reads as, rather than
letting "default: No" stand for something the app does not do.

## Rules it must not break

- **A secret is never shown, logged, returned or stored.** The list answers
  with the binding's name and whether it is set. A key shaped like a
  credential (ending `_token`, `_key`, `_secret`, or containing `password`) is
  refused and hidden even when it is not in the registry. See the config
  registry (`ops/src/lib/config-keys.ts`).
- **The report pages' secret is never shown either** (card R2,
  [ADR-0035](../adr/0035-the-report-pages-need-a-secret-in-the-link.md)). It is
  the one secret the app makes and keeps in the table (kind `stored` in the
  registry, read only by `Config.storedSecret`): the list leaves it out and
  answers `reportLink: { secretSet, inMessages, warning }`; `public_report_url`
  is listed and audited with its `k` hidden; neither can be typed. **Make a
  new report link** (`rpcMakeReportLink`, admin only, a confirm step) is the
  one call that answers the two full links, once. Under *Public report* the
  screen says whether the key is set and whether messages carry the link, and
  warns *The report link in messages is not set for this app: press Make a new
  report link.* The nightly copy holds the `config` table as it is, the key
  included, so a restore keeps the links working; no call returns the copy's
  contents (see ADR-0035).
- **The wrong-PIN lockout is a day unless an admin stores less, and the screen
  says so** (card R5, [ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md#changed-dec-6-the-owner)):
  the warning above *Sign-in* shows while the stored `login_lockout_mins` is
  under 1440, never for a blank.
- **Only an admin.** Role and identity come from the session; an `actorId` or
  `role` in the input is ignored.
- **Blank is not zero** ([ADR-0004](../adr/0004-blank-is-not-zero.md)). Blank
  stores `NULL`, never `''`, and a real zero stays `0`.
- **Phone numbers are personal data.** The audit row of a recipients change
  holds each number masked to its last four digits and the count, never a full
  number.
- **Never delete.** "Use the default" is a blank; the app's database role has
  no `delete` on `ops.config`.
- **The screen must not let an admin believe another address works.** The WhatsApp
  and Clover addresses are refused unless the code would actually send the token
  there.

## Code map

| What | Where |
|---|---|
| Module | `ops/src/modules/settings.ts`: `list`, `update`, `warningsFor`, `NOT_SHOWN`, `checkVariancePair` (card S5) |
| RPCs | `ops/src/rpc/handlers/settings.ts`: `rpcGetSettings`, `rpcUpdateSetting`, `rpcMakeReportLink` (card R2); listed in `ops/contracts/rpc-ops.json` |
| The report link | `ops/src/modules/report-link.ts` (card R2) |
| Registry of keys | `ops/src/lib/config-keys.ts` (not changed by this screen) |
| The till's address rule | `ops/src/till/address.ts` (`tillBaseUrl`) |
| UI | `src/Index.html`: `loadSettingsTab`, `renderSettingsTab`, `openSettingSheet`, `lockoutWarnHTML_` (card R5), `settingsWarnHTML_` (card S5); the `settings` entry of `MORE_ITEMS` (`opsOnly`) |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/settings.test.ts` | who may call (admin only, through the real router and the merged contract), the list (every registry setting once, unknown rows, secrets by name only and never a value), each validation rule, blank storing `NULL`, a zero staying zero, the app behaving differently after a save, the audit row (masked numbers, none for no change), refusals writing nothing, two edits at once, no `delete` for the app role |
| `ops/test/review-r2.test.ts` | card R2: **Make a new report link** for an admin only, for the request's own address; the list, a refused change and the audit rows never holding the secret; `reportLink` before and after; a key never typed |
| `tests/suites/ui-review-r2.js` | card R2: the warning under *Public report*, the key set / not set, the button for an admin only, the confirm step, the two links shown once with Copy |
| `tests/suites/ops-ui-build.js` | the entry is `opsOnly` and admin only, hidden in Apps Script and shown in the Operations app, a loader exists, the two calls are named only by the screen's own functions, the screen is escaped, and the built page keeps it; card R5: the lockout warning at 60 and 1439, none at 1440, 2880 or blank |
| `ops/test/settings-s5.test.ts` | card S5, through the real router: the three unread keys absent from the answer and still stored; the labels (card-split, ePOS date, card difference, no key name in a sentence, the row's old wording not winning); the cash manager by name; each warning at its edge and none when the pair agrees; the minor limit below the OK limit refused both ways with nothing written; card R11: the archive days' one warning for 30, 31, 29, 1 and 3649 and none for blank or 3650 |
| `ops/test/settings-readers.test.ts` | card S5: every listed key has a reader in `ops/src` (a quoted use outside the registry and this module), two named exceptions read by `templateKey`, and the keys not shown really have none |
| `tests/suites/ui-settings-s5.js` | card S5: each warning is an amber line in its own group, escaped; the cash manager by name; inside Apps Script the screen is the frozen copy (`_lib/settings-before-s5.txt`) for any answer; the not-sent toasts (see [notifications](notifications.md)) |

## History

- **Dec 2026 (card K1):** the old app's two freeze settings (`app_read_only`, `app_moved_to_url`) are never listed, not even under *Other*, and a save of either is refused: this app never reads them (`OLD_APP_ONLY` in `modules/settings.ts`; [read-only mode](read-only-mode.md)).

- **Dec 7, 2026 (card R11):** `receipt_archive_after_days` is **off unless a
  number is stored**: the default is 3650 (the off value), so a blank, a bad
  stored value and 3650 archive nothing, and a stored 1 to 3649 behaves as
  before. The description says so first and that turning it on is only right
  with a storage rule that moves old files to cheaper storage, which is not
  advised at this size (US$9.90 was billed on Dec 6 for five operations in that
  class). The old three warnings (above, below, or equal to the rule's 30) are
  now one for any number below 3650, and none for blank or 3650
  ([receipts](receipts.md#archived-files-card-p5-12c)).

- **Dec 6, 2026 (card S5, review B6):** the screen no longer lists the three keys nothing reads; every label says what the code does (the card-split switches, the ePOS date, the card difference; the cash manager by name); warnings where settings disagree (above); the minor limit below the OK limit refused at save. A failed WhatsApp message is told in plain words at the close, the open and Reconcile today ([notifications](notifications.md)); a call given no input answers *Something is missing from that request.* ([app shell](app-shell-and-auth.md)).

- **Dec 6, 2026 (card R5, the owner):** the default of `login_lockout_mins` is
  1440 (a day); the screen warns while the stored value is under 1440.
- **Dec 2026 (card R2, review A4 with A12):** **Make a new report link**
  (`rpcMakeReportLink`), the report pages' stored secret, `reportLink` in the
  list, `public_report_url` shown and audited with its key hidden
  ([ADR-0035](../adr/0035-the-report-pages-need-a-secret-in-the-link.md)).

- **Nov 2026 (card P4-09):** the Settings screen, `rpcGetSettings` and
  `rpcUpdateSetting`: the first screen and calls only the Operations app has
  ([ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)).
- **Nov 2026 (card P5-02b):** `rpcGetSettings` also answers `tillKeyExpiry`, and
  the screen shows its warning line above the *Till* group when it applies
  ([till link](till-link.md)).
- **Nov 2026 (card P5-02a):** a *Till* group (`till_enabled`, `till_api_url`,
  `till_key_expires_on`) and a fourth credential, `TILL_API_KEY`, in *Kept by
  Cloudflare* ([till link](till-link.md), [ADR-0024](../adr/0024-the-till-is-read-through-one-client.md)).
- **Nov 2026 (card P5-11):** the *Assistants* group: `assistants_enabled` and
  the door's two limits ([assistants](assistants.md)). They exist only in the
  Operations app, so they are listed in `OPS_ONLY_KEYS` rather than in Setup.gs.
- **Nov 2026 (cards P5-12a, P5-12b):** `receipt_max_mb` in *Other* and
  `assistant_show_max_mb` in *Assistants*.
- **Nov 2026 (card P5-12c):** `receipt_archive_after_days` in *Other* (also in
  `OPS_ONLY_KEYS`), 1 to 3650 days, to match the storage rule
  ([receipts](receipts.md#archived-files-card-p5-12c)). Off by default since
  Dec 7 (card R11, below).
- **Nov 2026 (card P5-15):** `price_rise_flag_percent` in *Other* (also in
  `OPS_ONLY_KEYS`), 0.1 to 500 with at most two decimals ([costs](costs.md)).
- **Nov 2026 (card P5-05a):** `hst_rate_percent` in *Other* (also in
  `OPS_ONLY_KEYS`), with a new number rule: at most three decimals
  ([receipts](receipts.md)).
- **Nov 2026 (card P4-13):** `commission_run_paused` in the *Commissions* group
  (also in `OPS_ONLY_KEYS`): switches the Monday commission run off and on
  ([commissions](commissions.md)). Every edit is in the [audit log](audit-log.md).
- **Nov 2026 (card P4-06a):** one line at the top of the screen about the nightly copy, and "Make a copy now" for an admin (`rpcGetSettings` answers `lastBackup`; `rpcRunBackupNow`) ([backups](backups.md), [ADR-0028](../adr/0028-the-app-makes-its-own-nightly-copy.md)).
