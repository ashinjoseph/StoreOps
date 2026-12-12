# Components

One page per feature. Each covers what it does for the person using it (with
screenshots of the real app), how it works, the data it owns, the rules it must
never break, and the tests that hold those rules down.

```mermaid
flowchart LR
    subgraph daily["Every shift"]
        shift["<b>Shifts and the close</b><br/>open · count · close · lotto pot"]
        recon["<b>Reconcile</b><br/>cash and cards vs measurement"]
        notify["<b>Notifications</b><br/>WhatsApp templates"]
        cash["<b>Cash handling</b><br/>takings → cash manager"]
    end
    subgraph weekly["Every week"]
        sched["<b>Schedule and attendance</b><br/>hours worked"]
        comm["<b>Commissions</b><br/>rules → proposals"]
        pay["<b>Payroll</b><br/>pay oldest first"]
    end
    subgraph stock["Stock"]
        pm["<b>Product master</b><br/>catalogue · imports"]
        shop["<b>Shopping list</b><br/>picker · order"]
    end
    subgraph insight["Insight"]
        sales["<b>Sales dashboard</b><br/>trends · tenders"]
        pub["<b>Public reports</b><br/>no-login pages"]
    end
    shell["<b>App shell and auth</b><br/>login · roles · RPC"]

    shell --> daily & weekly & stock & insight
    shift --> recon --> notify
    shift --> cash
    shift --> sched --> pay
    shift --> sales --> comm --> pay
    pm --> shop --> notify
    sales --> pub
    recon --> pub
    cash --> pub
```

| Component | Who uses it | Server modules | Page |
|---|---|---|---|
| App shell and auth | everyone | `WebApp`, `Auth`, `Staff`, `Index.html` | [app-shell-and-auth.md](app-shell-and-auth.md) |
| Shifts and the close | cashiers | `TillSessions`, `Sales`, `Attendance` | [shifts-and-close.md](shifts-and-close.md) |
| Reconcile | managers, owner | `Reconcile`, `Clover` | [reconcile.md](reconcile.md) |
| Notifications | owner, manager (receive) | `Notifier` | [notifications.md](notifications.md) |
| Cash handling | cashiers, cash manager | `CashHandling` | [cash-handling.md](cash-handling.md) |
| Schedule and attendance | managers | `Attendance` | [schedule-and-attendance.md](schedule-and-attendance.md) |
| Payroll | payroll admin, staff (own pay) | `Payments`, `Bonuses` | [payroll.md](payroll.md) |
| Commissions | payroll admin, owner | `Commissions`, `CommissionRules`, `Bonuses` | [commissions.md](commissions.md) |
| Sales dashboard | managers, owner | `Sales` | [sales-dashboard.md](sales-dashboard.md) |
| Public reports | owners, no login | `PublicReport`, `Public.html`, `PublicSales.html` | [public-reports.md](public-reports.md) |
| Product master | everyone; imports by admin | `ProductMaster`, `ProductTypes`, `Setup` (imports) | [product-master.md](product-master.md) |
| Shopping list | everyone; generate by manager | `ShoppingList`, `ProductMaster` | [shopping-list.md](shopping-list.md) |
| Settings (Operations app only) | admin | `modules/settings.ts` (in `ops/`) | [settings.md](settings.md) |
| Staff (Operations app only) | admin; manager adds employees | `modules/staff-admin.ts` (in `ops/`) | [staff-admin.md](staff-admin.md) |
| Audit log (Operations app only) | admin | `modules/audit-view.ts` (in `ops/`) | [audit-log.md](audit-log.md) |
| Till link (Operations app only, switched off) | nobody yet: later cards | `till/client.ts`, `till/fake.ts` (in `ops/`) | [till-link.md](till-link.md) |
| Assistants (Operations app only) | admin (keys); AI assistants (the MCP door) | `mcp/` (in `ops/`) | [assistants.md](assistants.md) |
| Check a price, the Shopping Helper (Operations app only) | admin, manager; AI assistants through their keys | `products/products.ts` (in `ops/`) | [shopping-helper.md](shopping-helper.md) |
| Deliveries and the driver's run (Operations app only) | admin, manager; the run's driver; AI assistants through their keys | `deliveries/deliveries.ts` (in `ops/`) | [deliveries.md](deliveries.md) |
| Access: who may do what (Operations app only) | whoever holds the Access tick (an admin on day one) | `modules/access.ts`, `auth/abilities.ts` (in `ops/`) | [access.md](access.md) |
| Costs and price rises (Operations app only) | admin, manager (see and act); payroll admin (read) | `receipts/costs.ts` (in `ops/`) | [costs.md](costs.md) |
| Receipts and businesses (Operations app only) | everyone (add a receipt); admin, manager, payroll admin (the list, the businesses) | `receipts/` (in `ops/`) | [receipts.md](receipts.md) |
| Read-only mode (the old app, after the move) | owner (freezes it); everyone (sees the line) | `WebApp`, `Util`, `Notifier`, `Commissions`, `Index.html`, the public pages | [read-only-mode.md](read-only-mode.md) |
| Backups (Operations app only) | admin (the line on Settings, "Make a copy now"); the owner (the restore) | `backup/` (in `ops/`) | [backups.md](backups.md) |

Writing a new page? Start from [_template.md](_template.md). When a phase
changes a component, its page changes in the same pull request
([docs process](../guides/docs-process.md)).
