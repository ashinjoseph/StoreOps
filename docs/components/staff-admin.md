# Staff

> Add a person, change them, deactivate them, set their PIN and give a raise,
> in the Operations app, where it used to be typing into the Sheet's `staff` tab.

<!-- No screenshot: this screen exists only in the Operations app (ADR-0023),
     and the docs runtime (scripts/docs/runtime.js) runs the Apps Script server,
     which has no rpcGetStaffAdmin. Nothing in scripts/docs/screens.js can render it. -->

## What it does

**More → Staff**, in the Operations app only (inside Apps Script the entry is
hidden: the Sheet is still where people are added there). It is offered to an
**admin** and a **manager**, who see different things.

| | Admin | Manager |
|---|---|---|
| The list | everyone, active first then by name, inactive greyed: role, tills, rate ("no rate set" when blank, never $0.00) and badges for *no PIN*, *locked out*, *till open*, *holds $X* | names, role, tills and active only: no rate, email, notes or cash anywhere, on screen or in the answer |
| Add a person | every field: name, role, tills, rate, start date, email, notes, first PIN | name, tills, start date and first PIN; always an **employee**, with no rate |
| Change a person | tap them: every field, **Deactivate** / **Reactivate**, **Set a new PIN**, and a raise that may reach back to unpaid days | nothing opens |
| Let them sign in | on everyone switched on | on employees switched on |

A PIN is typed twice into password boxes and compared on the device before it
is sent. The admin tells the person their PIN; nobody changes their own (the
owner, Nov 27), except an admin setting it the same way as anyone else's.

When an admin changes a rate, **Also apply to unpaid days from** appears.
Choosing a date asks the server what would happen and shows it before Save:
*"4 days: owed for them goes from $160.00 to $418.00. 2 paid days are left as
they are (2026-05-18 $160.00, 2026-05-19 $50.00)."* After saving, the sheet
says what changed in words: days re-rated, the two owed figures, paid days
left alone, and, after a deactivation, the shop cash the person still holds.

Every message from the server is shown as written; nothing is saved when one
appears.

An admin's Staff screen also ends with a **Till logins** section (matching each
person to their login in the vape till, and the key's expiry warning): see
[till link](till-link.md). A manager's screen is unchanged.

## How it works

```mermaid
sequenceDiagram
    actor A as Admin
    participant UI as Index.html (Staff)
    participant R as Router
    participant M as modules/staff-admin.ts
    participant DB as Postgres
    A->>UI: change the rate, choose "apply from"
    UI->>R: rpcPreviewRateChange(token, { staffId, hourlyRate, applyRateFrom })
    R->>M: admin only (contract, then the handler)
    M->>DB: select the unpaid worked days from the date (nothing written)
    M-->>UI: { days, owedBefore, owedAfter, skippedPaid }
    A->>UI: Save, with a reason
    UI->>R: rpcUpdateStaff(token, every field + applyRateFrom + reason)
    M->>DB: lock the staff row, then the staff-list lock
    M->>DB: update ops.staff · audit staff.update
    M->>DB: one UPDATE of ops.attendance ... RETURNING · audit staff.rate_applied
    M-->>UI: { record, daysChanged, owedBefore, owedAfter, skippedPaid, cashHeld }
```

Five calls, listed in `ops/contracts/rpc-ops.json` (not `rpc.json`), each
needing a session; the router applies their roles and each handler checks
them again.

| Call | Who | Answers |
|---|---|---|
| `rpcGetStaffAdmin(token)` | admin, manager | admin: `{ viewerRole, cashManagerStaffId, staff: [{ staffId, name, role, companies, active, hourlyRate, startDate, email, notes, hasPin, lockedOut, openTills, cashHeld }] }`; manager: `{ viewerRole, staff: [{ staffId, name, role, companies, active, hasPin }] }` |
| `rpcCreateStaff(token, { name, role, companies, hourlyRate, startDate, email, notes, pin })` | admin, manager | the new person as the caller's list shows them |
| `rpcUpdateStaff(token, { staffId, name, role, companies, hourlyRate, startDate, email, notes, active, applyRateFrom, reason })` | admin | `{ record, changed, daysChanged, owedBefore, owedAfter, skippedPaid, cashHeld }` |
| `rpcPreviewRateChange(token, { staffId, hourlyRate, applyRateFrom })` | admin | `{ days, owedBefore, owedAfter, skippedPaid }`; writes nothing |
| `rpcSetStaffPin(token, { staffId, pin })` | admin | `{ staffId, sessionsEnded, lockoutCleared }` |
| `rpcAllowSignIn(token, { staffId })` | admin (anyone), manager (an employee) | `{ staffId, name, until }`; card R1 |

