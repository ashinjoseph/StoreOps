# 0053. Access is ticked per person; the role is a label

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [access](../components/access.md), [staff-admin](../components/staff-admin.md), [assistants](../components/assistants.md)

## Context

What a person could do was decided by their role (admin, manager, payroll
admin, employee): the router compared it with each call's list, and about 136
checks inside the code compared it again. The owner asked (Dec 12, 2026) for an
admin screen to tick or untick what each person may do, keeping roles only for
display, and answered seven questions: a manager may be given Pay or
Commissions; no limits per store; an assistant key follows its person's ticks;
"whom you act on" by the abilities; changing a label offers its ticks, never
silently; the cash manager setting becomes a tick; and each person gets a
drop-down of labels, including labels the admin adds.

## Decision

1. **Twenty abilities** (`ops/src/auth/abilities.ts`), each held on day one by
   exactly the roles that had it. Each live call names the one it needs
   (`ops/contracts/rpc-access.json`); a test proves day one gives today's
   answers.
2. **Ticks are rows** (`ops.staff_access`): who gave each, when and why; taken
   away by marking, never deleted. A person never ticked holds their role's
   day-one ticks. **Labels** (`ops.access_labels`, the four built-ins and the
   admin's own) are a name and preset ticks; `ops.staff.access_label` is the
   person's. `ops.staff.role` stays for the old app's data.
3. **One question decides**: `can(session, ability)` / `requireAbility`, in the
   router and in every check inside the code; the person acted on must hold
   nothing the actor lacks (`holdsMoreThan`). A test fails on any role check
   left outside `src/auth/` that is not listed with its reason.
4. **Rails:** give or take away only what you hold; never change someone who
   holds what you lack; never your own Access; somebody active always holds
   Access, Settings and Staff; a reason every time; one audit row per change.
5. **Keys follow their person:** an assistant key reads its person's ticks with
   the key, so a tick taken away applies on its next call.
6. **Refusals keep today's words** when the role never held the ability (the
   comparison with the old app is unchanged); a refusal for a tick taken away
   names it.

## Consequences

- ✅ The owner can give one person one more thing (a manager Pay, a payroll
  admin Deliveries) without a new role, and see in the audit log who did it
  and why.
- ✅ Nobody's access changed on the day it went live.
- ⚠️ A person never ticked still follows their role, so a role changed on the
  Staff screen changes what they may do, as before; once anyone changes one of
  their ticks, the role no longer counts for them.
- ⚠️ The header and the Staff screen still show the role; the Access screen
  shows the label. They start equal and may drift when an admin gives a label
  of their own.
- ⚠️ Five role checks stay, each listed with why (the router's fallback for
  calls never moved, the contract's checks, the "an active Admin" rule on the
  Staff screen, the old app's admin-only "open a till for someone else", the
  owner's import tool).

## Alternatives considered

- **More roles** (shift lead, driver…): every new combination is a new role,
  and the owner wanted to choose per person.
- **Ticks per screen only, enforced on the page:** hiding a button is not
  enforcement (AGENTS.md hard rule 5).
- **Deleting a tick to take it away:** loses who had it and why; money and
  access records here are marked, never deleted.
