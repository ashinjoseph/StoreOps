# Access ticked per person; the role becomes a label

Status: built (Dec 12) on the working branch, not live: cards A1 to D1 (the abilities, the tables, the session, the router and every inside check, the Access screen, assistant keys). The docs card E1 closes it.
screen for admin, where admin can select or unselect roles or module access for
any user; we will only keep roles like manager or admin for the sake of
display". This page is the investigation and the plan to build it.

## Today

A person's **role** (`ops.staff.role`: admin, manager, payroll_admin,
employee) decides everything:

- **The router** compares the session's role with each call's list before any
  handler runs (`ops/src/rpc/router.ts`). `ops/contracts/rpc.json` (the old
  app's calls, generated) and `ops/contracts/rpc-ops.json` (89 calls of the
  Operations app's own) hold those lists.
- **About 136 checks inside handlers and modules** repeat or refine it: pay
  seen by admin or payroll admin only (`ops/src/auth/roles.ts`); commissions
  hidden from a manager; some receipt actions admin-only (confirming a
  duplicate, learning a business sign, cost catch-up, editing businesses);
  exports and receipt originals, which are outside `/rpc`.
- **Checks about whom you act on**, which no screen tick can express: a manager
  may fix an employee's or another manager's day or till, never an admin's or a
  payroll admin's; a manager may add an employee only; nobody changes their own
  role; the last admin can't be removed; a delivery is acted on by its driver, a
  manager or an admin.
- **The page**: `MORE_ITEMS` in `src/Index.html` (20 screens, each with a
  `roles` list) and about 57 more role tests (buttons, background loading).
- **Assistant keys** follow their person: each tool names the call behind its
  screen and reads that call's roles (`ops/src/mcp/tools.ts`).
- One grant to a single person already exists: the `cash_manager_staff_id`
  setting gives that person everyone's cash.

## The design

**Abilities, ticked per person.** Each starts held by today's roles, so nothing
changes for anyone on the day it goes live:

| Ability | Held on day one by |
|---|---|
| Sales (view, export) | admin, manager, payroll admin |
| Reconcile (view, re-run) | admin, manager, payroll admin |
| Tills: correct, or close for someone else | admin, manager |
| Schedule and hours (change, correct, missed shift) | admin, manager |
| Hours: edit clock times | admin |
| Pay: see everyone's, pay, undo, bonuses | admin, payroll admin |
| Create a bonus | admin |
| Commissions (runs, rules, recalculate) | admin, payroll admin |
| Receipts and purchases: view | admin, manager, payroll admin |
| Receipts and purchases: change | admin, manager |
| Businesses: edit, signs, cost catch-up, confirm a duplicate | admin |
| Check a price | admin, manager |
| Deliveries: plan and run any | admin, manager |
| Cash: see everyone's | admin, and the cash manager |
| Staff: list, add an employee, allow sign-in | admin, manager |
| Staff: rates, PINs, roles | admin |
| Settings (till link, report link, backups) | admin |
| Assistant keys | admin |
| Audit log | admin |
| Access (the new screen) | admin |

Everyone keeps, with no tick: their own shift, the schedule, My Pay, their own
cash, sending a receipt, My deliveries.

**Storage.** A new table, `ops.staff_access` (person, ability, granted by and
when, revoked by and when, reason). The app may add a row and mark one revoked,
never delete one, so the table is its own history; every change is also an
audit row. The migration fills it from today's roles and is safe to run twice.

**Server.** One map from every call to an ability (beside the contracts, never
editing the generated `rpc.json`), with a test that proves the day-one map
equals today's role lists. The router checks the session's abilities, read in
the same query that reads the session (no extra database trip). The inside
checks become one `can(session, ability)`.

**Whom you act on:** you may act on a person only if they hold no ability you
lack. On day one this gives today's answers (a manager can't act on an admin or
a payroll admin; can on another manager or an employee).

**Page.** The person's abilities come with sign-in; `MORE_ITEMS` gets an
ability per screen, in the Operations app only; one `can_()` helper replaces
the role tests. The **Access** screen: one card per person, grouped ticks, a
reason for each change.

**Assistant keys** follow the ticks through the same map: a tick taken away
applies on the key's next call.

**Safety rails.** Nobody grants an ability they don't hold; only a holder of
Access changes ticks; there is always at least one active person holding
Access, Settings and Staff (rates); nobody removes their own Access.

## Rules it keeps

Abilities come from the session only and are checked on the server: hiding a
button is not enforcement (AGENTS.md rule 5). The comparison with the old app
keeps passing while the defaults hold. The old copy of the page (Apps Script)
is unchanged.

## Cards, in order

