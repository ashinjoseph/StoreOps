# Operations app migration — task cards

> **Status: draft for owner review.** Read
> [the plan](2026-11-operations-app-migration.md) first: section 5 explains
> the roles, the tiers, the worker rules and the parity oracle these cards
> rely on.

**For the orchestrator:** hand a worker one card plus the worker rules from
the plan, nothing else. A card may start when every card under **Needs** is
`done`. Cards flagged *money* or *security* get a T3 review of the diff.

**For a worker:** you were given one card. Do that card only.

Cards marked `dropped` cover areas the owner deprecated (plan section 2,
"Not migrated"). Their IDs stay so other cards' references don't move; never
hand one out.

## Ledger

| ID | Card | Tier | Needs | Flags | Status |
|---|---|:-:|---|---|---|
| P0-01 | Owner answers decisions D1–D12 | owner | | | done (go-ahead Nov 26; unanswered rows use their defaults) |
| P0-02 | Till API contract v1, from the owner | owner + T3 review | | security | done (1.1.0) |
| P0-03 | Database schema contract | T3 | P0-01 | money | done |
| P0-04 | RPC contract file | T1 | | | done |
| P1-01 | Archive old audit-log rows (current app) | T2 | | | todo |
| P1-02 | Till API built (till repository) | owner | P0-02 | security | staging done and checked (Nov 23); production key to come |
| P1-03 | Vape close prefilled from the till (current app) | T2 | P1-02 | money | todo |
| P1-04 | Till API retrieval check against staging | T1 | P0-02, P2-01 | security | built and tested on fixtures; a run against staging is still to do |
| P2-01 | Scaffold `ops/` and its CI | T1 | P0-01 | | done |
| P2-02 | Migrations runner and first migration | T1 | P2-01, P0-03 | | done |
| P2-03a | Money, date and ID helpers | T2 | P2-01 | money | done |
| P2-03b | Database client and transactions | T2 | P2-02 | money | done |
| P2-04 | Audit log writer | T1 | P2-03b | | done |
| P2-04b | Audit log and payments keep the order rows were written in | T1 | P3-09b (migration number) | | done |
| P2-05 | Config and secrets access | T1 | P2-03b | security | done |
| P2-06 | Login, sessions, lockout, roles | T2 | P2-04, P2-05 | security | done |
| P2-07 | RPC router | T2 | P2-05, P0-04 | security | done |
| P2-08a | UI copy and the new transport | T2 | P2-01 | | done |
| P2-08b | UI served by the Worker; login round-trips | T2 | P2-08a, P2-07 | | done (the login screen's name list comes with P3-01) |
| P2-09a | Sheet rows into the new database (fixture loader) | T2 | P2-02 | money | done |
| P2-09 | Parity harness | T3 | P2-07, P2-09a | | done |
| P2-09b | Parity fixture: a payroll admin and an inactive person | T2 | P2-09 | | done |
| P2-10 | Staging deploy | T2 | P2-08b | security | deployed (Dec 5): the staging Worker is live and healthy; the rehearsal itself is next |
| P3-01 | Port Staff | T1 | P2-09 | | done |
| P3-02 | ~~Port ProductTypes and ProductMaster~~ | | | | dropped |
| P3-03 | ~~Product import by CSV upload~~ | | | | dropped |
| P3-04 | ~~Port ShoppingList~~ | | | | dropped |
| P3-05a | Port Attendance: schedule, hours, who am I | T2 | P3-01 | money | done |
| P3-05b | Port the open and the close: TillSessions, Sales | T3 | P3-05a, P3-08 | money | done |
| P3-05c | Port the shift state and bootstrap reads | T2 | P3-05b, P3-06 | money | done |
| P3-06 | Port CashHandling | T2 | P3-05b | money | done |
| P3-07 | Port Clover and Reconcile | T2 | P3-06, P3-08 | money | done |
| P3-07b | Give a reconcile a time budget | T1 | P3-07 | money | done |
| P3-08 | Port Notifier (WhatsApp) | T2 | P2-09 | security | done |
| P3-09a | Port Bonuses | T2 | P3-05a | money | done |
| P3-09b | Port Payments (pay, undo, owed, history) | T3 | P3-09a, P3-08 | money | done (undo is a void; the owner has still to confirm that) |
| P3-10a | Port CommissionRules | T2 | P3-09a | money | done |
| P3-10b | Port the commission engine and the weekly cron | T2 | P3-10a, P3-05b | money | done |
| P3-11 | Port the sales dashboard and insights | T2 | P3-05b | | done |
| P3-12 | Port PublicReport and the public pages | T2 | P3-07, P3-11 | security | done |
| P4-01 | Sheet export tool | T2 | P0-03 | | done (run on the real download, Nov 27) |
| P4-02 | Import tool with a rejects file | T2 | P4-01, P2-02 | money | done (run on real data locally, Nov 27; over checked TLS to a hosted database since card K4, not yet tried against the real one) |
| P4-03 | Reconcile report: Sheet against database | T2 | P4-02 | money | done (run on real data locally, Nov 27: no unexplained difference) |
| P4-04 | Dry run on a copy of production | T3 + owner | P3-12, P4-03 | money | the local dry run is done (Nov 27); the hosted rehearsal is part 2 of [the runbook](../guides/cutover.md), the owner's to run |
| P4-05 | Cutover runbook, then the switch | T3 + owner | P4-04, P4-09, P4-10 | money | the runbook is written (Dec 10: [the switch](../guides/cutover.md), on cards K1 to K5); the switch itself is the owner's |
| P4-06a | A nightly copy of every table to file storage, and a restore that has been tried | T2 | | money | done (the hosted setup has six things to do; questions for the owner, in the card) |
| P4-06b | The same tables as a read-only Google Sheet, nightly | T2 | P2-10 | | todo (needs Google credentials and the hosted setup) |
| P4-07 | Retire the Apps Script deploy | T1 | P4-05 + 30 days | | todo |
| P4-08 | The new app's own RPCs and screens: where they are listed, how they are hidden in Apps Script | T1 | P3-12 | security | done |
| P4-09 | Settings screen: an admin edits the settings | T2 | P4-08 | security | done (four things for the owner, in the card) |
| P4-10 | Schedule corrections after the fact | T3 | P4-08 | money | done (the owner confirmed its three rules, Nov 27) |
| P4-11 | Staff screen: add, change, deactivate, PINs, raises | T3 | P4-08 | security, money | done (one thing for the owner, in the card) |
| P4-11b | A day worked with no rate shows as "no rate set", not $0 | T3 | P4-11 | money | done |
| P4-12a | Correct a closed till | T3 | P4-08 | money | done (three things for the owner, in the card) |
| P4-12b | Enter a shift that was never put in the app | T3 | P4-12a | money | done (notes in the card) |
| P4-12c | Reconcile a past day again | T2 | P4-08 | money | done (three things for the owner, in the card) |
| P4-12d | The Reconcile screen shows unmeasured cards as "not verified", not as a difference | T1 | | money | done (also fixes the live app's page once it is deployed) |
| P4-13 | Audit log on a screen; a setting to pause the Monday run | T2 | P4-09 | security | done (notes in the card) |
| P4-14 | Backups, and a restore that has been tried | T2 + owner | P2-10 | money | the nightly copy runs on the hosted app (seen Dec 6 to 9); the restore of a real copy is step 2.4 of the runbook; a restore INTO a hosted database (a real recovery) is built and written down (card K5), not yet tried against the real provider |
| P5-01 | Stores and staff assignments | T2 | P4-05 | security | todo |
| P5-02a | Till link: the client and a fake till (switched off) | T2 | | security | done (nine questions for the till side, in the card) |
| P5-02b | Till link: people and stores matched, key expiry | T2 | P5-02a, P4-11 | security | done (switched off; five questions for the till side, in the card) |
| P5-03 | Vape close from the till snapshot | T2 | P5-02b, P4-05 | money | built Dec 12 on the working branch, not merged: one tap from the till's closed shift, snapshot kept, ADR-0051. E-transfer recorded (migration 0030, Dec 12). Not yet: a door-cash column of its own (it is misc cash with a note), the later-correction flag, the driver handover |
| P5-03b | Sales by channel: in store, online, delivery | T2 | P5-02b | | done (switched off; five questions for the till side, in the card) |
| P5-04 | LLM gateway: free model first, Claude behind a flag | T2 | P4-05 | security | postponed (the owner, Nov 27: assistants through MCP first) |
| P5-05a | Receipt drafts: what was read off a receipt, checked by the app | T3 | P5-12b | money | done (kinds of receipt it does not hold well, for the owner, in the card) |
| P5-05b | Review a draft beside the original: correct, confirm, void; learn signs and supplier spellings | T3 | P5-05a | money | done (notes and questions in the card) |
| P5-06 | Receipt test set through each assistant | T2 + owner | P5-05b, P5-10 | | todo |
| P5-07 | Delivery runs: spec first, then build | T3 | P5-02a | | built Dec 12 on the working branch (not merged): the owner's flow (copy in, assistant proposes, driver/manager approves, driver's screen with ETA, ID check, outcome; details wiped after 7 days). Against the fake website; needs the website's `GET /deliveries` (draft contract) to go live |
| P5-08 | Send a vape delivery to the till, on a button | T2 | P5-05, P1-02 | money | todo |
| P5-09 | Bookkeeping export of receipts, per business, in QuickBooks's layout | T2 | P5-05b | money | todo (the bookkeeper to say: bills or expenses) |
| P5-10 | Trial with Muse: can it hand over an original, and how does it connect | T2 + owner | P2-10 | security | todo (needs a public address: the hosted setup) |
| P5-11 | The MCP door: keys, read and propose rights, limits, audit | T3 | | security | done (switched off; questions for the trial and the owner, in the card) |
| P5-12a | The two businesses and the receipt inbox (originals kept) | T3 | | money, security | done (to try on a real phone; notes in the card) |
| P5-12b | The assistant's tools for the inbox: hand over an original, see one, list those waiting | T3 | P5-12a, P5-11 | security | done (questions for the trial and the owner, in the card) |
| P5-13 | Emailed invoices through the assistant | T2 | P5-05b | security | done (the scan itself is tried with Muse at the hosted rehearsal, P5-10) |
| P5-14 | Delivery planning tools for an assistant | T2 | P5-07, P5-11 | | todo |
| P5-05c | Receipts of every kind in one form: credit notes, statements, other currencies, tax inside the price, typed extra charges | T3 | P5-05b | money | done |
| P5-12c | Older receipt files move to cheaper storage; the app says which are archived | T1 | P5-12a | money | done (the storage rule itself is set at the hosted setup) |
| P5-17 | The receipt screens on a phone: cards with no inner margin clip their text; the original turns into a broken image after "Save corrections" | T1 | P5-05c | - | done |
| P5-18 | A revised invoice replaces the one it revises; the same invoice sent twice changes nothing | T3 | P5-13, P5-05c | money | done |
| P5-19 | An email that could not be read is tried once more, then waits for a person | T2 | P5-13 | - | done |
| P5-15 | Cost history from receipt lines, and price-rise flags for a manager | T2 | P5-05b | money | done (where "an item" breaks on real receipts, for the owner, in the card) |
| P5-16 | The old purchase list brought in as history | T2 | P5-05b | money | done (the owner runs the import; things to check in the real file, in the card) |
| P6-01 | Installable web app | T2 | P4-05 | | todo |
| P6-02 | Store listings: decide | owner | P6-01 | | todo |

## Layout the cards assume

```
ops/
  package.json  tsconfig.json  wrangler.toml  vitest.config.ts
  contracts/    rpc.json  schema.sql  till-api.v1.yaml      (frozen: workers never edit)
  migrations/   0001_init.sql, 0002_…sql                    (append only)
  src/
    index.ts    Worker entry: router, static files, cron
    lib/        money.ts  dates.ts  ids.ts  audit.ts  config.ts
    db/         client.ts  tx.ts
    auth/       login.ts  sessions.ts  roles.ts
    modules/    one file per ported module
    rpc/        one file per area; registers its rpc handlers
    till/       client for the till API
    llm/        gateway, providers, validators
  public/       Index.html  transport.js  public page templates
  test/         unit tests
  parity/       harness and the list of RPCs covered
  tools/        export, import, reconcile
```

Commands the cards use:

| Command | Checks |
|---|---|
| `npm --prefix ops run typecheck` | TypeScript compiles |
| `npm --prefix ops test` | Unit tests of the new app |
| `npm --prefix ops run parity -- <rpc names>` | Old and new return the same for those RPCs |
| `npm test` | The current app's suites and the docs guard still pass |

---

## Phase 0 — Contracts

### P0-01 · Owner answers decisions D1–D12 · owner
**Make:** the table in section 3 of the plan, edited to show each answer.
**Done when:** every row has an answer, and the three questions under it too.

### P0-02 · Till API contract v1, from the owner · owner + T3 review · security
The owner builds the till side from
[the till API request](2026-11-till-api-for-operations.md) and shares the
till's OpenAPI file.
**Make:** that file, copied to `ops/contracts/till-api.v1.yaml` unchanged.
**Done when:** a T3 review confirms every field in the request is present
with the stated meaning (or lists the differences for the owner), and the
file passes an OpenAPI linter.

### P0-03 · Database schema contract · T3 · money
**Read:** `docs/reference/schema.md`; `docs/architecture/data-model.md`;
ADRs 0004, 0005, 0013, 0014; decisions D2 and D4.
**Make:** `ops/contracts/schema.sql`: one table per data tab, same column
names, all in schema `ops`, plus the `ops_app` role with rights on `ops`
only. Rules:
- money `numeric(12,2)`; dates `date`; moments `timestamptz`;
- a column that can be "not measured" is nullable and has no default;
- existing text IDs stay as primary keys, so the import is lossless;
- foreign keys for every relation in the data model;
- new tables: `stores`, `staff_stores`, `sessions`, `login_failures`;
- every operational table gets `store_id`, defaulting to the one store;
- `audit_log` can be inserted into, never updated or deleted;
- the deprecated tabs are left out: `product_master`, the three
  `product_*_detail` tabs, the `_pm_*_staging` tabs, `suppliers`,
  `order_catalog`, `shopping_list`, `pos_extracted`, `clover_batches`
  (plan section 2, "Not migrated").
**Done when:** the file loads into an empty Postgres with no errors, and
every column in `schema.md` is either present or listed in a "left out, and
why" comment at the top.

### P0-04 · RPC contract file · T1
**Read:** `scripts/docs/codemap.js` (it already parses every RPC).
**Make:** `scripts/docs/rpc-contract.js`, `ops/contracts/rpc.json`: for each
RPC its name, parameter names, allowed roles, whether it needs a session, and
`"migrate": false` for the 21 whose module is deprecated (`ProductMaster`,
`ProductTypes`, `ShoppingList`, `Suppliers`, `OrderCatalog` in the code map's
module column).
**Done when:** the file lists all 62 RPCs, 41 to migrate and 21 not, and
matches the RPC table in `docs/reference/code-map.md`; `npm test` passes.

## Phase 1 — Quick wins on the current app

### P1-01 · Archive old audit-log rows · T2
**Read:** `src/AuditLog.gs`; `src/Setup.gs` (`onOpen` only); ADR-0014.
**Make:** a menu item that moves `audit_log` rows older than a configurable
number of months to an `audit_log_archive` tab, in one read and one write.
Rows are moved, never deleted. Tests in `tests/suites/`.
**Done when:** `npm test` passes; the new assertions were seen failing first;
the docs steps in `AGENTS.md` are done.
**Don't:** change how audit rows are written.

### P1-02 · Till API built · owner · security
Lives in the till platform's repository; built by the owner. Implements
`ops/contracts/till-api.v1.yaml`. A staging key, on invented data, comes
first; then a production key.
**Done when:** the check at the end of the till API request passes for one
real closed day.

### P1-03 · Vape close prefilled from the till · T2 · money
Only if D9 says yes. On the current Apps Script app.
**Read:** `src/Clover.gs` (the pattern to copy: never throws, returns
`{ok:false,error}`); `src/TillSessions.gs` (`close_`); `src/Index.html`
function `openShiftForm`; `docs/components/shifts-and-close.md`.
**Make:** `src/TillApi.gs`; a config flag `till_api_enabled`, default off;
the vape close sheet shows the till's figures prefilled and editable, with a
note of where they came from. Takings are the `*_total` fields of
`takings`. The till's `expected` includes `door_cash`; show door cash as its
own line so the cashier sees why expected is higher.
**Done when:** with the flag off nothing changes (existing suites pass
untouched); with it on and the API failing, the close still works by hand;
`npm test` passes with new assertions seen failing first.

### P1-04 · Till API retrieval check against staging · T1 · security
**Read:** `ops/contracts/till-api.v1.yaml`; `docs/plans/2026-11-ops-local-database.md`
("The till, while building").
**Make:** `ops/tools/till-check.ts`: with `TILL_API_BASE_URL` and
`TILL_API_KEY` from the environment, call every `GET` in the contract
(stores; then for each store: staff, shifts for yesterday, sales for the
last 7 days, products, suppliers and open orders); validate each answer against the contract's schemas; print counts
and any schema differences. Never print the key. Never call `POST`.
**Done when:** against the till's staging it reports every endpoint
answering and matching the contract, or lists each difference for the owner;
pointing it at another staging is a change of `TILL_API_BASE_URL` only; a
test with a faked `fetch` shows a missing required field is reported.

## Phase 2 — Foundation

### P2-01 · Scaffold `ops/` and its CI · T1
**Read:** `.github/workflows/ci.yml`, `deploy.yml`, `test-deploy.yml`.
**Make:** the `ops/` layout above with an empty Worker that answers
`GET /health`; a typecheck, a test runner with one passing test; a CI job
that runs both, with a Postgres service container as in
`docs/plans/2026-11-ops-local-database.md`. Add `paths: ['src/**']` to the
two deploy workflows so changes under `ops/` or `docs/` no longer push the
current app.
**Done when:** `npm --prefix ops run typecheck` and `npm --prefix ops test`
pass; `npm test` passes; CI is green.
**Don't:** add a framework beyond a small router; add any paid service.

### P2-02 · Migrations runner and first migration · T1
**Read:** `ops/contracts/schema.sql`; `docs/plans/2026-11-ops-local-database.md`.
**Make:** `ops/db/compose.yml`, `ops/db/init/01-roles.sh`, `ops/.env.example`
and the `db:*` commands, as in the spec; `ops/migrations/0001_init.sql` (the
contract, verbatim); `ops/src/db/migrate.ts` that applies numbered files once
each, in order, as `ops_owner`, and records them; a test helper that gives
each test file its own database copied from a migrated `ops_template`.
**Done when:** the checks at the end of the spec pass locally and in CI;
`db:reset` twice in a row gives no error and every table from the contract.

### P2-03a · Money, date and ID helpers · T2 · money
Split from P2-03 (Nov 26) so it can run before the database exists.
**Read:** `src/Util.gs`; ADR-0004.
**Make:** `ops/src/lib/money.ts`, `dates.ts`, `ids.ts`: the same functions
as `Util.gs`, same names where sensible.
**Done when:** unit tests cover every exported function of `Util.gs` with the
same inputs and outputs, checked against the real `Util.gs` loaded in the
test, including rounding at half cents, the Toronto business day across
midnight and across a clock change, and both ID styles.

### P2-03b · Database client and transactions · T2 · money
**Read:** `docs/plans/2026-11-ops-local-database.md`.
**Make:** `ops/src/db/client.ts`, `ops/src/db/tx.ts` (run a function in one
transaction; lock a row for update). `numeric` comes back as a string from
the driver: convert at this boundary, `NULL` stays `null`.
**Done when:** tests show a rolled-back transaction leaves no row; two
connections locking the same row, the second waits; a `NULL` money column
reads as `null`, never 0.

### P2-04 · Audit log writer · T1
**Read:** `src/AuditLog.gs`; ADR-0014.
**Make:** `ops/src/lib/audit.ts` with `write({actorId, action, targetType,
targetId, before, after, details})`, usable inside a transaction.
**Done when:** tests show a row is written; an update or delete on
`audit_log` is refused by the database.

### P2-04b · Audit log and payments keep the order rows were written in · T1
Found Nov 26: the Sheet kept audit rows in the order they were appended. The
new table has no such order: rows written in the same second sort by a random
id suffix, so "what happened first" within one change can't be told (a test
that assumed otherwise failed one run in three).
**Make:** a migration adding `seq bigint generated always as identity` to
`ops.audit_log`; `audit.recent` and anything else that lists audit rows
orders by it; the parity harness lists `audit_log.seq` as a new-only column;
tests that read audit rows order by it.
**Done when:** a test writes 1,000 rows in one statement and in ten
transactions and reads them back in exactly the order written; parity and
the suites pass.
**Done (Nov 26):** migration `0004_written_order.sql` adds `seq` to
`audit_log` and to `payments` (the Payments port had ordered same-second
payments by Postgres's internal row position, which a dump and restore, such
as the move to Supabase, would not keep). The log reader returns the newest
rows by `seq`, as the Sheet's last rows read upwards.

