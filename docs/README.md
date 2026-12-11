# StoreOps documentation

StoreOps runs the daily operations of a two-till convenience and vape store:
opening and closing tills, reconciling cash and cards, tracking takings until
they reach the cash manager, scheduling, payroll, commissions, the product
catalogue and the shopping list. It runs on a phone, costs nothing to host, and
keeps its data in a Google Sheet the owner can open.

| | | |
|---|---|---|
| ![My Shift](images/shift.png) | ![Close sheet](images/close-sheet.png) | ![Reconcile](images/recon.png) |
| **Close a till** in one sheet; the app does the arithmetic | **A lotto payout** netted in, balanced to the cent | **Reconcile** cash and cards against what measured them |

## The overall picture

```mermaid
flowchart LR
    subgraph people["People"]
        cashier(["Cashier"])
        mgr(["Manager"])
        owner(["Owner"])
    end

    subgraph app["StoreOps · Apps Script web app"]
        direction TB
        shell["App shell + PIN auth"]
        till["Shifts and the close"]
        rec["Reconcile"]
        cash["Cash handling"]
        sched["Schedule + attendance"]
        pay["Payroll"]
        comm["Commissions"]
        sales["Sales dashboard"]
        pm["Product master"]
        shop["Shopping list"]
        pub["Public reports"]
    end

    sheet[("Google Sheet<br/>27 tabs")]
    clover["Clover API"]
    wa["WhatsApp Cloud API"]

    cashier --> shell
    mgr --> shell
    owner --> shell
    owner -. "no login" .-> pub
    shell --> till & cash & sched & pay & comm & sales & pm & shop & rec
    till --> rec --> wa
    shop --> wa
    rec --> clover
    app --> sheet
```

## Start here

| If you want to… | Read |
|---|---|
| understand the business and the problem | [Context](context.md): the store, goals, constraints, glossary |
| see how it's built | [Architecture overview](architecture/overview.md): system context, layers, module map, the daily flow |
| see a feature, with screenshots | [Components](components/README.md): one page per feature |
| know why something is the way it is | [Decisions (ADRs)](adr/README.md): 46 recorded decisions, plus 3 proposed |
| see where it's going | [Migration plan](plans/2026-11-operations-app-migration.md): off Sheets to its own app, in small task cards (draft) |
| set it up | [Setup guide](guides/setup.md) |
| rehearse the move off Sheets | [Dry run](guides/cutover-dry-run.md): the real Sheet into a local database, with a report of every difference |
| make the move off Sheets | [The switch](guides/cutover.md): the runbook, in three parts (get ready, the rehearsal, the morning), with the way back |
| bring the old purchase list in as history | [Import the old purchase list](guides/import-the-old-purchase-list.md): the owner's tool, a dry run first, what the report means, and what to do with the rows afterwards |
| set it up hosted | [The hosted setup](guides/hosted-setup-checklist.md): one checklist of what the app needs from Cloudflare and the database, the keys and where each goes, and what to try in the rehearsal |
| put the new app on a staging address | [The hosted staging deploy](guides/hosted-deploy.md): what the workflow does on each push, your remaining steps in order, what each failure means, going back, and what it costs |
| try a nightly copy of the app's records | [Restore a nightly copy](guides/restore-a-nightly-copy.md): download one, load it into an empty local database, and see every table match |
| change it safely | [Testing](guides/testing.md) and [keeping the docs current](guides/docs-process.md) |
| let an AI assistant in | [Connect an assistant](guides/connect-an-assistant.md): open the door, make a key, check it, withdraw it |
| have an assistant file the invoices that arrive by email | [Scan the mailbox for invoices](guides/email-invoice-scan.md): what to connect, the instructions to paste, what a run costs, what to check after the first run |
| take the figures out for the bookkeeper | [Downloads](guides/exports.md): the three CSV files (the books, pay, sales by day), who can make each, what is in them column by column, and what is not |
| present it | [Showcase](showcase.md): a ten-minute tour for an interview or a management review |
| find a module, RPC or column fast | [Code map](reference/code-map.md) and [schema](reference/schema.md), both generated from the code |
| work on it as an AI agent | [AGENTS.md](../AGENTS.md), then [llms.txt](../llms.txt) for the full index |

## Map of the docs

```
AGENTS.md                     instructions for AI coding agents (CLAUDE.md imports it)
llms.txt                      index of every doc for language models (generated)
docs/
├── README.md                 ← you are here
├── context.md                the business, goals, non-goals, glossary
├── showcase.md               the ten-minute tour
├── architecture/
│   ├── overview.md           system context · containers · module map · daily flow
│   ├── data-model.md         ER diagram · tables by area · conventions
│   ├── security.md           threat model · sessions · roles · public pages
│   └── deployment.md         environments · CI/CD · migrations · config · limits
├── components/               one page per feature, with screenshots
├── adr/                      architecture decision records + template
├── guides/
│   ├── setup.md              zero to a working deployment
│   ├── testing.md            how the suites run the real code
│   ├── docs-process.md       the docs checklist, enforced by CI
│   ├── whatsapp-templates.md template bodies to submit to Meta
│   ├── connect-an-assistant.md  give an AI assistant a key to the Operations app
│   ├── hosted-deploy.md      the Operations app's staging deploy: the owner's steps, failures, rollback, costs
│   ├── email-invoice-scan.md    the daily mailbox scan: connections, instructions, limits, first-run checks
│   └── exports.md            the three CSV downloads, column by column
├── reference/
│   ├── code-map.md           every module, RPC (with roles) and enum (generated)
│   └── schema.md             every tab, column and config key (generated)
├── plans/                    design plans, kept as written
└── images/                   screenshots (generated, fictional data)
```

## About the screenshots

Every image here is produced by `npm run docs:screenshots`, which runs the
real server code in Node over a **fictional** store (120 days of invented
staff, sales and pay) and renders the real pages in Chromium. Nothing comes
from the live store. See
[ADR-0018](adr/0018-docs-are-generated-from-the-running-code.md).