| Card | What | Done when | Size |
|---|---|---|---|
| A1 (built Dec 12: `ops/src/auth/abilities.ts`, `ops/contracts/rpc-access.json`, `ops/test/abilities.test.ts`) | The ability list and the day-one map | Every call and every assistant tool is mapped; a test fails on an unmapped one; the defaults equal today's roles | S |
| A2 (built Dec 12: `ops/migrations/0031_staff_access.sql`, `ops/test/staff-access-migration.test.ts`) | Migration: `ops.staff_access`, `ops.access_labels` and `ops.staff.access_label`, filled from roles | Runs twice safely; the app can't delete a row; what it fills equals the defaults | M |
| A3 (built Dec 12: `ops/src/auth/sessions.ts`, `can()` in `abilities.ts`, `ops/test/session-abilities.test.ts`) | The session carries the abilities; a person never ticked holds their role's day-one ticks | No extra query per call | S |
| B1 (built Dec 12: `ops/src/rpc/router.ts`, `ops/test/router-abilities.test.ts`) | The router checks abilities | A manager ticked for Pay may pay; an admin with Settings unticked is refused; the comparison unchanged | M |
| B2 (built Dec 12, all areas in one change: `requireAbility`, `holdsMoreThan`, `ops/src/auth/held.ts`; guard `ops/test/no-role-checks.test.ts`) | The inside checks, one area per card (pay; receipts and costs; staff; tills and days, with "whom"; deliveries and exports) | A guard test fails on any role check left outside `auth/` | 5 × S–M |
| B3 (built Dec 12: `ops/src/modules/access.ts`, `rpcGetAccess`, `rpcSetAccess`, `rpcSetAccessLabel`, `rpcSaveAccessLabel`, migration 0032, `ops/test/access.test.ts`) | Read and change access, with the rails and audit rows; a new person gets their label's ticks; a role change moves the label, never the ticks | Each rail refused in words | M |
| C1 (built Dec 12: `rpcGetMyAccess`, the Access screen in `src/Index.html`, `tests/suites/ui-access.js`) | The Access screen | Screenshot; ticks and reasons; the More menu follows | M–L |
| D1 (built Dec 12: `ops/src/mcp/keys.ts`, `tools.ts`, `ops/test/mcp-ticks.test.ts`) | Assistant keys follow the ticks | A removed tick applies on the next call | S |
| E1 | Docs: an ADR ("access is ticked per person; the role is a label"), a component page, AGENTS.md rule 5 | Docs guard green | S |

A1 to B1 change nothing anyone sees while the defaults hold.

## The owner's answers (Dec 12)

1. **A manager may be given Pay or Commissions:** yes. Only someone who holds
   the ability can give it.
2. **Limits per store:** no. Which till a person may open stays as it is
   (`companies_authorized`).
3. **Assistant keys:** a key is not a user of its own. It is made for one
   person and can do only what that person is ticked for, within the key's
   own right (read, or read and propose). A tick taken away applies on the
   key's next call. *(The owner asked what this meant; answered so, and built
   so unless the owner wants assistants to have a login of their own.)*
4. **Whom you act on:** the abilities rule ("holds nothing you lack").
5. **Changing someone's label:** offer to apply that label's ticks; never reset
   ticks silently.
6. **The cash manager setting** becomes the tick "Cash: see everyone's".
7. **Labels:** each person has a **drop-down** of labels on the Access screen:
   the four of today (Admin, Manager, Payroll admin, Employee) and labels the
   admin adds (for example "Shift lead", "Driver"). A label is a name and a
   set of preset ticks; choosing it offers to apply them (answer 5). The
   label is for display; the ticks decide.

**What answer 7 adds to the build.** Labels of the admin's own need somewhere
to live without touching the role column the old app's data uses (rule 2:
schema changes append):

- a table `ops.access_labels` (name, preset abilities, who made it, when),
  seeded with the four of today, each with today's defaults;
- a column appended to `ops.staff`, `access_label`, filled from the role at
  migration;
- `ops.staff.role` stays as it is until every check reads abilities (card B2
  done); after that it is kept in step with the label's nearest built-in
  (admin, manager, payroll admin or employee) for the old app's tables only.

Card A2 grows by these two; card C1 gains the drop-down and a small "Labels"
editor (add, rename, set preset ticks; a label in use can't be deleted).

## Risks

- **A missed check fails open.** About 136 server checks name a role; one left
  behind (for example `role === "admin"`) would let an admin whose tick was
  removed through. The guard test in B2 is what stops it.
- A table that already exists, `ops.staff_stores`, holds a per-store role that
  nothing reads.
- `rpcGetCommissionRuns` lists a manager in its contract but refuses one in the
  code: the map follows what the code allows.
- Exports and receipt originals check access outside `/rpc` and need the same
  change.
- The database's record of role changes (`staff_change_log`) would miss tick
  changes unless a trigger is added for the new table.

## Notes from building

- **A2/B3:** a person added through the Staff screen gets their role as label
  and that label's ticks (B3). A person never ticked (no tick row: an employee
  added, who gets none, or a row put straight into the database) holds their
  role's day-one ticks, so a role change on the Staff screen changes what they
  may do exactly as it does today; once anyone has given or taken away one of
  their ticks, the role no longer counts for them.
- **B3:** a person's ticks go with their row if it is ever deleted (only the
  owner's tools and tests can delete a person; 0032).
- The four built-in labels are seed rows: the restore treats them as it treats
  the store row (`MIGRATION_SEEDS`), and the cutover check lists the two tables
  as the new app's own.
- **B1/B2:** a refusal keeps today's words when the person's role never held the
  ability ("FORBIDDEN: requires admin or manager, got employee"), so the
  comparison with the old app is unchanged; when the tick was taken away it
  names the tick ("Bram Hale does not hold ... (an admin gives it on the Access
  screen)"). The file download (`rpcStartExport`) still needs Sales at the
  router, then the file's own tick (Pay for the pay file).
- **Left on purpose** (`ops/test/no-role-checks.test.ts` lists each with why):
  the router's fallback for calls never moved from the old app, the contract's
  own checks, the Staff screen's "an active person labelled Admin" rule, the
  old app's admin-only "open a till for someone else", and the owner's import
  tool.