### P2-05 · Config and secrets access · T1 · security
**Read:** `docs/reference/schema.md` (the config section).
**Make:** `ops/src/lib/config.ts`: non-secret settings from the `config`
table with the same keys and defaults as today; secrets (anything ending
`_token` or `_key`) from Worker secrets only, never from the table.
**Done when:** tests show a blank value falls back to its default, and asking
the table for a secret key throws.

### P2-06 · Login, sessions, lockout, roles · T2 · security
**Read:** `src/Auth.gs`; `src/Staff.gs` (`verifyLoginCode_`);
`docs/architecture/security.md`; ADR-0002; `tests/suites/rpc-guards.js`.
**Make:** `ops/src/auth/login.ts`, `sessions.ts`, `roles.ts`: same rules as
today. Store a hash of the token, not the token. PINs are stored hashed:
the contract has no PIN column, so this card adds one by migration
(`staff.pin_hash`, a slow salted hash; never the PIN).
**RPCs:** `rpcLogin`, `rpcLogout` (parity is added for these in P3-01, once
the harness exists).
**Done when:** tests cover: right PIN, wrong PIN and unknown name give the
same message; lockout after the configured failures and release after the
window; rolling renewal past half-life; logout; `requireRole` refusing a
wrong role; a role sent by the client being ignored.