The list is read in six queries whatever the number of people (the staff, the
failed sign-ins, the open tills, and the three reads of the cash ledger). The
PIN hash is never returned to anyone.

### Signed-in people feel a change at once

A session is a row keyed by the hash of its token, and on **every** call the
router rebuilds the caller from the staff row (`validateSession`): role,
tills, and whether they are active. So:

- a **role change** applies to the person's very next call, without signing
  them out;
- a **deactivation** deletes all their sessions (signed out everywhere at
  once), and an inactive person's token would be refused anyway.

### The locks

- One advisory lock for the staff list (`ops.staff.admin`), taken by every add
  and every change before it reads names, ids or admins. Two people added at
  the same moment get two different ids (the second waits and reads the
  first's row); the same name cannot be added twice; two admins demoting each
  other at once cannot leave none.
- A change locks the person's staff row **first**. `payShifts` and
  `Payments.undo` lock the same row first, so a payment and a raise of the
  same person never interleave: either the payment reads the new rates, or
  the raise sees the payment and leaves the day alone as paid.
- A deactivation also takes the two till-open locks and the
  `cash_manager_staff_id` setting's row, so an opening or a cash-manager
  change that committed first is seen and refuses it.
- A raise on unpaid days also locks the person's in-progress days, so a till
  closing at that moment either finishes first (and its day is re-rated) or
  waits and reads the new rate.

## Rules it must not break

**Who.** An admin does everything; a manager adds an employee and nothing
else. Identity and role come from the session only: a `role` or `actorId` in
the input changes nothing.

**Adding a person** (every rule also holds for a change):

- **Name:** required, trimmed, 1 to 80 characters, no control characters.
  Refused when it is the name of another **active** person, ignoring case and
  repeated spaces (*"There is already an active person called Ada Quill."*):
  people sign in by picking their name. Someone who has left does not count.
- **Role:** employee, manager, payroll admin or admin. A manager may add only
  an employee (*"A manager can add an employee only."*).
- **Tills:** cstore, vape, both, or none (someone who opens no till), each
  once; stored as the comma list the table uses (`cstore,vape`).
- **Hourly rate:** blank means *no rate set* and is stored `NULL`, never 0
  ([ADR-0004](../adr/0004-blank-is-not-zero.md)); otherwise a plain number from
  0 to 1000 with at most 4 decimals. From a manager, any rate is refused
  (*"Only an admin sets a pay rate."*), and so are an email and notes.
- **Start date:** blank or a real date. **Email:** blank or one plain address,
  at most 200 characters. **Notes:** at most 500 characters, no control
  characters (not even a line break).
- **PIN:** 4 to 8 digits, stored only as the slow salted hash `hashPin` makes.
  It never appears in the audit log, an error message, an answer or a log.
- **Id:** the next `S_NNN` after the highest id of that shape (`S_010` after
  `S_009`, `S_1000` after `S_999`); ids of another shape are ignored.
- One audit row `staff.create` with the record (no PIN, no hash), naming who
  added them.

**Changing a person** sets them to exactly what the sheet sends:

- **The last active admin** cannot be demoted or deactivated (*"Ada Quill is
  the only active admin."*). **Nobody deactivates themselves** (*"You cannot
  deactivate yourself: ask another admin."*) **or changes their own role**
  (*"You cannot change your own role: ask another admin."*).
- **Deactivating** is refused while the person has a till open (*"Close Eli
  Stone's till first."*) or is the cash manager in Settings (*"Bram Hale is
  the cash manager: name someone else in Settings first."*). Someone who holds
  shop cash can be deactivated: the answer carries the amount, the page says
  it, and the cash stays on the Cash screen under their name. Reactivating is
  allowed (unless the name now belongs to another active person).
- **A reason** (3 to 300 characters) is required when the rate, the role or
  active changes.
- **A new rate** applies to days worked from now on (it is read when a till
  closes). Days already worked keep `rate_at_attendance`.
- **A raise on unpaid days:** with a date (a real day, not in the future, not
  more than 370 days back) and a rate changed to an amount, every **worked**
  day of that person from the date with **nothing paid** against it (a voided
  payment counts for nothing) takes the new rate, in one UPDATE. Days with any
  payment, even part of one, are left untouched and listed. A day whose rate
  was blank or 0 takes the new rate too: that is how someone added with no
  rate gets paid for their first days. A date with an unchanged or blank rate
  is refused.
- **Until then, their days read "no rate set"** on Payroll and My Pay, are
  not counted in any total (which says how many it leaves out) and cannot be
  paid; Payroll names this screen and the date to apply the rate from
  ([payroll](payroll.md), [ADR-0031](../adr/0031-a-day-with-no-rate-is-not-a-day-at-zero.md)).
  Days already at 0 (from the Apps Script app, or closed before card P4-11b)
  are not rewritten: they read $0.00 until a rate is applied to them from
  their date.
- One audit row `staff.update` with the whole record before and after (no
  hash) and the reason; when days were re-rated, a second row
  `staff.rate_applied` with the date, the old and new rate, both owed figures,
  and for each day its attendance id, date, hours and rate before.

**Setting a PIN** (admin, for anyone, themselves included, active or not):
the old PIN stops working; every session of that person ends, except, when an
admin sets their own, the session making the call; the person's failed
sign-ins are deleted, which lifts a lockout. The audit row is `staff.pin_set`,
naming the admin. An inactive person's PIN may be set; it does not let them
sign in. Every phone the person had signed in on is forgotten (card R1): each
is a new phone at their next sign-in.

**Deactivating** also forgets every phone the person signed in on, and any
pass to sign in (card R1).

**Let them sign in** (card R1;
[ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md)): for a person on
a new phone while a stranger holds their name locked, or while new phones are
paused. An admin may press it for anyone switched on, a manager for an
employee only (the screen's rule for who may act on whom); never for someone
switched off. The person's next sign-in within 15 minutes skips every
sign-in limit, once, and uses the pass up whether the PIN was right or not.
The PIN is still needed. Audited as `login.allow`, naming who pressed it and
for whom.

**Never:** a staff row deleted; till sessions, sales, payments, payment items,
bonuses or cash handovers changed.

**The database keeps its own record of every change to a person** (card R9,
migration 0023; [ADR-0039](../adr/0039-the-app-role-may-update-only-the-columns-it-updates.md#changed-dec-6-the-owner-the-database-records-staff-changes)).
A trigger on `ops.staff` writes one row of `ops.staff_change_log` for every
person added and every change of role, rate, on/off, tills or PIN, whoever
makes it, through this screen or not: when (the database's clock), who, what
changed (old and new; for the PIN only *that* it changed, never a hash), the
database login, the transaction, and who the app said was acting. A change of
name, email, start date or notes alone writes none.

- **Every staff write of the app names who is acting, in the same
  transaction, just before it** (`actAs` in `ops/src/db/actor.ts`, which sets
  the transaction-local `ops.actor`): `create` and `update` name the signed-in
  admin or manager, `setPin` names the admin (`rpcSetStaffPin`) or the tool
  (`tool:pin:set`); the import names `tool:import:sheet` and the staging seed
  `tool:seed-staging`. A new INSERT or UPDATE of `ops.staff` without it fails
  `ops/test/staff-change-log.test.ts`. A row with nobody named was made
  outside the app, and the [Audit log](audit-log.md) screen warns an admin.
- **It records, it does not refuse:** a change made by hand with the app's
  login still happens, and is recorded. The app's login cannot change,
  remove, truncate or add a row of the log, or switch the trigger off; the
  owner and a superuser can ([security](../architecture/security.md)).
- **A restore of a nightly copy** brings the log back as the copy held it
  (the log is in the copy, like the audit log); the restore's own loading of
  people writes no row (the trigger is off for that transaction only, and on
  again, *always*, before the restore checks and commits).

### A raise, worked through

Cleo Marsh (fictional) is paid $20.00 an hour. On 10 June the admin agrees a
raise to $22.00 from 15 May. Her worked days from 15 May:

| Day | Hours | Rate on the day | Paid | What the raise does |
|---|---:|---:|---|---|
| 18 May | 8 | $20.00 | $160.00 | left alone (paid) |
| 19 May | 6 | $20.00 | $50.00 of $120.00 | left alone (partly paid) |
| 20 May | 5 | $20.00 | $100.00, then the payment was undone | re-rated: $100.00 → $110.00 |
| 21 May | 4 | blank | | re-rated: $0.00 → $88.00 |
| 22 May | 7 | 0 | | re-rated: $0.00 → $154.00 |
| 24 May | 3 | $20.00 | | re-rated: $60.00 → $66.00 |

The preview says *"4 days: owed for them goes from $160.00 to $418.00. 2
paid days are left as they are."* Payroll's owed for Cleo moves from $390.00
to $648.00, exactly $258.00 more. 1 May (before the date), a cancelled day, a
day in progress and a scheduled day are not touched.

## Code map

| What | Where |
|---|---|
| Module | `ops/src/modules/staff-admin.ts`: `list`, `create`, `update`, `previewRateChange`, `setStaffPin`, `allowSignIn` |
| RPCs | `ops/src/rpc/handlers/staff-admin.ts`: `rpcGetStaffAdmin`, `rpcCreateStaff`, `rpcUpdateStaff`, `rpcPreviewRateChange`, `rpcSetStaffPin`, `rpcAllowSignIn`; listed in `ops/contracts/rpc-ops.json` |
| PIN hashing | `ops/src/auth/pin.ts` `hashPin`, `setPin` (since card R1 `setPin` also drops the person's device tokens) |
| The database's record (card R9) | `ops/migrations/0023_staff_change_log.sql` (table, trigger, grants); `ops/src/db/actor.ts` `actAs` (who is acting); read by `ops/src/modules/staff-change-log.ts` for the [Audit log](audit-log.md) screen |
| UI | `src/Index.html`: `loadStaffAdminTab`, `renderStaffAdminTab`, `staffRowHTML_`, `staffAllowSignIn_`, `staffSheetHTML_`, `openStaffSheet_`, `openStaffPinSheet_`, `ratePreviewText_`, `staffSavedText_`; the `staff` entry of `MORE_ITEMS` (`opsOnly`) |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/staff-admin.test.ts` | who may call each of the five (admin, manager, payroll admin, employee, no token) through the real router and the merged contract; a manager's add refused for another role, a rate, an email or notes with nothing written; planted `role`/`actorId` ignored; the manager's list keys; every field rule; the id sequence; blank rate `NULL`; sign-in with the new PIN; the PIN and its hash in no audit row, answer or message; every update guard and its message; deactivation signing out; a role change on the next call; the raise end to end with payroll (paid, partly paid, voided, blank and 0 rates, cancelled, scheduled, in progress); preview writing nothing; set PIN (sessions, own session kept, lockout from real failed sign-ins lifted); no money table touched; the races on two connections (two adds, the same name twice, two admins demoting each other, a payment against a raise both ways) |
| `ops/test/no-rate.test.ts` | the whole story through the real router: a manager adds an employee with no rate (`rpcCreateStaff`), two days stored with no rate, refused at payroll, re-rated from the first day with `rpcUpdateStaff`, then owed and paid; the audit rows in order (card P4-11b) |
| `ops/test/signin-limits.test.ts` | "Let them sign in" through the real router: who may press it for whom (admin for anyone, manager for an employee, nobody else, never someone switched off); the pass gets a new phone in once, past a name lock, a full address and a paused store, for 15 minutes; a PIN change and a switch-off drop the person's device tokens |
| `tests/suites/ui-signin-devices.js` | the button is on everyone switched on for an admin and on employees for a manager, its id escaped; it sends `rpcAllowSignIn` through `call` and shows the answer or the server's words |
| `ops/test/staff-change-log.test.ts` (card R9) | through the real router as `ops_app`: a rate, a role, the on/off switch both ways, the tills, a role and a rate together, a PIN set and reset, a person added by an admin and by a manager each leave exactly one row naming the acting person and the right fields; a name, email or note leaves none; a refused change leaves none; no column of any row holds a PIN hash, salt or hash bytes; by hand as `ops_app` with no setting (and an empty one), as the owner, after `SET ROLE`, and an insert by hand: the change succeeds and the row has no actor and the right database login; update, delete, truncate and a direct insert on the log, disabling, dropping or replacing the trigger or its function, the sequence and `session_replication_role` refused (`42501`); the owner can switch it off (the honest limit); every staff write in the code calls `actAs` first; `pin:set` names itself; a read call sends no setting and a staff write exactly one; migration 0023 twice and onto a database at 0022 with people gives the same catalog and logs nobody already there |
| `ops/test/owner-tools-tls.test.ts` (card K4) | `pin:set` against a database that says production: refused without `--environment production` (or with another), the PIN hash unchanged; with it, set; an unmarked database on another computer refused over TLS; no CA refused before a connection is opened; the PIN is never printed |
| `ops/test/import-tool.test.ts`, `seed-staging.test.ts`, `backup-restore.test.ts` (card R9) | the import logs each person it adds as `tool:import:sheet` (as `ops_app`), the staging seed as `tool:seed-staging` (as the owner); a restore brings the log back exactly as the copy held it, adds no row, and leaves the trigger on (*always*) recording the next change |
| `tests/suites/ui-staff-admin.js` | the entry is `opsOnly`, for admin and manager only; a manager's sheet has no rate, role, email or notes; PIN boxes are password boxes; a blank rate is "no rate set"; the PIN goes to `call` only (not the cache, a toast or storage); the preview and after-save words; the built page keeps the screen |

## History

- **Dec 12, 2026: access ticked per person** ([access](access.md), ADR-0053): adding a person gives them their role as label and its ticks; a role changed here moves the label, never the ticks; who may see rates and PINs, add a manager or let someone sign in is decided by ticks (on day one, as before).
- **Dec 6, 2026 (card R9, the owner: "log it"):** the database records every
  person added and every change of role, rate, on/off, tills or PIN, whoever
  makes it (`ops.staff_change_log`, migration 0023), and the app names who is
  acting on each of its own staff writes; the Audit log screen warns an admin
  about changes made outside the app ([ADR-0039](../adr/0039-the-app-role-may-update-only-the-columns-it-updates.md#changed-dec-6-the-owner-the-database-records-staff-changes)).
- **Dec 2026 (card R7, review A13):** the database refuses the Operations app's
  role a change to a person's `staff_id` or when they were added; role, active,
  rate and PIN stay updatable because this screen edits them ([ADR-0039](../adr/0039-the-app-role-may-update-only-the-columns-it-updates.md), which says what would lock them).
- **Dec 6, 2026 (card R5):** the *locked out* badge reads the sign-in's own
  default, a day (`login_lockout_mins` 1440), not 60 minutes, when Settings
  holds no value ([ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md#changed-dec-6-the-owner)).
- **Nov 2026 (card P4-11):** the Staff screen and its five calls, in the
  Operations app only
  ([ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)).
- **Nov 2026 (card P5-02b):** an admin's screen gets a *Till logins* section
  below the list ([till link](till-link.md)); the list and a manager's screen are unchanged.
- **Nov 2026 (card P4-11b):** a person added with no rate has their days shown
  as *no rate set* on Payroll and My Pay until a rate is applied
  ([ADR-0031](../adr/0031-a-day-with-no-rate-is-not-a-day-at-zero.md)).
- **Nov 2026 (the owner, Nov 28):** the rate box says *blank = no rate set*,
  the same words every pay screen uses.
- **Dec 2026 (card R1):** **Let them sign in** (`rpcAllowSignIn`) on an
  admin's list for everyone switched on and on a manager's for employees;
  setting a PIN and deactivating forget the person's known phones
  ([ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md)).
- **Dec 10, 2026 (card K4):** `pin:set` follows the owner's tools' rule: a
  database on this computer as before; any other only over TLS with its
  certificate checked against `OPS_DB_CA_CERT_FILE` (or `OPS_DB_CA_CERT`); it
  prints what the database says it is first, and writes to one that says
  staging or production only with `--environment` naming it
  ([hosted-deploy](../guides/hosted-deploy.md#running-the-import-and-the-check-against-the-hosted-database)).
