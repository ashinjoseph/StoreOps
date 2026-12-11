# 0042. An assistant's key sees what its person sees

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [assistants](../components/assistants.md), [receipts](../components/receipts.md)

## Context

An assistant key is made for one person ([ADR-0025](0025-assistants-come-in-through-mcp-and-only-propose.md)).
The review before real data (item B7) found that a key made for an employee
listed and was shown **every** waiting receipt original, and the sender of
every emailed one, though the app shows an employee only their own uploads of
the last 7 days (the inbox's rule, `originals.maySee`). The tools read "for the
business, not for one person". With real receipts that is a colleague's or the
owner's invoices, card numbers and suppliers handed to whoever holds an
employee's key. Going through every tool found more of the same: an employee's
key could read the businesses' identifying details (the Businesses screen is
for an admin, a manager and a payroll admin), see and record the emails an
assistant checked (the same roles' screen), and propose drafts, whose answer
names other receipts on file (entering figures by hand is an admin's or a
manager's).

## Decision

**A key sees exactly what its person may see in the app, by the person's role
and on/off switch as they are at each call.**

1. **One rule for receipt originals.** `receipts_to_read` and `receipt_original`
   ask the page's own rule (`originals.seeWindow`, and `maySee` for one row;
   the inbox and the file route ask the same function): an admin, a manager or
   a payroll admin every original; anyone else only their own uploads of the
   last 7 days. The list, its count and its page cursor are filtered by it; a
   cursor the person may not see is an unknown one (an empty page).
2. **Someone else's original answers as one that does not exist**, byte for
   byte. The door records the call as refused, `not_yours`, in
   `ops.assistant_calls` (migration 0025), so it counts in the key's per-minute
   limit and its calls today like any other refusal, and an admin can see it.
3. **A tool whose screen the person's role may not see is refused**, and not
   listed in `tools/list`. Each tool names its screen: the call of the app's
   contract (`ops/contracts/rpc-ops.json`) whose screen shows what it answers;
   the roles are read from the contract, never written a second time. Refused
   as `not_for_role`, in words that say why.
4. **The role and the switch are read at each call**, with the key's row under
   the call's lock (`keys.lockKey`): a person switched off stops the key at once
   (401, as before); a role changed in the middle of the day takes effect on the
   next call.

| Tool | What it answers | The app's screen (call) | Who sees it there | Since this ADR |
|---|---|---|---|---|
| `whoami` | the key itself | the Assistants screen shows the key to an admin; the person knows their own key | every role | already right |
| `businesses` | the two businesses, legal names, HST numbers, identifying details | Businesses (`rpcGetBusinesses`) | admin, manager, payroll admin | refused to anyone else |
| `my_proposals` | this key's own uploads and drafts, and what became of them | Receipts (own uploads); the review (drafts) | uploads: every role; drafts: admin, manager, payroll admin | drafts only to those roles |
| `receipts_to_read` | waiting originals | Receipts (`rpcGetReceiptInbox`, `originals.inbox`) | everyone, by the inbox's rule | the inbox's rule |
| `receipt_original` | one original, its bytes | the file route (`originals.forView`) | everyone, by the same rule | the same rule; `not_yours` recorded |
| `receipt_upload_start` | an upload address | Receipts, "Add a receipt" | every role | already right |
| `receipts_from_email` | emails checked, the originals from them | Receipts, Emails checked (`rpcGetReceiptEmails`) | admin, manager, payroll admin | refused to anyone else |
| `receipts_on_file` (Dec 11) | the readings on the books or waiting, by receipt date | On the books (`rpcGetReceiptBooks`) | admin, manager, payroll admin | refused to anyone else |
| `suppliers` (Dec 11) | the active suppliers, their spellings and HST numbers | Receipts, the supplier list (`rpcGetReceiptSuppliers`) | admin, manager, payroll admin | refused to anyone else |
| `search_products`, `get_benchmark`, `get_price_history`, `unlinked_items` (Dec 11) | products, what was paid per unit, lines not linked | Check a price (`rpcSearchBuyProducts`, `rpcGetBuyProduct`, `rpcGetBuyProductItems`) | admin, manager | refused to anyone else |
| `check_price` (Dec 11) | a verdict, kept as a check | Check a price (`rpcCheckPrice`) | admin, manager | refused to anyone else |
| `product_link_propose` (Dec 11) | a proposed link | Check a price, Link items (`rpcLinkItem`) | admin, manager | refused to anyone else |
| `receipt_email_done` | records an email, shown on that list | the same | the same | refused to anyone else |
| `receipt_propose` | a draft, its checks (naming other receipts on file), the business decision | the by-hand sheet (`rpcEnterReceiptDraft`) | admin, manager | refused to anyone else |

## Consequences

- ✅ A key handed to an employee's phone or assistant cannot read a colleague's
  invoice, the businesses' card numbers or the drafts, and cannot tell a
  colleague's original from a made-up id.
- ✅ There is one rule to change: the inbox's. The tools follow it, and the
  contract's roles, by reading them.
- ⚠️ An employee's key is now a narrow thing: it can hand over receipts and see
  its own. Reading for the business needs a key made for an admin or a manager.
- ⚠️ The door's record of a refused `receipt_original` differs from that of an
  unknown id (refused vs allowed, and `last_used_at` is not moved). The
  assistant cannot see either; the admin can.

## Alternatives considered

- **Keys of their own rights** (a "reads all receipts" switch on the key).
  Rejected: a second place deciding who sees what, which an admin must keep in
  step with the roles by hand; the review found the first one already out of
  step.
- **Refusing a colleague's original with its own words** ("not yours").
  Rejected: it tells the holder of an employee's key that the id exists, which
  is what the page itself never tells an employee.
- **The role written on the key when it is made.** Rejected: a person demoted
  or switched off keeps a key that sees what they no longer may.