### P2-07 · RPC router · T2 · security
**Read:** `ops/contracts/rpc.json`; `src/WebApp.gs` lines for `_session` and
three sample RPCs.
**Wire format (fixed; P2-08a's transport speaks it):** `POST /rpc/<name>`,
JSON body `{"args": [...]}` with the arguments exactly as the page passed
them (the session token first, where the RPC takes one). Answer:
`{"ok": true, "result": …}` (an undefined result is `null`), or
`{"ok": false, "error": {"message": "…"}}` where the message is the thrown
error's message, as `google.script.run`'s failure handler gets it today. A
thrown RPC error is HTTP 200; a bad body is 400; an unknown name is 404; an
RPC marked `migrate: false` in the contract is 404 with message
`NOT_MIGRATED`.
**Make:** `ops/src/rpc/router.ts`: that endpoint; looks the name up in the contract; applies the session and role
rule from the contract before calling the handler; maps `NOT_LOGGED_IN` and
`FORBIDDEN` to the same error text the UI checks for today. An RPC with no
handler yet answers "not ported".
**Done when:** tests show a role-restricted RPC refuses the wrong role from
the contract alone, with no handler code involved; an unknown name is a 404;
dates in results arrive as ISO strings.

### P2-08a · UI copy and the new transport · T2
Split from P2-08 (Nov 26) so it can run before the router exists.
**Read:** `scripts/docs/screenshots.js` (its `google.script.run` shim);
in `src/Index.html` only the functions `call`, `cachedCall`, `handleRpcError`;
`doGet` in `src/WebApp.gs` (what the template is given).
**Make:** `ops/public/transport.js` giving the page a `google.script.run`
that speaks P2-07's wire format; a build step, runnable with Node built-ins
only, that writes the page for the Worker from `src/Index.html`, unchanged
apart from loading the transport, resolving the template tags, and removing
the `shopping`, `suppliers` and `products` entries from `MORE_ITEMS`; the UI
suites (`tests/suites/ui-*.js`, except `ui-picker` and `ui-products`) run
against the built copy as well. The built page is generated, not committed.
**Done when:** the UI suites pass against both copies; the built page's
drawer has no Shopping List, Suppliers or Product Master entry; tests with a
faked `fetch` show success, a thrown RPC error, a 404 and a network failure
each reach the right handler.

### P2-08b · UI served by the Worker; login round-trips · T2
**Make:** the Worker serves the built page at `/` and its static files.
**Done when:** the login screen loads from the Worker locally and a login
round-trips through `/rpc/rpcLogin`.

### P2-09a · Sheet rows into the new database · T2 · money
Added Nov 26: the part of the parity harness that doesn't need the router,
and the same translation the production import (P4-02) will use.
**Make:** `ops/src/import/sheet-to-db.ts` (Sheet cells to contract rows, by
header name; blank stays `NULL`; a row that doesn't fit is a reject with its
tab, row and column but never its value); `ops/src/import/load.ts`;
`ops/test/helpers/fixture.ts` (`loadFixture(db)`: the old runtime's fictional
data, loaded into a test database).
**Done when:** the whole fixture loads with zero rejects; per table, row
counts match the Sheet; per money column, sums match to the cent and blank
counts equal `NULL` counts; a tampered fixture gives exactly the planted
rejects.

### P2-09 · Parity harness · T3
**Read:** `scripts/docs/runtime.js`, `scripts/docs/fixtures.js`; plan
section 5, "The oracle".
**Make:** `ops/parity/`: freeze the clock for both sides; seed the old
runtime; copy its sheets into the new database through the same column
names; call one RPC on both; compare, ignoring generated IDs and timestamps;
for write RPCs also compare the rows each side wrote. A list file names the
RPCs covered so far.
**Done when:** `npm --prefix ops run parity -- rpcGetStaffDirectory` passes
against a trivial ported handler, and deliberately breaking that handler
makes it fail with a readable diff.

### P2-10 · Staging deploy · T2 · security
**Owner's decision (Nov 26): staging runs locally for now.** The app and the
database both run on the owner's computer, reached over the Wi-Fi; the steps
are in [docs/guides/cutover-dry-run.md](../guides/cutover-dry-run.md),
section 7. That covers the dry run on real data and the day of use beside
the live app (P4-04). This card is not dropped: the hosted pieces it sets up
(the deployed Worker, the secrets, the Monday schedule, the hosted database's
connection limits and speed) are not exercised locally, so one hosted
rehearsal on the same kind of database as production is still needed before
the switch (P4-05).
**Read:** `docs/plans/2026-11-ops-local-database.md` ("Flip to Supabase"),
and [the hosted setup checklist](../guides/hosted-setup-checklist.md), which
gathers what every later card asked of the hosted side (the two storage
buckets and their rules, the keys, the schedules, what to try).
**Needs from the owner:** a Cloudflare account; a fresh Supabase project in
the slot freed from the till's staging, with the role script run and `ops`
kept out of the exposed schemas; secrets.
**Make:** a workflow that deploys `ops/` to a staging URL on push to the
working branch, runs migrations first as `ops_owner`, and never touches
production; a weekly cron request so the free project isn't paused while
idle; `TILL_API_BASE_URL` and `TILL_API_KEY` set for the till's staging.
**Done when:** the staging URL serves the login page and `/health`; the
spec's checks pass against Supabase as `ops_app`; the report names every
paid service this turned on and its expected cost.
**Built (Dec 5).** The owner made the hosted pieces: a Supabase project
(Postgres 17, the three roles, an empty schema `ops`), a Hyperdrive link
(now signing in as `ops_app`, caching off: both checked), the two buckets and
the GitHub secrets. The workflow `ops-staging-deploy.yml` deploys the Worker
`storeops-ops-staging` on a push that changes `ops/` or a page under `src/`:
preflight, the app's checks, the two staging buckets, the migrations as
`ops_owner` over a verified TLS connection, the deploy, then a health gate.
`/health` now answers 503 in words when the database link signs in as
anything but the app's role. The Worker's daily schedule always reads the
database, which keeps a free project from being paused. Production cannot be
deployed: its database id is a placeholder and no workflow deploys without
`--env staging`. The owner's guide:
[The hosted staging deploy](../guides/hosted-deploy.md).
**First green run (Dec 5).** All 20 migrations applied as `ops_owner` over a
verified connection (38 tables, no people yet), the two staging buckets
made, the Worker `storeops-ops-staging` deployed with its four schedules,
and its `/health` answered healthy as the app's own role. Three earlier runs
stopped safely before touching anything: the certificate missing, the
migration secret still naming `postgres`, then a refused password; the
preflight now names each of those mistakes in words.
**The fictional store (P2-10b, Dec 5; the owner: "load the fictional store
first").** Switched on by the repository variable `OPS_STAGING_SEED` =
`fictional`: the workflow loads the repo's fictional store into the EMPTY
staging database through the import's own path (a database that holds
anything is never touched), every fictional person with the PIN the owner
chose (`OPS_STAGING_SEED_PIN`, hashed with `OPS_STAGING_PIN_PEPPER`), marks
the load with an audit row, switches WhatsApp off, and then signs in once at
the deployed address to prove the pepper matches the Worker's. No value loads
real data. Found on the way and fixed at landing: the sign-in page took
exactly 4 digits though the server takes 4 to 8; in the Operations app it now
takes 4 to 8. How to empty the staging database again before the real copy
is in [the guide](../guides/hosted-deploy.md).
**Open, for the owner:**
1. **Workers Free allows 10 ms of CPU per request and five schedules per
   account.** A PIN check and the nightly copy may each go over 10 ms; the
   rehearsal will show it. The fix is Workers Paid (US$5 a month). Staging
   uses four schedules, so production's four need the paid plan or staging's
   removed.
2. Without `PIN_PEPPER` on the Worker, sign-in answers "SERVER_ERROR", not a
   sentence. The guide says what it means; a plainer message is a small
   later change.
3. **The first person on an empty hosted database:** `pin:set` refuses a
   database that is not local, so the rehearsal needs either the fictional
   fixture loaded or the real export imported (the dry run, P4-04).
4. The database is in `us-west-2`; the store is in Toronto. It can only be
   changed by making a new project.

## Phase 3 — Port, module by module

Every card in this phase has the same shape. **Make:** `ops/src/modules/<name>.ts`
(functions that take a `Db`), `ops/src/rpc/handlers/<area>.ts` (one
`RpcHandler` per RPC, registered in `ops/src/rpc/registry.ts`), tests in
`ops/test/`, and parity cases in `ops/parity/cases/<area>.ts` (added to
`cases/index.ts`). **Done when:** typecheck and tests pass;
`npm --prefix ops run parity -- <the RPCs named>` passes with no exemption
the orchestrator hasn't agreed; the matching suite in `tests/suites/` has
been ported assertion for assertion (list any you could not port, and why).

A parity case is a few lines:
```ts
parityCase("rpcGetCashPosition", { as: "manager" }),
paritySequence("a handover shows in the history", { as: "S_003", writes: ["cash_handovers", "cash_handover_items", "audit_log"] }, [
  step("rpcRecordCashHandover", { args: [{ /* input */ }] }),
  step("rpcGetCashHandoverHistory", { args: [20, "S_003"] }),
]),
```
A write case declares every table it changes; a table changed and not
declared fails the case. A handler with no parity case fails the run.

A sign-in lasts 24 hours and the harness signs each caller in when the case
starts. A case that moves the clock further than that must keep its callers
signed in (call `rpcGetMe` as them along the way, or `rpcLogin` at the new
time and use that token). A step called as a fixture person and answered
`NOT_LOGGED_IN` on both sides fails the case unless it says
`expect: "signed_out"`: two equal refusals compare nothing (found Nov 26:
nine dashboard cases had passed that way).

Rows that the Sheet listed in the order they were appended are read
`order by seq` (`audit_log`, `payments`, `sales`,
`cash_handovers`, `commission_runs`, `validation_results`: 0004 to 0008).
A table that needs the same gets a `seq` column the same way; never order
by Postgres's own row position (`ctid`, `xmin`).

Where the schema stores a day and the Sheet held a date-time, the old RPC
answers with a time of day the new one cannot have. Such a field is named
in `ops/parity/day-only.ts` with its reason and is compared as its Toronto
day on both sides (so far: `handedOn`, `weekEnd`, `periodEnd`). The orchestrator adds to that list,
not a card.

Five old RPCs return a `Date` (`rpcGetAllStaff` `startDate`; `rpcCreateBonus`,
`rpcApproveBonus`, `rpcCancelBonus` and `rpcScheduleShift` date fields).
`google.script.run` can't carry one, so the page gets `null` there today, and
the harness compares against that. Return `null` in those fields and list
them in the report; whether to send the real date is the owner's call later.

### P3-01 · Staff · T1
**Read:** `src/Staff.gs`.
**RPCs:** `rpcGetActiveStaffForLogin`, `rpcGetStaffDirectory`,
`rpcGetAllStaff`.
Also add `rpcLogin` and `rpcLogout` from P2-06 to the parity list.

### P3-02, P3-03, P3-04 · dropped
Product master, product import and shopping list are deprecated (plan
section 2, "Not migrated"). Not ported.

### P3-05 · Shift core, in three cards (split Nov 26: about 2,000 lines of old code)
- **P3-05a · Attendance:** `rpcGetMe`, `rpcGetWeekSchedule`, `rpcScheduleShift`,
  `rpcCancelScheduledShift`, `rpcAdjustAttendanceHours`, `rpcEditAttendanceTimes`.
- **P3-05b · The open and the close:** `rpcOpenShift`, `rpcCloseShift`, and
  `rpcNotifyShiftOpen` (it reads the open session, so it lives here, on top of
  P3-08's sender). The close is one transaction: session, sales row, attendance.
- **P3-05c · Shift state:** `rpcGetMyShiftState`, `rpcGetBootstrap` (they also
  read cash handling, so they follow P3-06). Done Nov 26. Each makes 13 or 14
  database statements per page load, whatever the amount of data; if the
  first screen feels slow on staging (P2-10), this is the place to look.

The notes below apply to whichever of the three touches that code.

### P3-05 (original card) · Attendance, TillSessions, Sales · T2 · money
**Read:** `src/Attendance.gs`, `src/TillSessions.gs`, `src/Sales.gs`
(skip `getDashboard_` and `buildInsights_`); ADRs 0005, 0006, 0008;
`tests/suites/lotto-payout.js`, `sales-cards.js`, `wiring.js`.
**RPCs:** `rpcGetMyShiftState`, `rpcGetBootstrap`, `rpcGetMe`, `rpcOpenShift`,
`rpcCloseShift`, `rpcGetWeekSchedule`, `rpcScheduleShift`,
`rpcCancelScheduledShift`, `rpcAdjustAttendanceHours`, `rpcEditAttendanceTimes`.
**Note:** the three modules call each other; port them together. The close
is one transaction: session, sales row, attendance.
Settings read oddly here (found by P2-05; keep the behaviour): the opening
floats and `lotto_reserve_default` use `Number(x) || 0`, so read them with
`config.value` and that expression, not `config.number`; `<company>_card_split`
is true unless the trimmed, lower-cased value is `false`, and `Sales.gs`
defaults it to true for both companies while `Setup.gs` says false for cstore.

### P3-06 · CashHandling · T2 · money
**Read:** `src/CashHandling.gs`; `tests/suites/cash-handling.js`,
`rpc-guards.js` (cash sections).
**RPCs:** `rpcGetCashPosition`, `rpcRecordCashHandover`,
`rpcVoidCashHandover`, `rpcGetCashOutstandingFor`, `rpcGetCashHandoverHistory`.
**Note:** `record` runs in one transaction and locks the cashier's row first.
`cash_handover_stale_days` treats a negative or zero as 7 (its own rule,
not `config.number`).
Item ids written in a loop must not collide (the old `newId` can repeat
within a second, and the new table has a primary key): give each item a
suffix that includes its position in the batch.
Add a test where two handovers for the same person run at once and the
second sees the first.

### P3-07 · Clover and Reconcile · T2 · money
**Read:** `src/Clover.gs`, `src/Reconcile.gs`; ADRs 0004, 0007;
`tests/suites/reconcile.js`, `link.js`.
**RPCs:** `rpcReconcileDay`, `rpcGetReconciliation`.

### P3-07b · Give a reconcile a time budget · T1 · money
Found Nov 26: a reconcile asks Clover for up to 50 pages per merchant and
sends one WhatsApp message per recipient, each with a 10-second limit, all
inside one database transaction that also holds the day's lock. If Clover is
slow, a reconcile could hold both for many minutes (worst case about 17).
The current app has the same shape but no transaction to hold.
**Make:** one deadline for the whole reconcile (proposed: 25 seconds for
Clover in total; past it the day is recorded as `clover_unavailable`, as a
failed request is today), checked before each request; the WhatsApp sends
keep their own limit.
**Done when:** a test with a Clover stub that answers slowly ends within the
budget, records `clover_unavailable`, and still sends the report.
**Done (Nov 26):** all of one reconcile's Clover requests share 25 seconds.
With nothing left no request starts, and a request gets no longer than what
is left. Out of time is a failed request: the till is recorded
`clover_unavailable` with its Clover figures blank (never partial totals),
and the WhatsApp report still goes. Worst case for the transaction is now
about 25 seconds for Clover plus 10 seconds per WhatsApp recipient.

### P3-08 · Notifier (WhatsApp) · T2 · security
**Read:** `src/Notifier.gs`; `tests/suites/notifier.js`;
`docs/guides/whatsapp-templates.md`.
**RPCs:** `rpcCheckWhatsApp` (`rpcNotifyShiftOpen` moved to P3-05b: it reads the open session). The module also ports `sendOp` and `notify`, which the close, payments and commissions call.
**Note:** the token comes from a Worker secret. No test may call Meta. Leave
out the `shopping_list` message and its template key; the shopping list is
deprecated (also drop it from the list `diagnose` checks).

### P3-09 · Payments and Bonuses, in two cards (split Nov 26: about 1,000 lines of old code)
- **P3-09a · Bonuses:** `rpcGetProposedBonuses`, `rpcApproveBonus`, `rpcCancelBonus`, `rpcCreateBonus`.
- **P3-09b · Payments:** `rpcGetPayrollOverview`, `rpcGetOwedSummary`, `rpcGetMyOwedSummary`,
  `rpcPayShifts`, `rpcPayBonus`, `rpcUndoPayment`, `rpcGetPaymentHistory`. It calls Bonuses and
  the Notifier, so it follows both.

### P3-09 (original card) · Payments and Bonuses · T2 · money
**Read:** `src/Payments.gs`, `src/Bonuses.gs`; ADR-0011;
`docs/components/payroll.md`.
**RPCs:** `rpcGetPayrollOverview`, `rpcGetOwedSummary`, `rpcGetMyOwedSummary`,
`rpcPayShifts`, `rpcPayBonus`, `rpcUndoPayment`, `rpcGetPaymentHistory`,
`rpcGetProposedBonuses`, `rpcApproveBonus`, `rpcCancelBonus`, `rpcCreateBonus`.
**Note:** the current app has no payroll suite. Write one first, against the
old runtime, covering oldest-first, overpayment, the mismatch guard and undo;
then port. Each payment is one transaction with a lock on the staff row.
**Undo (found in the schema review):** today `Payments.undo` deletes the
payment and its item rows and audits it. The new database refuses the app
any delete on money tables. Proposed, pending the owner: a migration adds
`voided_at`, `voided_by` and `void_reason` to `payments`; undo sets them,
and every read leaves voided payments out, so each RPC answers as today and
the record stays. Item ids written in a loop must not collide (see P3-06).

### P3-10 · CommissionRules, Commissions, weekly cron · T2 · money
**Read:** `src/CommissionRules.gs`, `src/Commissions.gs`; ADRs 0011, 0013;
`tests/suites/commission-fixed.js`.
**RPCs:** `rpcGetCommissionRuns`, `rpcRunCommissionEngine`,
`rpcGetCommissionRules`, `rpcCreateCommissionRule`, `rpcUpdateCommissionRule`.
**Make also:** a cron handler that runs the previous week on Mondays.

### P3-11 · Sales dashboard and insights · T2
**Read:** `src/Sales.gs` (`getDashboard_`, `buildInsights_`);
`tests/suites/sales-insights.js`, `perf.js`, `wiring.js`.
**RPCs:** `rpcGetSalesDashboard`.
**Note:** aggregate in SQL where it is simple; keep the insight rules as
ported functions so the same tests apply.

### P3-12 · PublicReport and the public pages · T2 · security
**Read:** `src/PublicReport.gs`; `src/WebApp.gs` (`doGet`, the two page
functions, `inlineJson_`); ADR-0003; `tests/suites/public-*.js`,
`routing.js`, `template-guard.js`, `parity.js`.
**Make:** `GET /?v=sales` and `GET /?v=recon` served with the payload
inlined and `<` escaped. No RPC is reachable without a session.
**Done when (extra):** the hostile-note test from `public-inline.js` passes.
**Done (Nov 26).** `/?v=recon` and `/?v=sales` are served by the Worker: no
session, one read-only transaction, the payload inlined with `<` escaped,
no caching, not indexable, not frameable, and a content policy that lets the
page load nothing and call nothing. The payload is the current one, field
for field. After changing `src/Public*.html`, run
`npm --prefix ops run build:ui` (typecheck, test and parity do it too).
**What these pages show to anyone with the link, today and in the new app**
(for the owner to confirm; nothing was added or removed):
- the 7-day report names each person holding cash, with the amount and how
  long; names the cash manager; lists each handover with who gave, who
  received, who recorded it, the amount and the typed note; and shows the
  note a cashier typed with a lotto count;
- the sales page shows totals only: no names, ids or notes.
**Kept as it is, and wrong:** each lotto count is shown under the day before
its close (the old code reads the day as UTC). Fix after cutover, in both
the page's eyes at once.
**Not built:** a limit on how often the pages can be requested. Each 7-day
report costs about 11 database queries with nobody signed in; a Cloudflare
rate rule on `/` with `v` set belongs in P2-10 (staging).

## Phase 4 — Data and cutover

### P4-01 · Sheet export tool · T2
**Make:** `ops/tools/export-sheet.ts`: one file per tab from a downloaded
workbook, values exactly as stored (blank stays blank, dates as dates).
Export every tab, deprecated ones included: the export is also the archive.
**Done when:** run on the fixture workbook, row counts match the workbook.
**Done (Nov 26):** `npm --prefix ops run export:sheet -- <workbook.xlsx> <out-dir>`
writes one JSON file per tab and a `manifest.json` with checksums. It reads
the .xlsx with Node's built-ins only (no new dependency), prints counts and
never a cell value, and refuses anything it cannot read in full. A date
cell is a wall-clock time in Toronto and becomes that instant; a blank
stays blank. The fixture workbook reads back cell for cell and loads into
the database exactly as the fixture itself does.
**Not yet verified: a real Google download** (only workbooks written by
the tests). On the owner's first real export, check:
1. it completes, and the tab count and each tab's row count match the Sheet
   (hidden tabs included);
2. date columns arrive as dates, not plain numbers (the tool's table shows
   a `dates` count per tab);
3. no tab shows `errors` or unexpected `formulas`;
4. a few known cells by eye: a date, a time, a blank, a figure with cents,
   an id with leading zeros.
One limit, by nature: a time inside the repeated hour of the November clock
change is read as the first of the two.

### P4-02 · Import tool with a rejects file · T2 · money
**Read:** `ops/contracts/schema.sql`; ADR-0004.
**Make:** `ops/tools/import.ts`: loads the export in foreign-key order inside
one transaction, skipping the deprecated tabs listed in P0-03; blank becomes `NULL`; any row that fails goes to
`rejects.csv` with its tab, row number and reason.
From the schema review, the import must also: reject a figure that doesn't
survive the round trip to 2 decimals (Postgres rounds silently); lower-case
enum values such as `Closed` before insert, rejecting anything still
outside the set; leave out secret config keys, `staff.login_code` and the
seeded placeholder rule `CR_001` when it is inactive and unused; turn each
`staff.login_code` into `staff.pin_hash` with P2-06's hashing (the plaintext
never reaches the database); map
`commission_runs.week_end` (stored as Sunday 23:59:59) to its Toronto date.
Duplicate item ids (found by P2-09a): `payment_items` and
`cash_handover_items` can hold two rows with the same `item_id`, because the
old id is a one-second stamp plus three random characters and a payment
writes many items at once. A duplicate there is never rejected (it is
money): the later row is re-keyed (`<id>-d2`, `-d3`…), loaded, and listed
in the report. Build on `ops/src/import/sheet-to-db.ts` and `load.ts`.
Open, for the owner: an open till session holds 0, not blank, in its closing
columns; the proposal is to import those as `NULL` for rows still open.
**Done when:** the fixture imports with zero rejects; a workbook with a
broken row produces exactly one reject and loads the rest; each rule above
has a test.
**Done (Nov 26):**
`npm --prefix ops run import:sheet -- <export-dir> [--dry-run] [--report <dir>] [--accept-rejects <n>] [--open-sessions-blank]`,
with `OPS_DB_APP_URL` and `PIN_PEPPER` in the environment (never printed; it
reads no `.dev.vars`, so a stray local file cannot supply a fake pepper at
cutover). It runs as `ops_app`, which cannot delete. How it behaves:
- It checks every tab file against the manifest's checksum, that every
  migration is applied, and that every table it loads is empty; otherwise it
  refuses. It never deletes or truncates.
- One transaction, each tab top to bottom (so `seq` is the Sheet's order).
- **It commits only when the number of rejects equals `--accept-rejects`
  (default 0).** Otherwise it rolls back, writes `rejects.csv` and
  `import-report.json`, and exits 1: the database stays empty and the run
  can be repeated. `--dry-run` always rolls back.
- The reports hold tab, Sheet row, column and reason; never a cell value.
- A row with no id but other cells is a reject (it used to be skipped).
- Duplicate ids are re-keyed (`-d2`, `-d3`…) in `payment_items`,
  `cash_handover_items` and, by a ruling on landing, `audit_log` (same kind
  of id, four rows per close, nothing refers to them). A duplicate id in any
  other table rejects the later row: those rows have children.
- `PIN_PEPPER` must be the Worker's real secret, or nobody can sign in.
**For the dry run on real data (P4-04), expect rejects from:** figures with
more decimals than cents; text in a number or date column; a time typed
into `scheduled_start`/`scheduled_end` (they are text `HH:MM`); a status or
method outside the allowed words; rows pointing at a deleted person or
shift (each takes its children with it); duplicate ids in `bonuses`,
`payments`, `cash_handovers`, `validation_results`; a sales row with both
card shapes filled; a row with no id. An error cell (`#REF!`) in a loaded
tab, or an unknown tab, stops the import. A login code stored as a number
loses its leading zeros (`0123` reads as `123`) and is counted in the report.

### P4-03 · Reconcile report · T2 · money
**Make:** `ops/tools/reconcile.ts`: per table and per month, row count and
the sum of every money column, Sheet beside database, with differences.
**Done when:** it reports zero differences on the fixture, and a planted
one-cent change is reported. Optional: if the owner provides a one-off cstore
ePOS export, a second report compares its card totals with the Sheet's
cstore `card_total_sales` per day.
**Done (Nov 26):**
`npm --prefix ops run reconcile:import -- <export-dir> --import-report <import-report.json> [--out <dir>]`,
with `OPS_DB_READ_URL` in the environment (the read-only role; never
printed). It reads the export, the import's report and `rejects.csv`, and
the database in one read-only snapshot, and exits 0 only when there is no
unexplained difference. What it checks:
- every row and every column the Sheet has, matched by id: money to the
  cent, dates by their Toronto day, times to the instant, blank against
  blank (a blank that became 0 is a difference even though no sum changes);
- per table and per month: row counts, the sum of every money column
  (added in whole cents, never as fractions), and the count of blanks;
- the order of rows, for the tables that keep it;
- nothing extra in the database; no secret setting loaded; a PIN hash set
  for exactly the people who had a login code, and never the code itself;
- the import's own report: every rejected or left-out row it lists must be
  a real row of the export, and the totals must add up.
It computes the Sheet's side with its own arithmetic, not the importer's
code (a test forbids the import), so a mistake in the importer cannot
cancel out. Rows the import rejected or left out on purpose are listed
separately with the money they carry. The report shows sums per month and
the size of a difference in cents; it never shows a name, a note, a pay
rate or a row's figures.
**Limits:** it compares the export with the database, not the live Sheet
with the export (the export tool's first-run checks cover that); it cannot
verify a PIN without the secret; and a row the import rejected is listed,
not judged: the owner reads that list. The optional ePOS comparison is not
built.

### P4-04 · Dry run on a copy of production · T3 + owner · money
Export production, import to staging, run P4-03, explain every difference in
writing. Two people then use staging for a normal day beside the real app.
**First, a local rehearsal that needs no hosting:**
[docs/guides/cutover-dry-run.md](../guides/cutover-dry-run.md) takes the real
Sheet through export, import and the check on the owner's own computer.
Run end to end on the fictional data on Nov 26: clean result, a second
import refused, and a planted one-cent change reported.
**First real run (owner, Windows, Nov 27):** the export worked on the real
download. The import then refused all 13 deprecated tabs as unknown. Cause:
Git on Windows checks files out with CRLF line ends, and the reader of the
schema file's deprecated-tab list understood only LF. Fixed the same day:
the schema reader, migration checksums and the page build now read a CRLF
checkout as the same text, and `.gitattributes` keeps LF in every checkout.
Checked by taking a full CRLF copy of the code through migrate, dry run,
import, the check and the page build.
**First dry run on real data (Nov 27): 10,271 rows, 314 rejected.** No
reject was a money figure, a date or a status in the wrong form: every tab
that holds money loaded whole except the rows below.
- 303 in `audit_log`: the app writes each reconcile entry's target as the
  day in text, and Google Sheets had turned it into a date cell. Fixed the
  same day: in `audit_log.target_id` only, a date cell at midnight in
  Toronto is read back as the day in text, counted in the report; the
  Sheet-against-database check states the same rule on its own.
- 11 that need the owner to look at the Sheet (nothing is guessed):
  two early till sessions (rows 3 and 4) whose attendance row does not
  exist, which take their two sales rows and two handover lines with them;
  two till sessions (rows 525 and 526) repeating the ids of rows 521 and
  522, and two sales rows (523 and 524) pointing at sessions that are not
  in the tab; one bonus (row 3) pointing at a commission run that is not in
  the tab.
  **Owner's answer (Nov 27): all 11 are test data and are left out.** The
  import is run with `--accept-rejects 11`; the Sheet-against-database
  check then lists them under "not loaded" with the money they carry.
  For the real cutover (P4-05): the same rows will reject again unless they
  are removed from the Sheet first. Accepting by count alone would also
  accept a different 11, so the runbook compares that day's `rejects.csv`
  with this list (tab and row) before the count is given.
  **Result (Nov 27): the import committed and the check found no
  unexplained difference.** All but 15 rows loaded (the 11 test rows left
  out, and 4 settings rows left out on purpose). Every month's sums match
  to the cent in every table; the whole audit log loaded; every person's
  PIN was hashed. The local rehearsal part of this card is done. Still to
  do: the day of use beside the live app, and the hosted rehearsal.
  The monthly sums also showed two oddities in the Sheet's own data (the
  same on both sides, so not import differences). They were passed to the
  owner in conversation; no figures are recorded here.
- Also seen: 5 formula cells in `till_sessions` (someone typed formulas
  there; the export keeps their shown values); 2 tills open at download
  time, holding 0 in their closing figures; 1 audit id re-keyed.
**Done when:** the owner signs off the reconcile report.

### P4-05 · Cutover runbook, then the switch · T3 + owner · money
**Make:** `docs/guides/cutover.md`: the steps of plan section 6 with the
exact commands, who does each, how long each takes, and the way back. The
Supabase project has been staging until now: the runbook empties schema
`ops` before the real import, and it becomes production.
**Where staging lives afterwards (the owner, Dec 10): in local Docker on the
owner's own computer** ([the dry-run guide](../guides/cutover-dry-run.md),
section 7), as chosen on Nov 26. Hosted staging is paused at the switch. The
earlier idea, a second schema `ops_staging` beside production, is dropped:
every query names schema `ops` (37 files and every migration), so it meant
changing all of them just before the switch, and emptying staging would have
been one mistyped `drop schema` from the real records. A second hosted
database was not free: the Supabase allowance is two active projects and
both are in use (the till's and this one). What is lost: trying a change on
the hosted address before it reaches the real one. What covers it: every
test runs on each push, and the local copy is reachable from a phone on the
same Wi-Fi.
**Cards K1 to K5 (Dec 10), in one table.** What reading the switch's own steps against the code turned up:
the plan said "put the old app in read-only" and "point staff at the new URL", and neither the freeze, nor a
production deploy, nor a safe way to run the import against a hosted database existed.

| Card | What it is now | Record |
|---|---|---|
| K1 | The old app is frozen by one cell (`app_read_only`): every write refused with one sentence, no message, no Monday run, a line on every screen and on the two public pages; sign-in still works. Proved by calling every `rpc*` frozen and comparing every tab. The import and the check leave the two settings out | ADR-0044, [read-only mode](../components/read-only-mode.md) |
| K2 | A production workflow on `main` (its own GitHub environment and secrets, pause variables for both workflows), and a mark in every database (staging, production, local) that workflows, the seed, every scheduled job and `/health` check before acting. A line at the top of a staging or local page | ADR-0045, [the deploy guide](../guides/hosted-deploy.md#production-card-k2) |
| K3 | One schedule per Worker (`0 7,8,13,14 * * *`); the handler tells the nightly copy, the Monday run and the keep-awake read apart by the Toronto clock, never by the schedule's text. The Free plan allows 5 schedules per account; each Worker had four | ADR-0028, "Changed (Dec 10)" |
| K4 | The import, the check, set-pin and the purchase-list import reach a database elsewhere only over TLS with the certificate checked (`OPS_DB_CA_CERT_FILE`), print which database they are in, and write a staging or production one only with an equal `--environment`. The restore tool became local only | [the deploy guide](../guides/hosted-deploy.md#running-the-import-and-the-check-against-the-hosted-database) |
| K5 | The restore tool loads a copy into a new hosted database for a real recovery, under K4's two guards, as `ops_owner` (no grant widened), keeping the result only if every table matches; the old purchase list import follows the same "which database" rule; the recovery is written down, step by step | ADR-0028, "Changed (Dec 10, card K5)"; [the restore guide](../guides/restore-a-nightly-copy.md#if-the-hosted-database-is-lost-a-real-recovery) |

Also changed by the orchestrator on Dec 10: the staging line reads *Staging: nothing here is kept* (it said
"invented data", which is false once the rehearsal has imported the real Sheet there).
**Not proved until the owner's rehearsal:** the provider's real pooler and certificate with these tools; a
commission run made by the schedule itself (first chance: Monday Dec 14, 09:00, on staging). **Proved Dec 14**
(checked read-only, counts and times only): the weekly run fired by itself at 09:00:35 Toronto on the live
database (`commission.run` by `SYSTEM_TRIGGER`, one new run row; no skip, no trigger error). The nightly copy ran
by itself at about 03:00 Toronto on Dec 11, 12, 13 and 14 (`backup.nightly` by `SYSTEM`); Dec 10 had a copy made
by hand that evening (the switch day).
**For the owner, from these cards:** the public pages' frozen line names the day of the last shift on record
(nothing records when the cell was changed): right? Should *Install Weekly Auto-Trigger* warn while frozen?
The new address is a `workers.dev` one, which Cloudflare's own page calls meant for projects that are not
business-critical and recommends a custom domain for production: a domain of the store's could be put in
front later without changing anything else.

**The owner's answers (Dec 10, after cards K1 to K5).** (1) The frozen public pages name the day of the last
shift on record: yes. (2) No warning on *Install Weekly Auto-Trigger* while frozen: after the switch the Sheet
is not used at all, only the app. (3) Asked for a backup "like the other project's, at no cost, that can be
restored": that is the nightly copy (every night, kept 90 days, about 5 MB each, restorable into a new hosted
database since card K5). What the other project's backup bucket has and this one lacked is a 30-day lock; it is
now in the checklist, the runbook (1.3) and the cost table. How that project makes its copies was not looked
at (it is not this repository). (4) "Merge to main": done on Dec 10, by fast-forward, once the branch's own
checks were green.
**A check that failed once in CI (Dec 10).** `ops/test/signin-limits.test.ts`, "their times fall in one
band", measured 1.52 against its limit of 1.5 on a shared runner, on code that measures 1.1 locally. It now
takes the lower quartile of twelve rounds instead of the median of eight (noise only adds time); the limit is
unchanged, and the exact count of PIN checks is still asserted first.

**The runbook, part 1, as the owner does it (from Dec 10).** 1.1: merged to `main` (5bc03d5), the live app
deployed, *Sync config keys* run, `OPS_PROD_DEPLOY` set to `off`; the owner looked at the live app and it was
as before (a normal day of use still to pass). 1.2, step 1: the production Hyperdrive config
`operations-production` made by the owner and its id committed; read back from Cloudflare (same database as
staging's link, user `ops_app`, caching off). The app role's password was set again first, because no copy of
the first one had been kept.

**Part 1.2 tried (Dec 10).** The id commit was merged to `main` (34390f9) with production paused: the
production run was green and said so. The owner then set the three database passwords again (no copy of the
first ones had been kept), updated staging's link and `OPS_DB_OWNER_URL` (staging deploys again: both
passwords proved), made the Worker `storeops-ops`, the GitHub environment `production` with a required
reviewer, and its settings. One production run was then made on purpose with the pause lifted (run
48470913918): it waited for the owner's approval, passed the preflight (four settings, the id), the tests and
the `PIN_PEPPER` check by name, and stopped at the environment check with "says it is staging, not production:
nothing was migrated or deployed", which is the guard doing its work on the real setup. It counted 3 secrets
on the Worker where the runbook listed 4 (`PIN_PEPPER`, WhatsApp, two Clover). **The owner, Dec 10: the fourth,
`CLOVER_CSTORE_TOKEN`, is left unset on purpose**, because the cstore till does not use Clover (the Sheet's
cell is blank too); its cards read "not verified", as today. Three is the right count. Not proved
by that run: the WhatsApp and Clover keys themselves, the bucket rules, and the production link's password
(first used at the real deploy's health gate).

**Part 1 is done (the owner, Dec 10).** The bucket lock, the certificate, the two addresses and the code on
the owner's computer (`main`) are in place; the switch can be any day after the rehearsal. `main` is at
3f8377d (the library updates). Next: part 2 of the runbook, the rehearsal, which the owner runs.

**The rehearsal, step by step (the owner, from Dec 10).** 2.1: hosted staging emptied and rebuilt (26
migrations; marked staging; healthy; no seed). 2.2, the dry run from the owner's Windows computer against the
hosted database: the first time these tools met the real provider. It connected over TLS through the session
pooler, printed "this database says it is: staging", read 10,786 rows in 14 tables, and rejected the same
eleven rows as on Nov 27 (now listed by row in the runbook); 6 settings left out; 6 PINs hashed; 2 tills open
at download.

**The switch (the owner, the evening of Dec 10, Toronto).** The owner chose to switch the same evening as
the rehearsal's import, with tills open, instead of waiting for a morning. What was done, in the order it was
done: (1) the rehearsal's real import into hosted staging with `--open-sessions-blank`, then the check: "no
unexplained difference", 2 open till rows blanked; (2) with the old app still in normal use: hosted staging
retired (its deploys paused, its Worker, its Hyperdrive config and its three GitHub secrets deleted), the
database emptied, and the production workflow run by hand and approved: 26 migrations, marked production, the
Worker `storeops-ops` healthy, "environment production" (which also proved the production link's password);
(3) only then the freeze, a fresh download and export, the dry run and the import with
`--environment production --open-sessions-blank --accept-rejects 11`: `committed.`; (4) the check against
production: **`RESULT: no unexplained difference.`** 10,786 Sheet rows, 10,769 loaded, the same eleven test
rows left out, 6 settings left out, 6 PINs hashed. Read from the database afterwards (counts and times only):
marked production, 6 people, 594 till sessions, two tills of Dec 10 still open as in the Sheet.
**What the order taught:** deploying production onto the emptied database BEFORE the freeze kept the old app
frozen for about a quarter of an hour, not ninety minutes; the runbook's part 3 should be rewritten in that
order. **Not done before the switch, so first proved on the live app:** the restore of a real nightly copy
(the first copy is the night of Dec 10 to 11), a commission run made by the schedule (Monday Dec 14), and the
WhatsApp and Clover keys (the first close).

**The old purchase list on the live app (the owner, Dec 10; card P5-16).** The owner ran `import:purchases`
against production: 313 rows read, 309 kept under 64 supplier spellings, 4 rejected (three with no amount, one
with fractions of a cent), 4 repeats kept. The owner then asked for the list to be split between the two
businesses, said the receipts and purchases are **a pilot until the new year, so changing this data is fine**,
and confirmed a store for every spelling. The orchestrator applied it in one statement directly in the
database (300 rows cstore, 9 rows vape; no row left unsorted), with `business_set_by` the owner's staff id and
one audit row, `legacy_purchase.set_business` on `bulk`, that says in words it was done by the assistant, not
through the app's screen. This is the one exception so far to "never edit tables by hand": it is this list
only, on the owner's word, reversible row by row in the app. No supplier name or amount is written here.
**Also asked for by the owner (Dec 10):** the Schedule screen is hard to use on a phone in the new app.
Card K6 landed as 41e70e4 (opens on today, whole days only, "hours differ", nothing spills out of a cell; the
old app's grid is unchanged and a test pins that), was merged to `main` on the owner's word and deployed to
production on Dec 11 (green, healthy).

**A design review, asked for by the owner (Dec 11).** Six reviewers used the app at phone width on an invented
store, each in a worktree of 41e70e4 with a database of its own, and changed nothing: receipts and purchases,
costs, the admin's screens, the cashier's and manager's day, the money screens, and finding your way. What they
found, in short: filing one slip takes 22 taps over 6 sheets and no screen says what each store spent in a
month or with whom; Settings is nine phone screens of 42 settings in code names; the owner signs in to a till
screen and needs about nine taps to learn what needs them; the More list is 14 items in no order. The
proposals, lettered as the owner was shown them: A a Purchases screen per store, B add a purchase in 5 taps,
C one list per store with old and new together, D prices inside Purchases in place of Costs, E a Today screen,
F the More drawer grouped by job with plain names and a Back that stays in the app, G Settings that open on
what needs the owner, H a check step before a close is saved, I copy last week on Schedule, J a handover both
people confirm, K pay a week in one payment and approve all commissions, L a batch of small fixes. Nothing is
built from the list until the owner picks. Two bugs the reviewers found are being fixed without waiting:
card K7 (a blank Schedule save says "Saved", and replacing a shift can lose it) and card K8 (closing one sheet
as another opens sends the browser back out of the app).

**Card K7 landed (Dec 11), on the working branch only.** In the Operations app, Save on a Schedule cell needs
both times and checks them, uses the phone's time picker, refuses a blank Save with a sentence under the boxes,
changes a shift with one `rpcScheduleShift` call (the server already updates the day's row in place, so nothing
is cancelled first and a refusal loses nothing), and says what happened ("Scheduled 09:00–17:00", "Changed to
10:00–18:00", "No change"). An end at or before the start is refused, where the pay code would have read it as
a shift past midnight. **The owner (Dec 11): nobody works past midnight**, so the refusal stands and no
"ends the next day" choice is needed. Left as found: the server (both
apps) still stores any text as a scheduled time; a cancelled day's cell still offers Cancel shift. Apps Script
is unchanged and a frozen copy pins that. Checks at landing: ops tests 7,475 passed and 1 skipped; parity 1020
passed, 0 failed, 0 not ported; root suites 6,218 assertions in 64 suites under UTC and America/Toronto; docs
guard 479.

**Card K8 landed (Dec 11), on the working branch only.** In the Operations app a pop-up sheet can no longer send
the browser out of the app. One history entry, this page load's own, sits under any open sheet and is reused by
the next one; the page steps off it only after 300 ms with no sheet open, never pushes while that step is on
its way, and counts nothing (ADR-0040 has a dated section). Back with a sheet open still closes it, or asks if
something was typed. What a person may notice: a Back pressed within 300 ms of a sheet closing may need one more
press; after a reload made with a sheet open, the first Back reloads the app. Proven in a model of Chromium's
and WebKit's timing and in Chromium itself; **not tried on a real iPhone**, which is the owner's check. Checks
at landing, with K7: ops tests 7,475 passed and 1 skipped; parity 1020 passed, 0 failed, 0 not ported; root
suites 6,409 assertions in 65 suites under UTC and America/Toronto; docs guard 480. The two fixes were not run
together in a browser by the orchestrator.

**The owner's decision on a till left open overnight (Dec 11; card K9, building).** Asked whether anyone works
past midnight, the owner said no, then "if so auto close at 12.00". Offered four meanings, the owner chose:
**paid hours stop at 12:00 midnight; the till stays not closed until someone closes it with the real cash
count, and it shows as needing attention.** Not chosen: closing the till too with blank figures; only setting
a typed Schedule end to midnight; leaving it as it is. Today a till forgotten open and closed the next morning
pays the person through the night, because a day's hours run to its latest till close. K9 caps hours counted
from tills at the end of the day's own Toronto date, leaves the till's own close and money untouched, leaves a
hand correction uncapped, rewrites no stored row, and gets its own ADR.

**Card K9 landed (Dec 11), on the working branch only** (ADR-0046). A day's hours counted from its tills stop
at 00:00 Toronto on the date after the row's own date; `actual_end` on such a day is that midnight, and the
till keeps its real `end_time`, cash and sales. The day's notes gain one sentence and the `attendance.complete`
audit row a `cap` field; a same-day close is computed exactly as before and gets neither. Typed corrections,
added days and missed shifts are not capped; no stored row was rewritten. On My Shift a till from an earlier
Toronto day says "Open since …. Paid hours stopped at midnight. Count the cash and close it." Parity gained one
declared rule (`MIDNIGHT_CAP_RULE`, applied in the one case that closes a till the next morning); case
exemptions stay 26. Known edge, covered by no test: on the fall-back day (25 hours) a till opened before 01:00
and left open past midnight makes a capped day longer than 24 hours, which "Correct this day" refuses to save
unchanged. A day in progress with no till is still ended only by a manager's correction. Open with the owner:
whether a capped day should also stand out on the Schedule grid. Checks at landing: ops tests 7,489 passed and
1 skipped in 125 files; parity 1020 passed, 0 failed, 0 not ported; root suites 6,443 assertions in 66 suites
under UTC and America/Toronto; docs guard 485.

**Cards K7, K8 and K9 merged to `main` on the owner's word (Dec 11).** K7 and K8 first, as 547c303; then the
owner chose to ship the three together, so `main` moved to 21fad23 and the older production run, which had
not been approved, was cancelled. The owner approved that production run (21fad23) the same day; it finished green and the app answered
healthy, so the three are live.

**The design review's handover plan (Dec 11).** The owner asked for "a handover plan (opus) for the ui changes
recommended by reviewers". It is [2026-12-ui-review-handover.md](2026-12-ui-review-handover.md): the letters A to L
as cards named `UI-A1`, `UI-K2` and so on (so they are not mistaken for cards K1 to K9), the small fixes as one
checklist, the questions for the owner with the default each card takes, and suggested waves. The reviewers' notes
and mock-ups are kept beside it. Nothing is built until the owner picks.

**Wave 1 of the UI review, Purchases, built (Dec 11), on the working branch only.** The owner said "Yes" to starting
wave 1. The session's model was then Opus, so by `CLAUDE.md` the cards were built in the session, not by sub-agents,
one commit each: UI-A1 `rpcGetPurchaseSummary` (ADR-0047: the old list before Dec 10, 2026, confirmed receipts from it;
the receipts' part equal to the books and the bookkeeper's file to the cent), UI-A2 the Purchases summary at the top of
the Receipts screen, UI-B1 `rpcQuickPurchase` (ADR-0048: the long path's three steps in one transaction, the person's
store deciding on this path only, a failed check stopping it with nothing written), UI-B2 "Add a purchase" (5 taps at
390 and 320 wide in the browser run), and part of L-R. Differences from the handover plan: the store switch is kept in
memory while the app is open, not in `localStorage` (the receipts suites forbid storage in the screen's functions); the
quick add's supplier chips come from the summary already loaded (no change to `rpcGetReceiptSuppliers`). Not done from
L-R: a new supplier added and confirmed in one tap at Confirm, the books sorted by purchase date, the review bar at
320 wide, file names and sizes on rows, setting the original aside from the void sheet. Suites changed and why:
`ui-card-pad` (three new padded cards, 14 to 17), `ui-receipts` (lifts the new functions; the quick add's calls count
as the screen's own), `ui-costs` (a second caller of the void now comes first in the page), `ui-exports` (the two books
functions it pinned byte for byte changed on purpose, re-pinned). Not tried on a real iPhone.

**A number that changes at the switch:** the first real dry run (P4-04) left 4 settings rows out on purpose.
Once the Sheet's `config` tab has the two freeze settings (`app_read_only`, `app_moved_to_url`: card K1), the
import leaves 6 out, and the check lists the two new ones as "old-app setting …". The runbook compares against
6.
**Before the runbook, three things it needs (Dec 10):** K1, the old app can
be frozen (one setting: read-only, no messages, no weekly job, a line
pointing at the new address); K2, a production deploy on `main` and a
database that says which environment it is, so staging and production cannot
act on each other's data; and the Monday schedule fix (above, "Two of the
hosted checks").
**Done when:** staff are on the new URL and the first close reconciles.

### P4-06 · Nightly export to a Google Sheet · T2
**Make:** a cron job that writes each table to a tab of a read-only Sheet,
and the same tables as dated files in R2, kept 90 days. The free Supabase
plan has no automatic backups, so the R2 copy is the backup.
**Done when:** the Sheet's totals match P4-03's database side, and a restore
from last night's R2 files into an empty local Postgres gives the same
totals.

**P4-06a is done.** Every night at 03:00 Toronto time (and when an admin
presses "Make a copy now" on Settings) the app writes every table to dated
files in its own storage bucket: one consistent picture, read in a single
read-only transaction; one line per row with every value exact (money as
text, never rounded); a manifest written last, with each file's length and
fingerprint and each table's row count and money totals. The app never
deletes or overwrites a copy; keeping 90 days is a rule on the bucket.
Left out, each for a written reason: live sign-ins, wrong-PIN counts,
one-time upload tickets, the log of assistant calls. PIN hashes are
included, so people can sign in after a restore. The Settings screen shows
admins "Last copy: when, tables, rows", or a warning when the newest good
copy is more than 36 hours old or the last run failed. A failed copy never
stops the Monday commission run.
The restore tool (`npm --prefix ops run restore:nightly -- <folder>`,
[the guide](../guides/restore-a-nightly-copy.md)) loads a downloaded copy
into an empty database on your own computer, checks every file first, and
then compares every table with the copy; it keeps the result only if all of
it matches. Tried: a copy of the test data restored to "every table matches:
22 tables, 2269 rows", and a person signed in to the restored app.
[ADR-0028](../adr/0028-the-app-makes-its-own-nightly-copy.md),
[backups](../components/backups.md).
**The copy does not hold** the receipt files (their records, yes: the files
stay in their own locked bucket) nor any of the keys kept by Cloudflare. A
full recovery needs those too, above all the same PIN secret: without it
nobody's PIN works.
**The hosted setup must:** create the bucket; add the 90-day rule; keep it
private; check that the database connection can hold one read transaction
for the length of a copy; check the scheduled job's time limits; and run one
copy and restore it before the switch.
For the owner: is 03:00 the right hour; is 36 hours the right warning; and
is the readable Google Sheet copy (P4-06b) still wanted as a second one?

### P4-07 · Retire the Apps Script deploy · T1
Thirty days after the switch. Remove the two deploy workflows; mark `src/`
as archived in `AGENTS.md`; set ADR-0001 to superseded.

### P4-08, P4-09, P4-10 · What the Sheet used to do (owner, Nov 27)
Once the Sheet is gone an admin cannot fix things by editing a cell. Two
needs come first, both for the admin role only, both before the switch
(P4-05 now waits for them):

- **P4-08 · Groundwork (done).** [ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md):
  the new app's own RPCs are listed by hand in `ops/contracts/rpc-ops.json`
  and merged into the contract the Worker enforces; a screen only the new
  app has is marked `opsOnly` in the page's drawer list and is hidden inside
  Apps Script. Own RPCs have no comparison case (nothing to compare with):
  unit tests are their specification.
- **P4-09 · Settings.** An admin sees every setting with its meaning and
  default, and changes any of them: checked by the setting's kind, audited
  with before and after, blank meaning "use the default". The three keys
  (WhatsApp, the two Clover tokens) are not settings any more: they are held
  by Cloudflare and are shown only as set or not set.
  **Done.** `rpcGetSettings` and `rpcUpdateSetting`, admin only; a value is
  refused where the code that reads it would misread it (a zero that reads
  as the default, an address a key would not be sent to, a cash manager who
  is not active). Checked in a browser as an admin and as an employee.
  Four things it showed, for the owner:
  1. `cstore_card_split` is listed with the default "false", but the code
     that reads it (in the current app too) treats a blank as "true". So
     "Use the default" on the cstore till means "splits credit and debit".
     The screen shows what a blank really reads as. Leave the saved "false"
     alone; decide later whether the reader or the list should change.
  2. `commission_run_day` and `commission_run_hour` are read by nothing in
     the new app: the weekly run's time is part of the app (P3-10b). The
     screen says so.
  3. Nothing stops the "minor" variance limit being set below the "OK"
     limit.
  4. A cash manager chosen here can later be deactivated; cash handling then
     reads as "nobody". The staff screen (P4-11) is to refuse that.
- **P4-10 · Schedule corrections.** An admin corrects a day for one person,
  today or in the past, with a reason: scheduled times, actual start and
  end, and whether the day was worked or cancelled; or adds a day worked by
  someone who was not scheduled. Hours follow the actual times. Refused
  while money has been paid against the day (undo the payment first) or
  while that person's till is open. Till sessions and sales are not moved.
  The owner's two cases: someone left early and another stayed (two
  corrections, one per person); someone did not show and a stand-in worked
  (cancel one day, add the other).
  **Done.** `rpcGetAttendanceDay` and `rpcCorrectAttendance`, admin only,
  from the Schedule screen: tap a day, then "Correct this day" or "Add a
  day worked". The sheet shows what is recorded, the tills opened that day
  and what the change does to the pay owed, before saving. A correction
  and a payment for the same person wait for each other, so a day cannot
  be paid at its old hours while it is being corrected. Both of the owner's
  cases were replayed in a browser on the merged build. What it does not
  do: move a till session filed under the wrong person (P4-12), or record a
  scheduled shift that runs past midnight (leave the schedule blank; the
  actual times do cross midnight). Three questions for the owner:
  1. A day whose stored rate is 0 (the app writes 0 for "no rate yet" when
     a shift is scheduled) takes the person's current rate when corrected
     to worked. A stored rate above 0 is kept. Right?
  2. A day corrected to "did not work" keeps the rate it had. Right?
  3. Notes on a day are capped at 2,000 characters, newest kept. Enough?

### P4-11 to P4-14 · the rest of what the Sheet used to do
Planned Nov 27 in [After the Sheet](2026-11-after-the-sheet.md), part 1: the
review of the Sheet's menu, every table and every unused write function, the
gaps found, and what each card builds. Not started: they wait for the
owner's answers to the questions on that page. P4-06 (the nightly Google
Sheet copy) is proposed to move before the switch, since the Sheet was also
where people looked things up.

### The owner's answers (Nov 27)
1. **Go ahead** with the staff screen and with corrections to a closed till.
2. **A manager may add people.** Built as: a manager adds an employee (name,
   tills, start date, a first PIN) and nothing else; the pay rate, roles
   above employee, changes, deactivating and PIN resets stay with an admin.
   A manager does not see pay rates anywhere today, and this keeps it so.
3. **A raise may also apply to unpaid days.** When an admin changes a rate
   they may say "also from this date": worked days from that date with
   nothing paid against them take the new rate; days with any payment are
   left and listed.
4. **People do not change their own PIN.** An admin sets it.
5. **"Delivery" means delivery runs:** see the deliveries, mark them
   delivered, see the delivery plan. The till's API has no call for either
   yet, so P5-07 starts with a spec and a request to the till side.
6. **Build the read-only till link now,** switched off (P5-02a, P5-02b,
   P5-03b).
7. **Schedule corrections (P4-10) are right as built:** a day with no rate
   yet takes the person's current rate; a day set to "did not work" keeps its
   rate, is not in payroll and is owed nothing; notes capped at 2,000
   characters.

**P4-11 is done:** More → Staff. An admin adds, changes, deactivates and
reactivates people, sets PINs, and gives a raise that may also cover unpaid
days from a date (shown before saving; days with a payment are left and
listed). A manager adds an employee with a name, tills, a start date and a
first PIN, and sees no pay rate anywhere, on the screen or in what the
server sends. The guards: the only active admin, yourself, an open till,
the cash manager. Setting a PIN signs the person out everywhere and clears
a lockout. Checked in a browser as admin, manager and employee.
One thing it showed, for the owner (P4-11b): a person with **no rate yet**
who works a day gets a rate of 0 stored on that day, as the current app
does. The day is then worth $0, is in no "owed" list, and My Pay shows
"$0.00/hr", until an admin sets the rate with "also from this date", which
does cover those days. So after a manager adds someone, an admin must set
their rate that way. Showing such days as "no rate set" changes what two
ported calls answer, so it is a card of its own.

**P4-12a is done:** on the Sales screen, under each closed till of the day,
an admin has "Correct this till". The sheet shows what is recorded, what has
been handed over, whether the day was reconciled, and takes the same figures
a close takes; a reason is required. The arithmetic is the close's own: it
was moved into one function (`closeFigures`) that both use, and every
existing test and comparison case still passes. Refused when it would leave
less cash than was already handed over from that till (void the handover
first). After saving it says what moved, and what is now out of date: the
day's reconcile (P4-12c), a commission run that used the old sales, and for
a changed lotto count the next cstore close. Checked in a browser as admin,
manager and employee. Three things for the owner:
1. The control is on **Sales**, not History: History lists payments, and
   Sales is the only screen that lists every closed till.
2. A figure the admin clears is stored as blank ("not entered"), where a
   close stores 0 for a figure left empty. Sums treat both as 0.
3. A correction keeps the float that was left in the drawer that day and
   the lotto count of the close before it, even if the settings have
   changed since. The variance limits are today's, because nothing records
   the ones in force that day.

**P4-12c is done:** on the Reconcile screen an admin, a manager or a payroll
admin has "Run again for a past day" (and "Run again" beside each listed
day), with a required reason. It reconciles every till of that day from the
figures as they stand now, using the reconcile's own computation (moved into
one function both use; every existing test and comparison case still
passes). Earlier results are kept and the screen shows the newest as the
day's result, with "re-run on <date> · N earlier results". No WhatsApp
message is sent. Cards the processor cannot confirm are recorded as not
verified, never as matching. Refused for today, for a day with a till still
open, and for a day with no closed till. Three things for the owner:
1. **Who may run it.** The current app lets any signed-in person run
   today's reconcile, and the new app keeps that. The past-day re-run is
   narrower on purpose: admin, manager and payroll admin only (decided in
   review; the builder had copied "anyone").
2. **How a re-run is told apart.** The results table has no notes column, so
   a re-run is recognised by being made on a later day than the day it is
   about; the reason is in the audit log, not on the rows. A column for the
   reason would be cleaner and needs a migration: say if wanted.
3. **An existing fault on the screen (P4-12d):** for a till whose cards are
   not measured, today's panel shows the card total as a difference against
   zero, in red. It should say "not verified".
Also open: how far back the card processor answers for an old day is not
known; when it refuses, the cards are recorded as not verified.

**P4-12d is done:** the fault was one line of today's panel on the Reconcile
screen. For a till whose cards were not measured (the cstore's single card
total, or the card processor off or not configured), "Total sales" compared
the day's total with cash alone and drew the whole card total as a red
difference. It now reads "Total sales $X reported, not verified". A measured
zero is still compared. The history table and the server were already
right. The page is shared with the current app, so the same fix reaches the
live app when this branch is merged to `main`; until then the live Reconcile
screen still shows the red figure for the cstore till. The new tests were
seen failing on the old page first.

**P4-12b is done:** on the Sales screen, for a day before today, an admin
has "Enter a shift that was not put in": who, which till, start and end,
then the figures a close takes, and a reason. The app shows the variance,
cash removed, total and what happens to the day's hours before saving. It
creates the closed till session, its sales row and the day's attendance
together, with the close's own arithmetic; a test shows a shift entered this
way equals one opened and closed the real way in every column. Refused: for
today (use the Shift screen), when it overlaps another shift on that till,
and when the person already has a shift on that till that day (correct that
one instead). A day already recorded as worked keeps its hours, and the
sheet says so. Notes:
1. A person with no pay rate gets the day with no rate (blank, owed
   nothing yet), not a rate of 0.
2. A shift entered late is listed last among its day's tills on the Sales
   screen and the public report, whatever its times; totals are right.
3. The sheet learns the till's card layout for an old day from the server's
   refusal message. It works, and is worth replacing with a plain field.
4. The float left in the drawer is today's setting; nothing records the one
   in force that day.

**P4-13 is done:** More → Audit log (admin only): newest first, filtered by
person, kind of action and day, a page at a time; tapping a row shows before
and after with the changed fields marked. It only reads, and reading it is
not itself logged. On the way out, phone numbers are shown as their last
four digits and any field whose name looks like a secret is hidden (a plain
yes/no such as "has a PIN" is shown; changed in review). The stored rows are
never altered. The setting `commission_run_paused` makes the Monday run do
nothing but record that it was skipped; "Run engine" by hand still works,
and the Commissions screen says when the run is paused (one small call of
its own, `rpcGetCommissionRunPaused`, because managers see that screen and
may not read Settings). Notes:
1. One kind of row stores a full phone number: a failed WhatsApp send
   records the recipient. The screen masks it; the stored row keeps it, as
   the current app's does.
2. A wrong sign-in records the name that was typed. Someone who types their
   PIN into the name box leaves it in the log, as in the current app.
3. Filtering by person or by kind of action will get slow once the log has
   a few hundred thousand rows; two indexes would fix it (not added).

P4-12 is split in three so each can be reviewed on its own: correcting a
closed till (a), entering a shift that was never put in the app (b), and
running the reconcile again for a past day (c).

### The till link, in build order
[After the Sheet](2026-11-after-the-sheet.md), part 2, puts P5-02, P5-03,
P5-07 and P5-08 in order, splits P5-02 in two (the client and a fake till;
then people and stores matched), adds sales by channel as its own step, and
says what each waits for.

## Phase 5 — New abilities

### P5-01 · Stores and staff assignments · T2 · security
**Make:** screens and RPCs to assign a person to stores with a role and
dates; every list and every write filtered by the caller's stores.
**Done when:** tests show a person assigned to store A can neither read nor
write store B through any RPC in the contract.

### P5-02a · the client and a fake till · done
[ADR-0024](../adr/0024-the-till-is-read-through-one-client.md) and the
[till link](../components/till-link.md) page. One client
(`ops/src/till/`): it never throws, sends the key only to the till's two
addresses and only in a header, never follows a redirect, scrubs the key
from every message, waits when told to slow down (twice at most), and can
only read. A fake till built from the contract serves every case the later
cards need. Nothing calls the client: the setting `till_enabled` is off and
a test fails if any other part of the app imports it. The key is a Worker
secret (`TILL_API_KEY`); the Settings screen has a "Till" group. One of the
seven deliberate breakages (retrying for ever) hangs the suite instead of
failing a named test; it is caught, but slowly.
Questions for the till side that it raised:
1. A shift list takes one `day`, not a range: is a range planned?
2. Which time zone is "not after today"? (Toronto is assumed.)
3. What exactly does an `auto_closed` shift return? (Empty `z_number`,
   `expected`, `counted` are assumed.)
4. Can `closed_by` be empty on a closed shift?
5. There is still no field for the "To check" case (asked Nov 23).
6. Is `Retry-After` sent as seconds or as a date? (Both are handled.)
7. Does a store that does not exist also answer `forbidden_store`?
8. Is the daily-sales limit 92 days inclusive?
9. The four driver-handover fields (asked Nov 23) are not in the contract.
It also confirmed that the contract has no call about customer deliveries.

### P5-02b · people and stores matched, key expiry · done
At the bottom of the Staff screen an admin has "Till logins": the store
matched to the till's store, then each person matched to their till login.
The app suggests a match when the names are equal and never makes one by
itself; a till person with no match is listed and never created here. A
match is ended with a reason, never deleted. When the till is switched off,
not set up, down, slow or refusing the key, the section says which in plain
words, shows the stored matches read-only, and nothing else in the app is
affected (a test signs in while the till is down). From 14 days before the
day in `till_key_expires_on`, admins see a warning on the Staff and Settings
screens. The till is only read. Migration `0011_till_links.sql`.
The matching itself was proven through tests against the fake till, not in
a browser: the app can only be pointed at the till's two real addresses,
and that rule was not loosened for a demonstration.
Questions for the till side that it raised:
1. Is the staff list filtered to the store asked about?
2. Is a display name unique, and can it change?
3. Is a removed login dropped from the list or marked inactive?
4. Is the "Not known" person ever in the staff list?
5. Is a `staff_id` the same across keys and stores?

### P5-03b · sales by channel · done
On the Sales screen, in the vape and All views, a section "From the till":
for the range, In store, Online and Delivery, each with its total, the
amount before tax, the tax, refunds, the number of sales and how many days
reported it; Delivery adds its orders and its fees (which are inside its
figures); and the three together. The selected day gets the same lines. It
is read live from the till, shown beside the app's own figures and never
mixed with them; nothing from the till is stored. Amounts are added in
cents. A channel the till did not report says "no figures", never $0.00. A
day whose takings do not add up is counted as sent and marked "to check in
the till". "Entered at close" (what cashiers typed) and "Rung at the till"
are shown side by side with the difference and no verdict. When the till
cannot be read the section says why in one line and the rest of the screen
is not delayed. At most the newest 92 days. The figures were proven against
the fake till and in the page's own tests, not in a browser, for the same
reason as P5-02b.
Questions for the till side that it raised:
1. "Before tax" leaves out the card surcharge and cash rounding, which the
   total includes: is the surcharge taxed, and should it be in that figure?
2. Online includes pickups paid at the counter, which the cashier's typed
   total probably includes too: which of the till's figures is meant to
   equal what the cashier types?
3. To which day is a refund booked: the day it was rung, or the sale's?
4. Will a "to check" day carry a flag, instead of being inferred?
5. Can the till ever send two rows for one day and channel?

### P5-02 · Till link: staff sync and key expiry · T2 · security
**Read:** `ops/contracts/till-api.v1.yaml`; `docs/plans/2026-11-till-api-agreed.md`.
**Make:** `ops/src/till/client.ts` (never throws; returns `{ok:false,error}`;
waits for `Retry-After` on `429`); a link from an Operations person to a
till `staff_id`, offered from `GET /staff`; a map from the till's stores to
Operations' stores. Sign-in stays Operations' own (D6): the till has no PIN
check. The nil uuid (`00000000-0000-0000-0000-000000000000`,
"Not known") is the till's "no one recorded" and is never linked. The key's expiry date is recorded when it is installed, and admins
are warned 14 days before it.
Tests and local runs use a fake till built from the contract.
**Done when:** tests cover: linking a person; a till person who isn't in
Operations is listed, not created; till down, the link screen says so and
sign-in is unaffected; the expiry warning shows at 14 days and not at 15.

### P5-03 · Vape close from the till snapshot · T2 · money
**Make:** at close, fetch the shift from the till, store it as a snapshot
with the time fetched, and prefill the close for the cashier to confirm. A
later difference between the till and the snapshot is flagged, never applied.
Use the till's `expected`, which includes `door_cash`; store door cash as
its own column. A shift belongs to the business day it opened.
An empty `counted` (including on an `auto_closed` shift) is *not counted*:
shown as such, `variance` left empty, never 0. Door cash belongs to the
shift open when the delivery was recorded, and the driver answers for it,
not the cashier (owner, Nov 23). Once the till sends the driver handover
(`door_cash.collected_total`, `handed_over_total`, `driver`,
`handed_over_at`; asked Nov 23), store it as its own snapshot row and show
two figures: the driver's gap (`handed_over_total − collected_total`) and
the cashier's variance. A handover not yet made shows as *with the driver*.
Neither gap is ever taken from pay; both go to a manager.
`staff_takings` rows with the nil uuid count toward no one's commission and
are shown to the manager. Takings that don't add up to the sales total (the
till's "To check" case) are stored and flagged, never rejected.
The till reports `etransfer` as its own method; add a matching column to the
Operations sales row (a schema change with its own migration) instead of
folding it into cash or card.
**Done when:** tests cover: till figures used; till down, manual entry; till
corrected afterwards, flag raised and pay unchanged; an e-Transfer sale kept
separate and counted in the day's total.

### P5-04 · LLM gateway · T2 · security
**Read:** `docs/adr/0022-llm-calls-go-to-the-free-model-first.md`.
**Make:** `ops/src/llm/`: one entry point per task; two providers; a mode
setting per task (`cf_only`, `cf_then_claude`, `claude_only`); validators in
code; a daily cap on Claude calls; a log row per call. Use the provider's
official SDK and its structured-output feature; do not hand-build HTTP calls.
**Done when:** tests with both providers faked cover: `cf_only` never calls
Claude even on failure; `cf_then_claude` calls Claude only when a validator
fails; the cap stops further calls; with no Claude key installed the app
starts and `cf_only` works.

### P5-05 · Purchase receipts, supplier records and product costs · T2 · money
A receipt is first a **bookkeeping record**: the photo and the figures on it,
kept together for tax filing. Product costs come out of it.
**Make:**
- tables in `ops`: `suppliers`, `purchase_receipts` (store, supplier, receipt
  date, invoice number, subtotal, HST, total, how it was paid, photo key,
  status), `purchase_receipt_lines`, and `product_costs` (store, item or SKU,
  supplier, unit cost, effective day, the receipt it came from);
- vape lines keep the invoice's shape, as the till does: pieces per carton,
  carton price and duty per carton, with unit cost = (carton price + duty) /
  pieces; plus the till's product code and supplier code, picked from
  `GET /products` and `GET /suppliers` (the till gives no costs, so this
  table is the cost history for both stores);
- photo upload to R2, the photo linked to its receipt;
- a draft from the LLM gateway, and a review screen where a person corrects
  and confirms; record every field the reviewer changed;
- confirming a receipt writes its lines to `product_costs` for that store.
**Rules:** a confirmed receipt and its photo are never deleted, only voided
with a reason and audited; the R2 bucket gives the Worker no delete right.
Tax records generally have to be kept for six years; confirm the period with
the bookkeeper.
**Done when:** tests show nothing is recorded without a person's
confirmation; a draft whose lines don't add up to the total is marked for
attention; a voided receipt stays listed with its photo; the old Sheet's
`product_master` and `suppliers` tabs are not read.

### P5-06 · Receipt test set · T2 + owner
The owner supplies 20–30 real receipts. Run each through both models; report
per model: passed validators, fields a person had to correct, cost.
**Done when:** the owner picks the starting mode from the report.

### P5-07 · Delivery runs · T3
First draft of the spec: [Delivery runs](2026-11-delivery-runs-spec.md)
(Nov 27), from the owner's request to see the deliveries, mark them
delivered and see the plan. It holds the request to the till side (a list of
deliveries, the customer's details on a call of their own, and recording
the outcome) and eight questions for the owner.
Write the spec with the owner first (who drives, what an order needs at the
door, what counts as delivered). Then split the build into cards.
The spec must cover the driver's door cash: per run, cash the deliveries
collected, the handover at the till (from the till's `door_cash` handover
fields), the driver's gap, and cash still *with the driver* at the end of a
run. A driver's gap is shown to a manager and never taken from pay (Ontario
limits deductions for cash shortages; check with the bookkeeper before any
policy).

### P5-08 · Send a vape delivery to the till, on a button · T2 · money
**Read:** `ops/contracts/till-api.v1.yaml` (`POST /proposals`, kind
`receipt`); `docs/plans/2026-11-till-api-agreed.md`.
**Make:** on a confirmed vape receipt, a "Send to the till" action that sends
it as one `receipt` proposal: stock received and cost together, with the
till's purchase order or supplier code, the invoice number and date, and
each line's till code. Lines with no till code go in `not_matched`, as
written. Show the proposal's status, including `expired`. The idempotency
key is `<receipt id>-<attempt>`, so a resend after expiry is a new proposal
and a double press is not. No cron, no automatic send. The action doesn't
exist for cstore receipts.
Match each invoice line to a till code from `GET /products`: by barcode,
then the supplier's own code, then name, and let the person confirm or
change each match. Offer the open orders from `GET /orders` for the
supplier; with none, send `vendor`. A placeholder code (`sku_pending`) may
be sent and is shown as such. After a `422` for a waiting proposal, show
that one; after an expired or rejected one, resend under a new key.
**Done when:** tests cover: nothing is sent until a person presses the
button; pressing it twice makes one proposal; an expired proposal can be
sent again; `422` shows the till's reason and leaves the receipt unsent;
a cstore receipt can't be sent; till down, the receipt stays unsent with the
error shown; a line is matched by barcode, and failing that by the
supplier's own code; a line with no match goes in `not_matched`.
A resend reads `GET /proposals/{id}` for the status: a repeated request
always answers `pending`.

### P5-09 · Bookkeeping export of receipts · T2 · money
**Make:** an export of receipts for a date range and store: one CSV of
receipts, one of lines, and a zip of the photos named by receipt id. Voided
receipts are included and marked.
**Done when:** the CSV totals match the receipts screen for the same range.
An integration with QuickBooks or similar is a later decision; this export
is what it will start from.

### P5-10 to P5-14 · Assistants through MCP (owner, Nov 27)
Proposed in [Assistants through MCP](2026-11-assistants-through-mcp.md): for
the first iteration the app runs no model of its own (P5-04 is postponed).
An AI assistant reaches the app through an MCP server and may read a short
list of things and propose a short list of things; a person confirms every
proposal beside the original document. It covers purchase receipts (the
original kept for audit, the figures taken from it, one business per
receipt, an export per business for QuickBooks), invoices that arrive by
email (found by the assistant through its own mailbox connection; the app is
given no access to email), and delivery planning. The owner answered its
eight questions on Nov 27 (recorded on that page): Muse first, connecting
with a key; QuickBooks Online with a company per business; a receipt never
holds both businesses; lines are read where they can be, to keep a cost
history and flag price rises (P5-15); the old purchase list comes in as
history (P5-16); an assistant may see customers' details for delivery
planning. The trial (P5-10) needs a public address, so it waits for the
hosted setup; the door itself (P5-11) can be built and tested without it. P5-05 keeps its
tables, its checks and its review screen; only where the draft comes from
changes. P5-06 becomes a test of the assistants on real receipts.

**P5-11 is done:** `POST /mcp` on the app, off until the setting
`assistants_enabled` is on (it answers 404 to everyone until then). An admin
makes a key for a named person on More → Assistants: a label, read or read
and propose, 1 to 365 days, shown once; only its hash is stored; withdrawn
with a reason. A key stops at once when it expires, is withdrawn, or its
person is deactivated. Every wrong key gets the same answer. A request from
a web page is refused. Limits per key (30 calls a minute, 200 proposals a
day, both settings) hold for two calls at the same instant. Every call is
recorded (never its content) in its own table. Three tools so far: `whoami`,
`businesses`, `my_proposals`. It uses the official MCP library, checked with
that library's own client over real HTTP; the app's upload grows from about
0.5 MB to 1.8 MB (0.33 MB compressed). How to add a tool is in
[assistants](../components/assistants.md); how to connect one is in
[the guide](../guides/connect-an-assistant.md);
[ADR-0025](../adr/0025-assistants-come-in-through-mcp-and-only-propose.md).
For the trial (P5-10): does Muse send the `Accept` header the library
insists on, no `Origin` header, and cope with a server that keeps no
session? Claude's connectors may want a sign-in page instead of a key; that
would be a card of its own. For the owner: how long to keep the record of
calls (it is never deleted today), and whether 30 calls a minute suits how
Muse works. Still to write: the new way in belongs in the architecture and
security pages too.

**P5-12a is done:** More → Receipts, for everyone signed in: "Take a photo"
or "Choose a file", which business (cstore, vape or not sure), an optional
note. The original is kept byte for byte in file storage (R2) with its
fingerprint in the database; the same file twice is one original; nothing
in the code can delete or overwrite one. JPEG, PNG, WebP, HEIC and PDF up
to 10 MB (a setting); the kind is decided by the file's own bytes, never by
its name. Admin, manager and payroll admin see every original; an employee
sees only their own for 7 days. An original can be set aside ("not a
receipt") with a reason, and put back. It is shown only to a signed-in
person allowed to see it, in a locked-down view that cannot run anything.
More → Businesses: each business's legal name, HST number and its signs (a
name as printed, an HST number, a supplier account, the last four digits of
a card), edited by an admin; one sign can belong to one business only. The
assistant's `businesses` tool now gives these, so an assistant can tell
which business a receipt is for.
[ADR-0026](../adr/0026-receipt-originals-are-kept-as-received.md),
[receipts](../components/receipts.md). Notes:
1. **Not yet tried on a real phone.** An iPhone may send its own photo
   format (HEIC), which Chrome and Firefox cannot display; the original is
   kept either way. A 48-megapixel photo can pass 10 MB and is refused
   before sending, with a message to pick a smaller picture size.
2. **The hosted setup must** create the private bucket and put a retention
   lock on it: the app cannot be denied the right to erase from its own
   storage, so the lock is the real guard. How long: tax records are
   generally kept six years; confirm with the bookkeeper.
3. A card sign must be exactly four digits ("48 21" with a space is
   refused).

**P5-12b is done:** an assistant with a key can now see which originals
are waiting (`receipts_to_read`), be shown one (`receipt_original`: the
stored file itself, photo or PDF, exactly as kept), hand one over, and ask
whether an email is already on file (`receipts_from_email`). To hand one
over it calls `receipt_upload_start` and is given a one-time address, good
for 10 minutes and one file; it then sends the file there. The address
needs no other key, dies with the key that asked for it, and every wrong or
spent address gets the same answer. The file goes through exactly the path
a person's upload does: the same size limit, the kind decided by the bytes,
the same duplicate rule. An assistant's original is recorded under the
key's person with the key and, for an emailed invoice, the message's id,
sender and date; the Receipts screen says "added by <name>'s assistant".
Asking for an address counts against the key's daily limit. Only this one
tool can return a file. Checked over real HTTP with the MCP library's own
client. Migration `0012_receipt_upload_tickets.sql`.
For the trial with a real assistant: does it accept an answer of about 11 MB
(an 8 MB photo), a photo in the iPhone's HEIC format, and a PDF? Building
that answer takes about a third of a second of processing, so the hosted
plan must allow it. For the owner:
1. **An invoice that is the email's own text, with no attachment,** cannot
   be kept as it is: only photos and PDFs are accepted. Either the assistant
   prints the email to PDF (kept, but not the message itself), or the app
   learns to keep an email as a file. To decide before P5-13.
2. One email with several attachments gives several originals under one
   message id.
3. An assistant may say which business a file is for when handing it over;
   a person still confirms it later. Say if an assistant should not.

**P5-05a is done.** A draft is the figures read off one stored original:
proposed by an assistant through one new tool (`receipt_propose`), or typed
by an admin or manager on the Receipts screen ("Enter the figures by
hand"); both go through the same code. It counts for nothing: reviewing and
confirming is P5-05b.
- **The app decides the business.** The reader reports what the receipt
  prints about the buyer (a name, an HST number, an account number, the
  card's last four digits); the app matches those against each business's
  signs. One business matched: that one, with which signs decided it.
  Signs pointing at both: "conflict". Nothing matched: "not known". A
  reader's own guess decides nothing, and neither does the supplier.
- **The checks flag and do not refuse:** the lines add up to the subtotal;
  subtotal + HST + other charges = total, to the cent; the HST is plausible
  at the rate in settings (13%); the date is real, not in the future and
  not older than 7 years; the same supplier and invoice number is not
  already on file in either business. Each failed check is a sentence with
  the numbers in it.
- **Blank is "not on the receipt",** never 0 and never invented. Amounts are
  exact, in cents; a line's unit price may have up to four decimals (a fuel
  pump prints three).
- A read original moves to "Read, waiting for review" on the Receipts
  screen, where its figures are shown read-only beside the original.
Migration `0013_receipt_drafts.sql`;
[ADR-0027](../adr/0027-the-app-decides-the-business-and-checks-the-arithmetic.md).
**Kinds of receipt it does not hold well yet** (for the owner and the
bookkeeper to say which matter):
1. A credit note or return: accepted with a negative total, but nothing
   marks it as a credit.
2. Tax included in the price with no HST line: the tax is not recorded and
   so cannot be claimed.
3. A deposit or environmental fee that is itself taxed: goes in "other
   charges", and the HST check may flag it.
4. Tobacco tax: no field of its own.
5. An invoice in another currency: treated as dollars.
6. A statement covering several invoices: one draft, one invoice number.
Also: nothing creates a supplier yet (P5-05b does, from the review screen),
so no draft's supplier is matched until then.

**P5-05b is done.** On the Receipts screen, a draft in "Read, waiting for
review" opens the review: the original on top (beside the fields on a wide
screen), every field editable, each failed check as a sentence.
- **Corrections are new readings.** Saving never changes a row's figures:
  it adds a reading that replaces the live one, and the checks and the
  business decision run again.
- **Confirm** needs a date, a kind of purchase, a business and a supplier.
  The last sheet says in large words whose books it goes on. Failed checks
  need a typed reason; a duplicate of a receipt already on the books can be
  confirmed only by an admin, with the reason.
- **The app learns, by a tick.** On confirming, each thing printed about the
  buyer that is not yet a sign is offered as a new sign for that business,
  unticked; only an admin can add one. A supplier is picked or created, and
  its printed spelling remembered. In the trial run, a card ticked on one
  receipt decided the business of the next receipt paid with it.
- **Confirmed is final.** Nobody can change a confirmed receipt: the
  database itself refuses. A mistake is **voided** with a reason (it stays
  listed, struck through, out of the totals) and its original returns to
  review with the same figures, to be corrected and confirmed again.
- **On the books:** one business at a time, never both; filtered by date,
  supplier and kind; totals in cents; voided ones shown and not counted.
- **What the reviewer changed** is recorded field by field against the first
  reading; an assistant sees only how many fields were changed.
Migration `0014_receipt_review.sql`;
[ADR-0029](../adr/0029-a-confirmed-receipt-is-final-and-a-mistake-is-voided.md).
The supplier calls are named `rpcGetReceiptSuppliers` and so on, because the
old app already has an `rpcGetSuppliers` for its own, deprecated list.
Notes and questions:
1. **On a phone the review is cramped:** the original keeps the top third
   and about twenty fields scroll under it. It works; a wide screen reads
   much better. Worth knowing before deciding who reviews, and on what.
2. A receipt bought for one business with the other's card asks for a
   reason (overruling the signs is a failed check). Right?
3. "On the books" is ordered by when a receipt was confirmed. Should the
   bookkeeper's default be the receipt's own date?
4. There is no screen yet to rename or retire a supplier (the calls exist).
5. The export will need its own mark for "already exported"; a confirmed
   receipt cannot carry it, so it will live beside the receipt.

**P5-16 is done.** The old purchase workbook comes in as its own list
("Old purchase list" on the Receipts screen), never among the receipts and
never in the books' totals; every row is marked "from the old list: no
original on file".
- **The owner runs the import on their own computer**
  ([the guide](../guides/import-the-old-purchase-list.md)):
  `npm --prefix ops run import:purchases -- <workbook.xlsx> --as <admin id>
  --dry-run --report <dir>`, then again without `--dry-run`. It finds the
  four columns by their headings, keeps every row exactly as typed (repeats
  included), and lists the rows it cannot keep (no date, no amount) by row
  number and reason. It never prints or writes a cell's content. The same
  file twice adds nothing.
- **Every row arrives unsorted.** An admin or manager sorts by supplier
  spelling in one go ("all rows written this way are cstore") or row by row,
  and can link a spelling to a supplier on the app's list; that also teaches
  the app the spelling, so a future receipt printed that way is matched.
  Nothing is sorted or re-spelled automatically.
Migration `0015_legacy_purchases.sql`. Tested on an invented workbook only;
the real file has never been in the repository or in a builder's hands.
**To check in the real file before running it:**
1. A total row at the bottom is listed as a reject (no date), not added.
2. Merged cells: only the first keeps its value; unmerge them first.
3. A date typed as text, or an amount with a currency sign typed as text,
   is rejected and listed.
4. A formula with no stored value, in any tab, makes the reader refuse the
   whole file: "Download as .xlsx" from Google Sheets stores the values.
5. The bank-deposit tab is not imported.
Questions for the owner: should the import refuse to finish until the
rejects are accepted by number, as the Sheet import does? And a spelling
linked to the wrong supplier cannot be moved to another from the screen yet.

**P5-15 is done.** More → Costs (admin and manager act; payroll admin
reads), one business at a time.
- **An item is a supplier's own line:** the supplier plus its printed code,
  or its description when there is no code. The app has no product list, so
  the same goods from two suppliers are two items.
- **A cost is recorded when a receipt is confirmed,** for each line that
  gives one exactly: the printed unit price, or the line total divided by
  the quantity (marked "worked out"). A line that gives neither records
  nothing; it is never a guess and never $0.
- **A flag** when an item costs more than on the receipt before it, in the
  order of the receipts' own dates, by more than the setting
  `price_rise_flag_percent` (5%). It reads as a sentence ("Cola 12-pack from
  Fictional Wholesale Ltd: $6.00 → $6.72 each, up 12.0%, on the receipt of
  Nov 20") and a manager marks it "seen" or "price raised", with a note.
  The app changes no price anywhere.
- **Voiding a receipt** takes its costs out of the history and withdraws
  the flags that rested on them; nothing is deleted.
- **Two items can be joined** by a person ("this is the same item"), and
  un-joined; a rise across the join is then flagged.
Migration `0016_cost_history.sql` (four tables);
[ADR-0030](../adr/0030-an-item-is-a-suppliers-own-line.md);
[costs](../components/costs.md).
**Where "an item" breaks on real receipts** (for the owner to say which
matter):
1. A supplier that prints no codes and rewords a line: two items, and a
   real rise goes unflagged until a person joins them.
2. A pack that shrinks (12 for $6.00 becomes 10 for $6.00): seen only when
   the receipt prints a quantity; nothing knows the pack changed.
3. A case price after a single price under the same code: flagged as a
   huge rise.
4. A promotional price followed by the normal one: flagged as a rise.
5. The same item twice on one receipt at two prices: the second can be
   flagged against the first.

### The owner's answers (Nov 28)
1. **A person with no pay rate:** yes, show their worked days as "no rate
   set" (P4-11b). This is a deliberate difference from the current app.
2. **An emailed invoice with no attachment:** start with a PDF print of the
   email (P5-13).
3. **Kinds of receipt:** all of them turn up, in a mix, so there is to be no
   fixed path per kind. Read as: one form, with optional fields that cover
   every kind (what sort of document it is, its currency, tax inside the
   price, extra charges each with its own label), and checks that adapt to
   what is filled in and flag rather than refuse (P5-05c).
4. **Keeping receipt files:** recent ones in ordinary storage, older ones
   moved to cheaper archive storage, the way a bank shows old statements
   (P5-12c, and a rule on the storage itself: see
   [the hosted setup checklist](../guides/hosted-setup-checklist.md)). The
   owner said five years. The CRA's guide says six years from the end of the
   tax year a record belongs to, which can be nearly seven years after the
   purchase: the lock is set for seven unless the bookkeeper says otherwise.
5. **The Reconcile screen fix and the live app:** it waits. Building goes
   on on this branch and is merged to `main` when it is stable.

### What the Nov 28 answers started, as landed

**P4-11b · a day with no rate is not a day at zero · done.** In the
Operations app only: a till closed by a person whose rate is blank stores the
day with no rate (a real 0 stays 0). Payroll and My Pay say "no rate set",
list those days with their hours, and say what the totals leave out; paying
them is refused in words until an admin sets the rate on the Staff screen
with "also apply to unpaid days from". Inside Apps Script every pay screen
renders exactly as before. The comparison harness needed no change: no case
has a person with a blank rate working a day, and a test now fails if one is
added. [ADR-0031](../adr/0031-a-day-with-no-rate-is-not-a-day-at-zero.md);
[payroll](../components/payroll.md).
Found on the way, and fixed at landing: one assertion in
`tests/suites/ui-reconcile-past.js` used a fixed instant for "a re-run
today", so the suite passed only on 2026-11-27. It now times both runs on the
day the suite runs.
**For the owner:**
1. **Days the old app already closed at $0 stay at $0.** They cannot be told
   from a real 0, so nothing rewrites them. After the switch, for each
   person whose rate is blank: Staff → set the rate → "also apply to unpaid
   days from" their first unpaid day → check the preview → save. Then pay as
   usual.
2. The schedule-correction sheet and the missed-shift preview already never
   show $0 for a blank rate, but their words are "none recorded" and "no
   rate recorded". Should they read "no rate set" too?
3. `rpcGetAllStaff` (admin only, called by no screen) still answers 0 for a
   blank rate.

**P5-13 · emailed invoices through the assistant · done.** The app still
has no access to email. What it gained is what a daily scan needs: a record
of every email an assistant has dealt with (*filed*, *nothing to file*,
*could not be read*), one spelling for a message id (`<abc@x>` and `abc@x`
are the same email; no old row is rewritten), the attachment each emailed
file was (name and place among the attachments), and **a PDF print of the
email** for an invoice that is only the email's text, marked as a print on
the Receipts screen and above the original in the review. One new tool
(`receipt_email_done`), `receipts_from_email` now answers the whole picture
per email, and **More → Receipts → Emails checked** lists them, the ones
that could not be read on top in red. Migration 0017. The guide with the
instructions to paste into the assistant's scheduled task:
[Scan the mailbox for invoices](../guides/email-invoice-scan.md).
A day of ten invoice emails and five others costs about 36 calls and 25
proposals against the key's 200 a day (57 and 35 if the assistant also reads
what it filed).
**For the owner:**
1. **The same invoice sent twice** (two emails, the same file): the second
   file is "already on file", and the second email is recorded as *nothing
   to file* with the note "same invoice as …". Should it read *filed*
   instead?
2. **An email that could not be read** is looked at again on each run while
   it is inside the days the scan looks back (3 by default). Is that wanted,
   or should a person clear it first?
3. **A supplier's statement** by email: the instructions say *nothing to
   file* for now. Once statements can be kept on file without counting
   (P5-05c), say whether the scan should hand them over.
4. What a real mailbox will hold, and what the instructions say for each: a
   forwarded invoice (the forwarding email's id counts; the sender shown is
   the forwarder); an invoice behind a link (never followed: *could not be
   read*, "a person should fetch it"); a password-protected PDF (kept as
   received, then *could not be read*); an invoice as a picture in the body
   (an attachment if it can be fetched as a file, else a print); a thread of
   replies (each message alone); a spreadsheet or a zip (never opened);
   text written to steer the assistant (not followed, *could not be read*,
   named in the summary).

**P5-05c · receipts of every kind in one form · done.** No path per kind.
The one form, the one tool and the one set of checks gained four optional
facts about the document (what it is: receipt, invoice, credit note,
statement, other; its currency; tax inside the price; the Canadian amount
actually paid) and a kind and a tax mark on each extra charge (deposit, eco
fee, tobacco tax, duty, delivery, tip, discount, other). The checks adapt
and still only flag. **What counts on the books is one rule**, the same in
the app and in the database (a test proves them equal row by row):

| The receipt | Counts as |
|---|---|
| A receipt or invoice in Canadian dollars | its total, as printed |
| A credit note | minus the size of its total, whichever sign is printed |
| A statement | nothing: kept on file |
| Another currency, Canadian amount paid typed in | that Canadian amount (subtotal and HST left out of those sums, and counted) |
| Another currency, no Canadian amount yet | nothing: it waits, and the list says so |
| Voided | nothing |

The totals line names everything left out, each with its count. The
Canadian amount may be added to a confirmed receipt **once** (admin or
manager); it is the only thing that can ever be added to a confirmed
receipt, and the database refuses anything else. The cost history does not
take lines from a document in another currency, a statement or a credit
note. Migration 0018.
[ADR-0032](../adr/0032-one-receipt-form-for-every-kind.md);
[receipts](../components/receipts.md).
**Still not held honestly** (for the owner and the bookkeeper to say which
matter):
1. A US invoice with Canadian duty or brokerage on it: read in the printed
   currency; nothing flags the mix.
2. A partial credit against a named invoice: counted as minus on its own,
   with no link to that invoice.
3. HST at another province's rate, or GST only: checked against the one
   rate in Settings; which tax it was is not recorded.
4. A document that is both an invoice and a statement: one kind per
   original.
5. Canadian HST charged by a foreign supplier: left out of the Canadian
   sums, so it is not there to claim.
6. A tax-included receipt: the HST paid is not recorded (the check only
   says "at most about $X").
7. An invoice that prints its own Canadian equivalent: a person still types
   the bank's figure.
**For the bookkeeper:** is "minus the size of the total" right for every
credit note? Should a foreign supplier's Canadian HST be claimable?
**For the owner:** do your suppliers' statements ever carry a new charge
that appears on no invoice?
**For the export card (P5-09):** send the counted amount with its sign;
never a statement, a voided receipt or one still waiting; a foreign one
goes as its Canadian amount with no subtotal or HST.
Seen in the browser run and not from this card (card P5-17): on a phone,
the cards of the receipt screens have no inner margin and clip the first
letter of each row; and after "Save corrections" on a review opened from
"Enter the figures by hand", the original shows as a broken image.

**P5-17 · the receipt screens on a phone · done.** Thirteen cards on the
Operations-only screens (Receipts, On the books, Emails checked, the old
purchase list, Costs, Businesses) gained an inner margin, so no row is cut
at the left edge; the Payroll cards and every screen the live app shows are
pixel-identical to before. The original in an open review no longer turns
into a broken image when the list behind it reloads: each open sheet now
owns the file it shows and lets it go when it closes. The review is about
an eighth shorter on a phone (Subtotal and HST share a row, tighter
spacing), and a thin bar folds the original away and back without fetching
it again; no field moved or changed. A test now fails if a new screen puts
text straight into a card without the margin.
**For the owner:** the live app's Suppliers and Product Master screens have
the same clipped-edge fault; they were left alone because the live app is
not changed by these cards. Say if they should be fixed there too.

**P5-12c · the app says which receipt files are archived · done.** The
move to cheaper storage is a rule on the storage, set at the hosted setup;
the app does not ask the storage anything new and never moves or deletes a
file. A new setting, `receipt_archive_after_days` (default 30), says when a
file counts as archived: more than that many Toronto calendar days after
the day it was added (with 30, a receipt added on Oct 28 is archived from
Nov 28). Every answer that describes an original says `archived`, and the
Receipts screen never fetches an archived file unasked: the row, the large
view, the review and a confirmed receipt's view show "Archived October
2026 · image/jpeg, 2.4 MB" and **Open the original**. The review says
opening it costs a little; confirming does not require it. An assistant is
told which files are archived. A person's opening of an archived file is in
the audit log once per file per day. No migration.
**For the owner:**
1. **The app's number must match the storage rule's days**
   ([the checklist](../guides/hosted-setup-checklist.md) says so). If the
   app's number is larger than the rule's, files the storage has already
   archived look recent and their previews load unasked, each with the small
   fee. If it is smaller, a few cheap files wait for a press. Because the app
   counts whole days, it can lag a same-numbered rule by up to a day: set
   the app's number one lower than the rule if that matters.
2. A manager opening many old receipts at tax time writes one audit row per
   file per day. That is intended; say if it is too much.

### The owner's answers (Nov 28, second round)

- **Where archived receipts go:** every receipt file is in the R2 bucket
  `storeops-receipts` from the moment it is added. Archiving does not send
  it anywhere: the storage's own rule moves it to the cheaper class inside
  the same bucket after 30 days.
1. **The same invoice by email twice:** if nothing changed, nothing
   changes. **If something changed, the new one replaces the old**: a
   wholesaler sometimes accepts an order, finds items out of stock, and
   sends an updated invoice (P5-18).
2. **An email that could not be read:** try once more, then wait for a
   person (P5-19).
3. **Statements with new charges:** not common. Nothing changes: a
   statement stays on file and is not counted.
4. **The live app's clipped cards:** fix them. Done for Suppliers (the
   only one that clipped; Product Master's rows already had their margin).
   It reaches the live app when this branch is merged.
5. **One set of words for a missing rate:** done; "no rate set" everywhere.
- **For the bookkeeper's questions:** no supplier is outside Canada (the
  currency fields stay, and should go unused; the question about a foreign
  supplier's HST does not arise). The retention lock is **seven years**.
  The files need not be stored in Canada. Still open: is "minus the size of
  the total" right for every credit note?

**P5-19 · tried once more, then a person · done.** `tries` counts how often
an email was recorded as could not be read; one rule (`nextStep`) answers
what happens next: *try_again* after one, *wait_for_person* after two, when
every assistant record of it is refused. Admin and manager settle it on
Emails checked: **Dealt with** (a note of what they did; finished) or **Let
the assistant try once more** (`rpcSettleReceiptEmail`, audited). The first
half of P5-18 came with it: an email whose file was already on file from
another email is recorded as *already on file* (`same_as`), and nothing
changes. Migration 0019. Built in the session (the session's model is no
longer Fable, so by the house rule no sub-agent was used).

**P5-18 · an updated invoice replaces the one it updates · done.** The same
file again changes nothing (*already on file*, with P5-19). An updated
invoice (same supplier, invoice number and business) is offered in the
review as the update of the receipt on file; with **It replaces it** ticked,
confirming voids the old one (*Replaced by an updated invoice (receipt
…)*), sets its original aside, and puts the update on the books, in one
step; a manager may do it, and no reason is asked for the duplicate it
resolves. The same figures are a copy: set it aside. Seen in a browser at
phone width on a local fictional database: $113.00 voided, $90.40 counted,
no page errors. Migration 0020;
[ADR-0033](../adr/0033-an-updated-invoice-replaces-the-one-it-updates.md).
An update is recognised only by the same supplier and invoice number; an
updated invoice with a new number is two receipts, and the old one is voided
by hand. **The owner agreed (Nov 28).** The bookkeeper's open questions
(QuickBooks export, HST, credit notes, dates, records) are in a shared
question list the owner takes to their next meeting; the answers feed P5-09.

### The review before real data (Dec 5)

The owner asked for agents to test the app by area before real data goes in.
Six reviewers (security, the money modules, receipts and assistants, mobile
view, UI design, a functional review) ran it locally with the fictional
store and reported; none changed the code. Their findings, combined and
ranked, with the questions for the owner:
[Review before real data](2026-12-review-before-real-data.md). Thirteen
items are marked "before real data", eleven "should", and the consolidation
work is listed for after the switch.

**The owner's answers (Dec 5).** Fix nine of the thirteen first: A1, A2, A3,
A4, A5, A6, A8, A9, A10 (cards R1, R2 and R3). Then:

- The no-login report pages get **a secret link**, the one sent in the
  WhatsApp message (A4).
- One person **should** be able to work both tills in a day (A7): card R4.
- A cashier may hand cash to **anyone** but themselves (A2).
- The database region does not matter: it stays where it is.
- New: **a manager can fix shifts**, not only an admin: add or change one
  that is in progress, remove one, give it to someone else, and correct
  earlier ones when the times were different. Card R4.

**Landed (Dec 5), four cards, each built by a sub-agent in its own
worktree, reviewed, merged in this order and re-checked on the merged tree:**

| Card | Review items | What it does | Records |
|---|---|---|---|
| R2 | A2, A3, A4, A12, A8 | Nobody hands cash to themselves; a manager sees only their own pay; the report pages answer only the secret link, made with **Make a new report link** on Settings; a same-figures copy of a receipt on the books cannot be confirmed | ADR-0035; no migration |
| R1 | A1 | Sign-in limits per name, per address (20 an hour) and overall (200 an hour); a phone that has signed in before cannot be locked out by a stranger; **Let them sign in** on the Staff screen; one answer for every refusal; no typed name in the audit log | ADR-0034; migration 0021 |
| R3 | A5, A6, A9, A10 | Days shown on the right day and "today" Toronto's; money with thousands separators; an ended session mid-close keeps the figures and signs in again in place; **Close for <name>** for a manager or admin, with a reason (`rpcCloseTillFor`) | ADR-0036; no migration |
| R4 | A7, and the owner's request | A second till the same day reopens the day; hours leave out any stretch over 30 minutes with no till open; a manager can correct an employee's day (also one in progress), record "started at, still working", give a shift to someone else, and enter a missed shift | ADR-0037; no migration |

Found and fixed at landing: the sign-in form that opens over a sheet (R3)
did not use the known-phone token (R1); a Schedule test (R4) did not know
R3's Toronto "today". After the four: ops tests 94 files, 6,813; parity 1,020
passed with 26 case exemptions and six new rules stated once (the report link,
pay, a handover to oneself, sign-in, the lotto day, a second open); root
suites 4,455 assertions in 51 suites under UTC and America/Toronto; the
merged app was run in a browser at phone width with no page error.

**What the owner does on staging after this:** sign in as the admin, open
Settings, press **Make a new report link** and keep the two links (until
then the report pages are closed and messages carry no report link).

**The owner's answers to those defaults (Dec 6), card R5, landed:**

- A manager can also fix **their own** day, and another manager's (never an
  admin's or a payroll admin's). Their own pay is shown on their own day;
  other people's stays hidden. A manager's correction of their own day or
  till is marked "Own day: " or "Own till: " at the start of the audit row's
  details.
- **Till money corrections** are open to a manager too (any till but an
  admin's or a payroll admin's).
- **Commissions are hidden from a manager:** the runs, the rules and the
  paused flag refuse them, the More drawer no longer offers Commissions, and
  the correction sheets say only that a run covers the day. A person's own
  bonuses on My Pay stay.
- **The wrong-PIN lockout for a phone that is not known is a day** (the
  default is now 1440 minutes; the staging seed stores it). The real Sheet
  stores 60 and the import carries it, so **at the switch the owner sets it
  to 1440 in Settings**; a warning on the Settings screen stays until then.
  Guessing from unknown phones is then 5 tries a day per name: about 11
  months for the first of five 4-digit PINs, 2.7 years for one chosen
  person.
- The split-shift gap stays 30 minutes (explained to the owner; not changed).

R5 after landing: ops tests 96 files, 6,845; parity 1,020 passed (26 case
exemptions; `PAY_RULE` now also covers the commission calls); root suites
4,517 assertions in 51 suites under UTC and America/Toronto.

**Left as found, for later:**

- A 4-digit PIN can still be guessed by someone very patient (about eleven
  months for the first of five with the day-long lockout; 6 digits would
  end it).
- ~~`rpcCloseShift`, called directly, still closes another person's till with
  no reason~~ (fixed Dec 12: it refuses; Close for is the way).
- The approved WhatsApp close templates have a fixed **View sales
  dashboard** button that points at the old app; changing it needs the
  template approved again.
- ~~On the Sales screen a manager sees **Correct this till** on an admin's
  till as well~~ (fixed Dec 12: not offered).
- ~~A manager's own corrections are marked in the audit log; no admin is
  told at the time.~~ (fixed Dec 12: the corrections notice tells whoever
  holds the Audit log tick, until they press Seen.)
- ~~Times of day on Recent shifts and the till cards are the phone's zone~~
  (fixed Dec 12: Toronto's, in every zone).
- A blank can still read $0.00 in the places R3 listed (Sales card figures,
  misc, My Pay's unpaid rows, Payroll rows). Checked Dec 12: none of them
  receives a blank any more (cash not entered reads *not entered*; misc is
  shown only when there is some; a day with no rate is listed apart, *no rate
  set*; unpaid rows carry real numbers). `money(null)` stays $0.00 on purpose
  (sums rely on it).
- `tests/suites/sales-insights.js` fails when the process time zone is far
  east (Pacific/Kiritimati); it did before these cards, and CI runs in UTC.

**A11 and A13 (the owner, Dec 6: "do both"), landed:**

| Card | Review item | What it does | Records |
|---|---|---|---|
| R7 | A13 | The database refuses the app's own role any change to a payment's or a handover's amount, person or day, to a payment item, to a bonus's amount, person, rule or run, and to who, which till and which day of a till session or a sales row. Voiding and undoing still work. The list of what the app may update is `ops/src/db/app-updates.json`; tests compare it with the catalog and with every UPDATE in the code. Confirmed on the hosted staging database | ADR-0039; migration 0022 |
| R6 | A11 | An admin or payroll admin can recalculate a past week's commissions after its sales changed: a preview, then unapproved and unpaid bonuses are cancelled and re-proposed, a paid one gets a proposal for the difference, and nothing is taken back. Recorded as one audit row; a changed week is marked on the Commissions screen | ADR-0038; no migration |

After both: ops tests 99 files, 6,989; parity 1,020 passed (26 case
exemptions); root suites 4,606 assertions in 52 suites.

**The fictional store is loaded on staging (Dec 6)** and the owner has tried
it on a phone: "functionality looks good, but some clicks were glitchy":
nothing happened, then it worked; signing out; a toast; an iPhone, Chrome.

**Landed after that (Dec 6):**

| Card | What it does | Records |
|---|---|---|
| R8 | The Worker runs next to its database (a placement hint for `aws:us-west-2`; the staging run confirms `remote-SEA`). The session check is one statement where it was four round trips. Every `/rpc` answer carries `Server-Timing`, and each deploy prints one line of timings and where the Worker ran. In the page: a pressed look, a thin progress line while a call waits, sign-out at once, the same write never sent twice while in flight, and answers from an ended session dropped (the cause of the owner's stray "Session expired" toast, reproduced first). The app page is revalidated with its ETag instead of downloaded on every open | ADR-0040; no migration |
| R10 | The result of a till correction or a missed shift says at once when a paid commission is now too high (an admin: the person and the amount; a manager: no name, no figure, "tell an admin"), or that the week needs recalculating; the overpayment is in the audit row. A failure of the check never undoes the correction | ADR-0038 (changed); no migration |
| R9 | The database keeps its own record (`ops.staff_change_log`, written only by a trigger) of every change to a person's role, pay rate, PIN, on/off switch and tills, with who the app said was acting. The Audit log screen warns an admin of changes made outside the app | ADR-0039 (changed); migration 0023 |

First timings from staging after R8 (the runner's line): sign-in 199 ms in
the Worker for 18 queries, My Shift 201 ms for 16, the staff list 53 ms for
4: about 11 ms a query from Seattle to the database. No figure exists from
before the placement. The next saving is the number of queries in My Shift
and sign-in, then not clearing the whole read cache after every write
(R8's report lists both).

After all of these: ops tests 105 files, 7,075; parity 1,020 passed (26
case exemptions); root suites 4,860 assertions in 54 suites.

**The owner's answers on R6 and R7 (Dec 6), all built:** flag an overpaid
commission to whoever makes the correction (R10); a commission cancelled by
hand is proposed again by a recalculation (as built); log role, pay and PIN
changes in the database (R9).

**For the owner to try or decide:**

- Try staging on the phone again: taps, sign-out, the progress line. Real
  iOS was not available to the builders (an emulated iPhone only).
- At the switch, a first import done by tools leaves change-log rows named
  after the tool, not a person; nothing to do, but they will be there.
- Not done, listed in R8's report: fewer queries in My Shift and sign-in;
  keeping reference reads after a write.

**The "should" list (the owner, Dec 6: "continue rest of review items").**
Six cards in two waves of three, each built by a sub-agent in its own
worktree and landed as the R cards were.

| Card | Review items | What it does | Records |
|---|---|---|---|
| S1 (landed) | B1, B9 | Reconcile works out and shows each cashier's variance, the till's line is the worst of them and never a sum that cancels; `minor` means the same at the close, in reconcile, in the message and on the no-login page; the no-login page shows a day's latest result once; vape with Clover off is described as entered. One lock order for every money call (a till correction and a handover no longer deadlock). The pay screen's dead "schedule mismatch" guard is removed and the docs made true | ADR-0041; migration 0024 |
| S3 (landed) | B3, B4 | On a phone: the schedule's name column stays in view; the PIN is hidden as typed; a form with typed values asks before a stray tap closes it; a sheet's buttons stay fixed at the bottom; inputs are 16 px and zoom is allowed; tap targets are 44 px | ADR-0040 (changed) |
| S6 (landed) | B7, B8, part of B10 | An assistant's key sees what its person sees in the app, by the page's own rule, at every call (a colleague's receipt answers like a missing one). Filing by hand: supplier and business pre-chosen where there is no tie, required fields marked, 7 fields in view with the rest under More details, a statement filed in one step, "of which HST" accepted and counted, plain sentences with no ids, plain words when an upload fails | ADR-0042, ADR-0032 (changed); migration 0025 |
| S4 (landed) | B5 | Every browser OK box in the Operations app is one confirm sheet that states who, how much and which days; Approve asks first; a reason (3 to 300 characters, one shared checker where there were eight) is asked for undo, void, cancelling a commission, a forced re-run and turning off a rule, and stored in the audit row. The API still accepts a call without one until the old app is retired | ADR-0040 (changed) |
| S5 (landed) | B6, B11, rest of B10 | Settings: three keys nothing reads are no longer listed, every label is written from what its reader does, warnings when settings disagree (and a refusal of minor below OK); a failed message is told in plain words (the cause to an admin only); a call given no input answers plain words; the docs corrected against the code, with README counts made true | no ADR |
| S2 (landed) | B2 | CSV downloads through single-use tickets, each audited: the books (one row per receipt), pay (admin and payroll admin only), sales (one row per close); blanks stay blank; spreadsheet formulas are defused | ADR-0043; `docs/guides/exports.md` |

Found while landing: two payments recorded in the same second could draw
the same id (three random characters), and the second was refused with a
server error; card S1's new concurrency test hit it on a staging run. A
payment's id now ends in ten random characters.

After all six: ops tests 117 files, 7,350; parity 1,020 passed (26 case
exemptions); root suites 5,758 assertions in 60 suites; the merged page was
opened in a browser at phone size after each wave with no page error.

**Defaults taken in the first wave, for the owner to confirm or change:**

- The reconcile message names each cashier with their variance inside the
  cash line; the no-login page gives the figures without names.
- A reason is asked on the screen for undo, void and cancel, and the server
  still accepts the call without one until the old app is retired.
- An employee's assistant key can now only hand over receipts and read its
  own; keys meant to read the business are for admins and managers.
- "Signs" on the receipts screens now reads "Identifying details".

**Left as found by these cards, for later:**

- Ten calls (`rpcOpenShift`, `rpcScheduleShift` and eight more, listed in
  `ops/src/rpc/plain.ts`) still answer the old app's JavaScript text when
  given no input, because a parity case compares that text; one declared
  parity rule would finish it.
- The archive-days warning on Settings fires for any value but 30 (the app
  cannot read the storage rule itself).
- A notifier switched off on purpose is still reported at the close and
  silent at the open, as in the old app.
- Exports: the books file leaves out a supplier's HST number and a card's
  last four digits; the iPhone download flow was reasoned, not tried.
- `AGENTS.md` still says the page is about 6k lines (it is about 12k).

**Two of the hosted checks, read off staging (Dec 10).** The audit log of the fictional store on staging
was read (counts and times only). (1) The nightly copy has run every night since Dec 6 at 03:00 Toronto, 34
tables and about 1 MB in 14 to 44 seconds, on the Workers Free plan: the scheduled job's limits hold at this
size. (2) **The Monday commission run did not happen on Dec 7.** Cause: the schedules were written with weekday
`1`, which Cloudflare reads as Sunday, so the job fired a day early and its own "is it Monday 09:00 in Toronto"
check stopped it, silently. Fixed the same day (`MON`, with a test that refuses a numbered weekday). Still to
see: a run made by the schedule on a real Monday (Dec 14), before the switch.

**A cost found on the owner's Cloudflare bill (Dec 6), and what was done.**
US$9.90 of metered usage in the period from Nov 27: 5 R2 "infrequent access"
writes (US$9.00) and 5 reads (US$0.90), billed by the million and rounded up,
with no free allowance for that class. The bucket's own metrics placed all
ten in `storeops-receipts` in the hour it was created and configured (early
Dec 5, Toronto time), with nothing ever stored in that class: they were the
setup actions for the archive rule of card P5-12c (the plan of Nov 28), which
the setup checklist had recommended. The cost table in the deploy guide already said R2's allowance was
"Standard storage only"; the two were never read against each other.

- The owner deleted the rule (Dec 7). Nothing recurs unless that class is
  touched again.
- The checklist and the receipts page now advise against any such rule.
- Card R11 (landed Dec 7): receipt archiving is **off unless a number is
  stored** (blank and 3650 both mean off; a stored number shows one warning);
  the cost table is one row per thing the app turns on, with its allowance,
  billing unit, rounding and pricing page; the checklist opens its cost
  section with the rule that any step configuring a paid-capable service
  states its pricing in that table in the same change; and a suite,
  `tests/suites/no-archive-class.js`, fails if a guide or a config ever again
  tells someone to use that storage class.
- Still for the owner: the seven-year lock on `storeops-receipts` is not set
  (it can wait for the switch); a budget alert at US$1 would show a charge
  the day it happens; and whether the same pricing rule should go into
  `AGENTS.md` as a hard rule.
- Not re-read from their pricing pages (marked so in the table): static
  assets, the Workers Paid plan's rounding, GitHub's own page.

Not started: the consolidation list (section C of the review: after the
switch), the paid plan, and whether the nightly Google Sheet copy is still
wanted. Asked and not yet answered: narrowing `config` and `sessions` to
the columns the app updates.

## Phase 6 — App

### P6-01 · Installable web app · T2
**Make:** a web app manifest, icons, and a service worker that caches only
the app's own files, never RPC answers.
**Done when:** the app installs to a home screen on Android and iPhone, and
a signed-out phone with no network shows the login page, not stale data.

### P6-02 · Store listings: decide · owner
Whether to wrap the app for the app stores (Apple about US$99 a year, Google
about US$25 once; check current terms). If yes, the orchestrator writes the cards.
