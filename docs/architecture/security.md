# Security

StoreOps protects pay, cash and sales figures from people who shouldn't see
them, and records who changed what. It is a staff tool for one small business,
so the design is sized to that and doesn't claim more.

## Threat model

| Protects against | Does not protect against |
|---|---|
| Staff seeing each other's pay | Someone with edit access to the Google Sheet |
| A cashier recording a payment or handover as someone else | Staff who share their PIN |
| Opportunistic PIN guessing | A determined attacker who controls the deploying Google account |
| Anonymous readers of the public pages seeing per-person or per-shift detail | |
| Script injection through text staff type into the public pages | |

The Sheet itself is the trust boundary. Anyone who can edit it can change any
number, which is why every write through the app also goes to an append-only
`audit_log` ([ADR-0014](../adr/0014-append-only-audit-log.md)).

## How a request is authorised

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant W as WebApp.gs
    participant A as Auth.gs
    participant P as Script properties
    participant M as Domain module

    B->>W: rpcLogin(name, pin)
    W->>A: login
    A->>P: lockout record for this name?
    A->>A: constant-time PIN compare
    A->>P: session:{token} = staffId, role, companies, expiresAt
    A-->>B: token
    Note over B: token kept in localStorage
    B->>W: rpcPayShifts(token, input)
    W->>A: validate(token)
    A->>P: read session, renew if past half-life
    A-->>W: session (role read from the server)
    W->>A: require(session, ['admin','payroll_admin'])
    alt wrong role
        A-->>B: FORBIDDEN
    else allowed
        W->>M: Payments.payShifts(..., actorId = session.staffId)
        M-->>B: result
    end
