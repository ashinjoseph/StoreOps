# Access: who may do what

> What each person may do is a set of ticks an admin chooses; the role is a
> label for show.

<!-- No screenshot: the screen exists only in the Operations app (ADR-0023), and the
     docs runtime (scripts/docs/runtime.js) runs the Apps Script server, which has no
     access calls. Nothing in scripts/docs/screens.js can render it. -->

## What it does

The owner's request (Dec 12, 2026;
[the plan](../plans/2026-12-access-per-person.md),
[ADR-0053](../adr/0053-access-is-ticked-per-person-and-the-role-is-a-label.md)):

- **More → Access** (whoever holds the Access tick; an admin on day one). Each
  person has a **label** from a drop-down (Admin, Manager, Payroll admin,
  Employee, and any label the admin adds, such as Shift lead or Driver) and
  their **ticks**, grouped: Sales and reconcile, Tills and hours, Pay,
  Purchases, Deliveries, People, Settings.
- **Save** sets the person's ticks to exactly the ones ticked, after a reason.
- **Changing the label** offers that label's ticks with a box left unticked:
  ticks are never changed silently.
- **Labels** are added and changed below the people: a name and preset ticks.
  A built-in label keeps its name; its ticks can change. Labels are never
  deleted.
- **The More menu follows the ticks** in the Operations app: a manager given
  Pay sees Payroll.
- **Assistant keys follow their person:** a tick taken away applies on the
  key's next call.

## How it works

```mermaid
flowchart LR
  P[Phone or assistant key] -->|call| R[Router]
  R -->|session + ticks, one read| S[(ops.staff_access)]
  R -->|ability the call needs| M[rpc-access.json]
  R -->|holds it?| H[Handler]
  H -->|can / requireAbility / whom| C{Allowed?}
  C -->|yes| W[Do it, audit it]
  C -->|no| N[FORBIDDEN, in words]
```

1. Every call reads the person's standing ticks with the session (one
   statement; a person never ticked gets their role's day-one ticks).
2. The router looks up the ability the call needs and lets it through only if
   the person holds it.
3. Inside, the code asks the same question again where it matters (a file to
   download, a receipt to confirm, a person's day to fix), and for "whom you act
   on" checks that the other person holds nothing you lack.
4. An assistant key does the same with its person's ticks.

## Rules it must not break

- **Ticks decide, everywhere.** The router and every check inside the code ask
  `can()` / `requireAbility` (`ops/src/auth/abilities.ts`); the person acted on
  must hold nothing the actor lacks. `ops/test/no-role-checks.test.ts` fails on
  a role check left in the code outside the listed few.
- **Day one is today.** Each ability starts with exactly the roles that had it
  (`ops/test/abilities.test.ts`); a person never ticked holds their role's
  ticks.
- **Rails:** only what you hold; never someone who holds what you lack; never
  your own Access; somebody active always holds Access, Settings and Staff; a
  reason every time.
- **Nothing is deleted:** a tick taken away is marked (who, when, why); every
  change is one audit row (`access.change`, `access.label`,
  `access.label_add`, `access.label_change`).
- **Roles from the session only** (AGENTS.md rule 5): the ticks are read with
  the session, never taken from the page.

## Data

Migrations 0031 and 0032: `ops.access_labels` (label, name, built in, preset
ticks), `ops.staff_access` (one row per tick given; taken away by marking),
`ops.staff.access_label` (appended). The app may update only the columns in
`ops/src/db/app-updates.json`.

## Code map

| Part | Where |
|---|---|
| The abilities, day one, `can`, `requireAbility` | `ops/src/auth/abilities.ts` |
| Which ability each call needs | `ops/contracts/rpc-access.json` |
| A person's ticks from the database | `ops/src/auth/held.ts` |
| Read and change ticks and labels | `ops/src/modules/access.ts`; `rpcGetAccess`, `rpcSetAccess`, `rpcSetAccessLabel`, `rpcSaveAccessLabel`, `rpcGetMyAccess` |
| The router's check | `ops/src/rpc/router.ts` |
| Assistant keys | `ops/src/mcp/keys.ts`, `ops/src/mcp/tools.ts` |
| The screen and the menu | `src/Index.html` (`loadAccessTab`, `moreItemsFor_`) |

## Tests

| Suite | What it pins |
|---|---|
| `ops/test/abilities.test.ts` | every call mapped; day one equals the role lists |
| `ops/test/staff-access-migration.test.ts` | the fill from roles; twice; a removed tick stays away; the app's rights |
| `ops/test/session-abilities.test.ts` | the session carries the ticks, in one statement |
| `ops/test/access.test.ts` | the calls, the rails, labels, new people, role changes |
| `ops/test/router-abilities.test.ts` | the router decides by ticks; today's words |
| `ops/test/mcp-ticks.test.ts` | keys follow their person's ticks |
| `ops/test/no-role-checks.test.ts` | no role check left outside `src/auth/` |
| `tests/suites/ui-access.js` | the screen: locked ticks and people, Save, a label change, a refusal |

## History

- **Dec 12, 2026: built** (cards A1 to D1 of the plan; not live).