```

- **Login** is a name and a 4-digit PIN, compared in constant time
  (`Staff.verifyLoginCode`). Unknown names and wrong PINs return the same
  message.
- **Lockout:** `login_max_fails` failures (default 5) within
  `login_lockout_mins` (default 60) lock that name for the rest of the window.
  A successful login clears the counter.
- **Sessions** are random 32-hex tokens, stored server-side in script
  properties as `session:<token>`. The client only ever holds the opaque token.
- **Rolling expiry:** `session_hours` (default 24). Any RPC made after the
  session's half-life renews it, so someone who uses the app daily is never
  logged out mid-shift, and an idle device expires within a day.
- **Token storage** is `localStorage`, not `sessionStorage`. Mobile browsers
  discard tabs aggressively, so `sessionStorage` had staff re-entering their
  PIN all day. Logout deletes both the server session and the device copy.
- **The role always comes from the server session**, never from anything the
  client sends. The actor recorded on every write is `session.staffId`.

## Roles

Four roles. The bottom bar (My Shift, Schedule, My Pay, More) is the same for
everyone; the **More** drawer and the RPCs behind it are filtered by role.

| Capability | employee | manager | payroll_admin | admin |
|---|:-:|:-:|:-:|:-:|
| Open and close own tills; see own pay and own cash | ✓ | ✓ | ✓ | ✓ |
| Shopping list, products (create and edit), suppliers | ✓ | ✓ | ✓ | ✓ |
| Schedule shifts, cancel them, adjust hours | | ✓ | | ✓ |
| Deactivate or reactivate a product; clear or generate the list | | ✓ | ✓¹ | ✓ |
| Sales dashboard, reconcile, view commission runs and rules | | ✓² | ✓ | ✓ |
| Run the commission engine; approve or cancel proposed bonuses | | | ✓ | ✓ |
| Pay shifts and bonuses, undo a payment; create and edit rules | | | ✓ | ✓ |
| Edit actual clock times, add an ad-hoc bonus, staff list, import from staging | | | | ✓ |
| Record a cash handover on someone else's behalf | | | | ✓ |
| Hand cash to oneself | | | | (nobody, in the Operations app: card R2) |

¹ Clearing and generating the shopping list only; product activation is
manager and admin.

² In the Operations app a manager is refused the commission runs, the rules and
the paused line (card R5, below); the Sales dashboard and Reconcile stay. A
manager also has the Staff screen there (add an employee, let a person sign in,
see no pay), and corrects shifts and tills (cards R4 and R5).

The table is read from the `Auth.require` call at the top of each `rpc*` in
`WebApp.gs`, which is what actually enforces it. The drawer just hides what
a role can't use.

Cashiers add most new products, so product create and edit are open to every
role on purpose. What's new or changed is visible in `audit_log`.

### Who sees pay

In the Operations app one rule decides who sees pay (a rate, an amount owed, a
payment): `viewerCanSeePay(session)` in `ops/src/auth/roles.ts` (card R2,
review A3). An admin and a payroll admin see everyone's; a manager and an
employee only their own. Every call that answers pay, after card R2 (and
card R5, Dec 6: a manager's own day and the commissions):

| Call | admin | payroll admin | manager | employee |
|---|---|---|---|---|
| `rpcGetPaymentHistory` (History) | everyone's | everyone's | **own only** (was everyone's) | own only |
| `rpcGetPayrollOverview`, `rpcGetOwedSummary` (Payroll) | everyone's | everyone's | refused | refused |
| `rpcGetMyOwedSummary` (My Pay) | own | own | own | own |
| `rpcGetAllStaff` (rates) | everyone's | refused by the contract | refused | refused |
| `rpcGetStaffAdmin`, `rpcCreateStaff` (Staff) | rates | not callable | no rate, email, notes or cash | not callable |
| `rpcScheduleShift`, `rpcCancelScheduledShift`, `rpcAdjustAttendanceHours` (`rateAtAttendance`) | every day's rate | not callable | **own day's only** (was every day's) | not callable |
| `rpcGetWeekSchedule` | no rate (hours only) | no rate | no rate | no rate |
| `rpcEditAttendanceTimes`, `rpcPreviewRateChange` | everyone's | not callable | not callable | not callable |
| `rpcGetAttendanceDay`, `rpcCorrectAttendance`, `rpcPreviewMissedShift`, `rpcEnterMissedShift` (a day's rate, paid, owed) | everyone's | not callable | **own day's only** (card R5); an employee's or a manager's day without pay; an admin's refused | not callable |
| `rpcGetTillCorrection`, `rpcCorrectTillSession` (which commission runs cover the day) | every run | not callable | **only that a run covers the day** (card R5); an admin's till refused | not callable |
| `rpcGetProposedBonuses`, `rpcApproveBonus`, `rpcCancelBonus`, `rpcPayBonus`, `rpcPayShifts`, `rpcUndoPayment` | everyone's | everyone's | not callable | not callable |
| `rpcGetCommissionRuns` | a run's total for all staff | the same | **refused** (card R5; was the same) | not callable |
| `rpcGetCommissionRules` | every rule, with a person's own percentage where a rule is for one person | the same | **refused** (card R5; was the same) | not callable |
| `rpcGetCommissionRunPaused` (the Commissions screen's paused line) | yes or no | the same | **refused** (card R5) | not callable |
| `rpcGetMyShiftState`, `rpcGetBootstrap`, `rpcCloseShift` | own | own | own | own |
| `rpcGetAuditLog` (before/after of pay changes) | all | not callable | not callable | not callable |
| `rpcGetStaffChangeLog` (the database's record of changes to role, rate, on/off, tills, PIN; card R9) | all, rates included | not callable | not callable | not callable |
| `rpcRunBackupNow`, the nightly copy's line | counts only | not callable | not callable | not callable |
| Cash handovers (`rpcGetCashPosition` and the rest) | not pay: unchanged | | | |

Commissions are pay (the owner, Dec 6: "Commission can be hidden from
manager."; card R5). The two old calls still list a manager in the frozen
contract, so their handlers refuse one with the router's own words
(`requirePayViewer`, the same `viewerCanSeePay`), and the parity run declares
the difference inside `PAY_RULE`. A manager's own commission, once approved,
stays on their My Pay (`rpcGetMyOwedSummary`), like an employee's.

## The public pages

`?v=sales` and `?v=recon` need no login. They are for owners and partners who
shouldn't need a PIN to see how trade is going.

- **No callable surface.** The server builds the page with its data inlined,
  so nothing reachable without a session is an RPC. Changing a URL parameter
  can't fetch anything else ([ADR-0003](../adr/0003-public-pages-inline-their-data.md)).
- **Aggregates only on the sales page.** The payload is built by
  `PublicReport.buildSales`, which emits totals and per-day sums. The
  `public-report` suite asserts that no staff name, staff ID, session ID or
  sales ID appears anywhere in it.
- **The 7-day report names people on purpose.** It shows who is holding how
  much cash and the lotto pot's daily notes, because owners chasing cash need
  exactly that. It shows no pay, rates or PINs.
- **Inlined text is escaped for the HTML parser.** The page needs the
  unescaping scriptlet (`<?!= ?>`) so that the JSON arrives as an object, which
  means the parser sees it raw. `inlineJson_` writes `<` as `<`, so a note
  containing `</script>` stays text (`public-inline` suite).
- **Inputs are clamped.** `?days=` is coerced and then clamped (1–31 and
  1–365). A failed build serves an "unavailable" card, never a stack trace.
- **In the Operations app the link carries a secret** (card R2,
  [ADR-0035](../adr/0035-the-report-pages-need-a-secret-in-the-link.md)). The
  Apps Script address is long and unguessable; the Worker's is not. So both
  pages answer only a request whose `k` equals the report secret (32 random
  bytes, base64url, made by an admin's **Make a new report link**), compared
  in constant time; anything else, and any request while no secret is set, is
  one closed page (404, no script, no data, no business name, nothing saying
  whether a secret exists). A new link stops the old one at once. The secret
  lives in the `config` table as a stored secret: never listed, typed,
  returned or written to the audit log; `public_report_url` (which holds it)
  is shown and audited with its `k` hidden. A message carries the link only
  while `public_report_url` holds the current secret.

## Deployment settings that matter

From `src/appsscript.json`:

| Setting | Value | Why |
|---|---|---|
| `executeAs` | `USER_DEPLOYING` | The script reads the Sheet as its owner. Staff never need Sheet access. |
| `access` | `ANYONE_ANONYMOUS` | The public pages need it. The app itself is gated by the PIN login. |
| Scopes | spreadsheets, container UI, script triggers, external requests, user email | External requests are Clover and WhatsApp only. |

## Secrets

Clover tokens and the WhatsApp token live in the `config` tab, readable by
anyone with Sheet access, which is the same group that can already change any
figure. They are never sent to the client: no RPC returns `config` rows, and the
bootstrap RPC returns only the caller's identity and shift state. The generated [schema reference](../reference/schema.md) lists
config **keys** and never values. Deploy credentials (`CLASPRC_JSON`) are a
GitHub Actions secret.

## The Operations app's doors

The Operations app (`ops/`, not live yet) is a Cloudflare Worker over
Postgres. Every answer leaves with `nosniff`, `no-referrer`, `DENY` framing
and a content-security policy. Its ways in, and who each lets in:

| Door | Who is calling | How it is checked |
|---|---|---|
| `POST /rpc/<name>` | a signed-in person | the session token (first argument) resolved from `ops.sessions` on every call, then the contract's roles; the handler checks again ([ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)) |
| `POST /rpc/rpcLogin` | anyone | the sign-in limits below ([ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md)) |
| `POST /mcp` | an AI assistant, for one person | off unless `assistants_enabled`; a key per person and assistant, stored as a hash; read and propose tools only; a request with an `Origin` is refused; every call recorded ([ADR-0025](../adr/0025-assistants-come-in-through-mcp-and-only-propose.md)) |
| `PUT /files/receipt-original` | a signed-in person adding a receipt original | the session from `Authorization: Bearer` (the same resolution as `/rpc`); a foreign `Origin` refused; `Content-Length` checked before reading and the body read with a hard cap; the type decided by the file's bytes; nothing converted ([ADR-0026](../adr/0026-receipt-originals-are-kept-as-received.md)) |
| `GET /files/receipt-original/<id>` | a signed-in person allowed to see that original | the same header (never a URL or cookie); admin, manager and payroll admin see every original, an employee only their own of the last 7 days, and a forbidden id answers as a missing one; served with the stored type, `nosniff`, `inline` under a generated name, `private, no-store`, and `sandbox; default-src 'none'` so a hostile file cannot run script on the app's origin |
| `PUT /files/receipt-original/by-ticket/<ticket>` | an AI assistant handing over one original | the ticket only (no session or key is read): 32 random bytes answered once by the `receipt_upload_start` tool (a `propose` key, counted against its daily cap), stored as a SHA-256, valid 10 minutes, spent by the first PUT that reads a body, dead at once if its key expires or is withdrawn, its person is deactivated or the door is off; any `Origin` refused; every refused ticket the same 404 with one body, the reason only in `ops.assistant_calls` (flood-limited); then the same size cap, type-by-bytes, hash and duplicate rule as the page's upload ([ADR-0026, amended](../adr/0026-receipt-originals-are-kept-as-received.md)) |
| `/?v=recon`, `/?v=sales` | anyone with the link | the report secret in `k`, compared in constant time; otherwise the closed page (card R2, [ADR-0035](../adr/0035-the-report-pages-need-a-secret-in-the-link.md)); then as the public pages above |

### Sign-in in the Operations app

The app is on a public address, so its sign-in has more than the old app's
per-name lockout ([ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md)):

- **Three limits on phones that are not known, counted in the database on
  refused attempts only:** 5 refusals an hour lock a name; 20 an hour from
  one address (an IPv6 address as its /64) stop that address; 200 an hour in
  all pause every new phone. The address is what Cloudflare says
  (`CF-Connecting-IP`) and is kept only as a keyed hash.
- **Known phones are never locked out by a stranger:** after a sign-in the
  page keeps a device token for that person (only its SHA-256 is stored; at
  most 5 per person; dead after 180 days unused, on a PIN change and on a
  switch-off). With it, a phone has its own count (10 an hour) and is not
  stopped by the three limits.
- **"Let them sign in"** (an admin for anyone, a manager for an employee):
  one pass past every limit, for 15 minutes, used up by the next attempt.
- **One answer** for a wrong name, a wrong PIN, a switched-off person and a
  person with no PIN, at the same cost (one PIN hash each); only someone who
  typed the right PIN of a switched-off account is told it is switched off.
- **The audit log** holds the matched person's id or `unknown name` and a
  keyed hash, never what was typed; at most 30 refusals an hour per address.

What an outsider can still do, with numbers, is in the ADR: a 4-digit PIN is
not made hard to guess by this, only slower from one address.

### The Operations app's database roles

Three Postgres roles ([the local database plan](../plans/2026-11-ops-local-database.md),
`ops/contracts/roles.sql`). The Worker holds only `ops_app`'s login, and
`GET /health` refuses to call itself healthy when the link signs in as
anything else.

| Role | Used by | May |
|---|---|---|
| `ops_owner` | the migrations (`npm run db:migrate`, the staging workflow), the restore of a nightly copy, the staging seed | everything in schema `ops`: it owns it |
| `ops_app` | the Worker; the import, the old purchase list's import, `pin:set` | read every table; add rows; **update only the columns the app's code updates** ([ADR-0039](../adr/0039-the-app-role-may-update-only-the-columns-it-updates.md), listed with their reasons in `ops/src/db/app-updates.json`); delete only sessions, failed sign-ins, device tokens and sign-in counts; never change or remove an audit row |
| `ops_read` | the nightly export, the reconcile tool, a person looking | read only |

**How the owner's tools reach a hosted database** (card K4). Every tool the
owner runs with a database address (the migrations, `environment:set`, the
Sheet import, the check, `pin:set`, the old purchase list's import) connects to
a database on this computer exactly as before, and to any other only over TLS
with the server's certificate checked against the CA the owner gives
(`OPS_DB_CA_CERT`, or a path to the downloaded file in `OPS_DB_CA_CERT_FILE`;
the migrations given none check it against Node's own trusted list),
through one helper (`ops/src/db/tls.ts`). For the import, the check and
`pin:set`, no CA, or an address that asks for unchecked or no TLS, is refused
before anything is sent, and nothing they print holds the address, a password or
a host. The import and `pin:set` print what the database says it is
(`ops.environment`, [ADR-0045](../adr/0045-the-database-says-which-environment-it-is.md))
and write to one that says staging or production only with `--environment`
naming it. The restore of a nightly copy is refused anywhere but this computer,
and into a database that says staging or production.

What `ops_app` may update on the money tables, since migration 0022:

| Table | May update | Refused |
|---|---|---|
| payments | the three void columns | amount, person, date, method |
| payment items, handover items, commission runs, reconciliations, store roles | nothing | everything |
| cash handovers | status and the two void columns | amount, giver, receiver, day |
| till sessions | status, end time, and the figures a correction rewrites | who, which till, which day, the opening |
| sales | the figures | who, which till, which day |
| bonuses | status, notes | amount, person, rule, run |
| attendance | times, hours, rate snapshot, status, notes | whose day, which day |
| staff | everything the Staff screen edits, role, rate and PIN included | `staff_id`, when added |

So a bug or a leaked app login cannot rewrite a recorded amount or move a
record to another person or day without a trace; it can still do what the
app itself may (void, correct a till, change a role or a rate), and those
leave no audit row when done outside the app. The ADR lists, table by table,
what a leaked app login can still do.

**Changes to people are recorded by the database itself** (card R9, migration
0023; [ADR-0039, "Changed (Dec 6, the owner)"](../adr/0039-the-app-role-may-update-only-the-columns-it-updates.md#changed-dec-6-the-owner-the-database-records-staff-changes)).
A leaked app login can still make anyone an admin, switch people on or off,
change a rate, set a PIN hash (and so sign in as that person) or add a person:
this card records, it does not refuse. But every such change now leaves a row
in `ops.staff_change_log`, written by a trigger the app's login cannot switch
off: when (the database's clock), whose row, which of role, rate, on/off,
tills and PIN changed (old and new values; for the PIN only *that* it
changed, never a hash), the database login, the transaction, and who the app
said was acting. The app says so (`ops.actor`, set in the same transaction by
`ops/src/db/actor.ts`) on every one of its own staff writes; a row with no
one named was made outside the app, and the Audit log screen tells an admin
how many there were in the last 90 days, with a list in words.

| Who | Can still, without a trace in the change log |
|---|---|
| the app's login (`ops_app`) | nothing to people's role, rate, on/off, tills or PIN: every change is logged. It cannot update, delete, truncate or insert into the log, call or replace the trigger's function, disable the trigger, or set `session_replication_role` (each refused, `42501`). It **can** name someone else as the actor (`select set_config('ops.actor', 'S_001', true)`): the row then says "by the app as" that person, but still exists, names the fields and the login `ops_app`, and cannot be removed. |
| the owner (`ops_owner`) | switch the trigger off (`alter table ops.staff disable trigger staff_change_log`), change or delete rows of the log, or drop it: it owns the tables. The owner's login is used only by the migrations, the restore and the staging seed, and is not in the Worker. |
| a superuser | anything. |

Whoever acts, the change itself is not refused, so a person's sessions,
payments and audit rows are as before; what is new is the record and the
warning.

Receipt originals are kept in an R2 bucket that is never public. The code has
no way to erase or replace one, but a Worker binding cannot be denied that
right, so the hosted bucket carries a retention lock
([receipts](../components/receipts.md)).

## Audit

Logins (`login.success`, `login.fail` with a reason, `login.logout`), payments,
undo, handovers and voids, rule changes, product changes and every notification
write a row to `audit_log` with actor, target, before and after. Nothing in
the app updates or deletes `audit_log` rows.
