# Public reports

> Two read-only pages for owners and partners who need the numbers but
> shouldn't need a PIN: how trade is going, and whether this week's cash and
> tills reconciled.

| `?v=sales`: last 60 days | `?v=recon`: last 7 days |
|---|---|
| ![Public sales page: total, tenders, day-by-day stacked bars by till](../images/public-sales.png) | ![Public 7-day report: cash out with staff, handovers this week, lotto reserve](../images/public-recon.png) |

The full sales page, top to bottom: [public-sales-full.png](../images/public-sales-full.png).

## What it does

| Page | URL | Shows | Default window |
|---|---|---|---|
| **Sales** | `<deployment>/exec?v=sales` | Total, per till, cash vs card, the day-by-day chart, and the same four insights as the [dashboard](sales-dashboard.md) | 60 days, `?days=` 1–365 |
| **7-day report** | `<deployment>/exec?v=recon` | Who holds how much cash, this week's handovers, the lotto pot day by day with the cashiers' notes, and each shift's reconcile result | 7 days, `?days=` 1–31 |

**Reconcile on the 7-day report (Operations app, card S1).** A day shows each
till's **latest** result only: a result a later run covered (the manual
*Reconcile today* after each close's automatic run, or a past day run again)
is left off the page, which says *run again at 20:10* (or *at 2026-09-13
09:30* when it was run on a later day). The earlier results stay in the
database and on the Reconcile screen. With two or more cashiers on a till the
row says *cash is the net of 2 cashiers: -$12.40, +$15.00* (figures only, no
names), and a minor variance reads **minor**. Apps Script's page is unchanged.

The close message links to the **sales** page (`?v=sales`), not to the 7-day
report, which has its own link ([notifications](notifications.md),
[whatsapp-templates](../guides/whatsapp-templates.md)). Both pages are plain,
fast, and built for a phone.

## How it works

```mermaid
sequenceDiagram
    actor O as Owner (no login)
    participant G as doGet(e)
    participant P as PublicReport
    participant S as Sales · Reconcile · CashHandling · TillSessions
    participant H as HtmlService

    O->>G: GET /exec?v=recon&days=7
    G->>G: coerce, then clamp days
    G->>P: build(days)
    P->>S: each section in its own try/catch
    S-->>P: rows → aggregates
    P-->>G: payload (a failed section says "unavailable")
    G->>H: template with inlineJson_(payload)
    H-->>O: one HTML document, data inside it
    Note over O: no RPC was exposed, so there<br/>is nothing else to call
```

## Data

Reads `sales`, `validation_results`, `till_sessions`, `cash_handovers`,
`cash_handover_items`, `staff`. Writes nothing.

## Rules it must not break

- **Data is inlined, never fetched**
  ([ADR-0003](../adr/0003-public-pages-inline-their-data.md)). The pages
  expose no RPC, so a session-less caller can't reach anything except these
  two documents.
- **The sales page publishes aggregates only:** no staff names or IDs, no
  session or sales IDs. The rows are never fetched.
- **Inlined text can't end the script.** `<` is written as `<`, so a note
  containing `</script>` stays text ([security](../architecture/security.md#the-public-pages)).
- **A card figure nothing measured is omitted, not zeroed.** A till with no
  Clover shows *not verified* instead of a fictional loss.
- **One failing section never takes the page down,** and an anonymous reader
  never sees a stack trace.
- **The app and the page agree** on every figure and sign (`parity`).
- **In the Operations app the link carries a secret** (card R2, review A4 with
  A12; [ADR-0035](../adr/0035-the-report-pages-need-a-secret-in-the-link.md)).
  The old app's address is long and unguessable; the new one is not, so
  `/?v=recon` and `/?v=sales` answer only a request whose `k` is the app's
  report secret (`public_report_secret`: 32 random bytes, base64url, kept in
  the config table and never listed, typed or returned by a settings call),
  compared in constant time (`sameSecret`). No `k`, a wrong one, an old one,
  or no secret set: the same closed page, status 404, the same headers, no
  script, no data, no business name: *This report link is not valid any more.
  Ask the owner for the new one.* With no secret set the pages are closed.
- **One button makes the link:** an admin's **Make a new report link** on
  Settings (a confirm step: the old link stops working at once) makes a new
  secret and sets `public_report_url` to this app's own address
  (`<origin>/?v=sales&k=<secret>`). The two full links are shown to the admin
  once, with a Copy button each. Audited (`config.report_link`: who, when,
  the link with its key hidden; never the secret).
- **A message carries the link only while it is this app's** (review A12):
  while `public_report_url` does not carry the current secret (an imported
  old address, a typed address, a link made before the last press), the close
  and reconcile messages leave the line out rather than send a dead or
  foreign link, and Settings says *The report link in messages is not set for
  this app: press Make a new report link.* The link is only ever a line of the
  plain text (and of the generic template's one parameter), never a template
  parameter of its own, so no template's parameter count changes
  ([ADR-0007](../adr/0007-message-shape-follows-the-template.md)). The approved
  close templates' static **View sales dashboard** button is part of the
  template, not the send: it points wherever it was approved to point (the old
  app) until the template is approved again.
- **The window** is clamped as before: recon 1 to 31 days (default 7), sales 1
  to 365 (default 60). A year of takings on a link that travels in a chat is a
  question for the owner (see ADR-0035); the secret is what protects it now.
- **The lotto section files each count under its own Toronto day and shows the
  day's latest count** (Operations app). The port had copied a quirk of the
  comparison fixtures (a day read through `new Date("2026-11-19")`, which is
  the day before in Toronto) and showed the earliest close of a day. This is
  the one deliberate difference from the old app's page: the comparison harness
  declares it once (`ops/parity/lotto-day.ts`) and prints it with every run. The
  new side's behaviour is pinned by `ops/test/public-report.test.ts` and, through
  the Worker, `ops/test/public-pages.test.ts`.

## Code map

| What | Where |
|---|---|
| Server | `src/PublicReport.gs`: `build_`, `buildSales_`, `reconcileSection_`, `cashSection_`, `reserveSection_` |
| Routing | `src/WebApp.gs`: `doGet`, `publicReconPage_`, `publicSalesPage_`, `inlineJson_` |
| Pages | `src/Public.html`, `src/PublicSales.html` |

## Tests

| Suite | Holds down |
|---|---|
| `public-report` | aggregates only; the window; sections fail politely; unmeasured cards omitted |
| `public-inline` | a hostile note can't close the script, and arrives intact |
| `public-render` | the whole sales page renders, rather than going blank |
| `public-chart` | bar labels, proportional heights, opening on the newest day |
| `routing` | what each `?v=` serves; the window is clamped; failures degrade to a message |
| `parity` | the app and the page render one payload the same way |
| `template-guard` | the unescaping scriptlet, and no scriptlet syntax inside comments |
| `reconcile` | the real reconcile rows through the real report: blank stays blank |
| `ops/test/public-pages.test.ts` | the Operations app's route, headers, read-only build and fallback, with the report secret in the link |
| `ops/test/review-r2.test.ts` | card R2 through the Worker's own fetch: closed by default; no `k`, a wrong `k`, a `k` one character short or long, and the old `k` after a new link are the closed page (404, the same headers, no data); both new links open; only an admin makes a link, for the request's own address; 32 random bytes; the settings list, a settings change, the audit log view and the audit rows never hold the secret; `k` compared only by `sameSecret` |
| `ops/test/reconcile.test.ts` | the message's link: the old address as imported, a wrong key, an old key or no secret send no link and nothing false; the button's link is carried as made |
| `ui-review-r2` | Settings: the warning, the key set / not set, the button for an admin only, the confirm step, the two links shown once with Copy, escaped |
| `ops/test/reconcile-cashiers.test.ts` | card S1: the two-cashier day once, minor, the net of 2 with each figure and no names, *run again at 20:10*; a day re-run twice shows once with its day and time; two tills on one day are two rows |
| `ui-reconcile-cashiers` | the page's note in the Operations app; Apps Script's payload renders byte-identically to a frozen copy |
| `ops/test/public-report.test.ts`, `ops/test/public-pages.test.ts` | the lotto section's days in the Operations app: a count on its own day, the latest of several on a day, today's count, the page's current-count date; `ops/parity/lotto-day.test.ts` the declared rule |

## History

- **Dec 2026 (card K1):** while the old app is frozen (`app_read_only`) both of its public pages say near the top that the figures stopped on the day of the last shift, and that the current report is linked in the newest message; no address of the new app is put on them ([read-only mode](read-only-mode.md), [ADR-0044](../adr/0044-the-old-app-is-frozen-by-one-setting.md)).

- **Dec 2026 (card S1, review B1):** in the Operations app the 7-day report shows
  a day's latest reconcile result for each till once, says when it was run
  again, gives each cashier's figure under a till's net, and shows *minor*
  ([ADR-0041](../adr/0041-reconcile-reports-each-cashier-and-uses-the-closes-thresholds.md)).
- **Dec 2026 (card R3, review item A5):** in the Operations app a lotto count is
  filed under its own day, not the day before, and a day with several counts
  shows the latest.
- **Dec 2026 (card R2, review A4 with A12):** in the Operations app the two
  pages answer only a link with the report secret; an admin makes it with
  **Make a new report link**, and a message carries a report link only while it
  is this app's ([ADR-0035](../adr/0035-the-report-pages-need-a-secret-in-the-link.md)).
- **Oct 2026:** inlined data escapes `<`; unmeasured card figures are no
  longer published as a $0 measurement.
- **#17 (Sep 2026):** the sales page rendered blank; the whole render is now
  tested (`public-render`).
- **#7–#9 (Aug 2026):** `?v=sales` becomes the public sales dashboard, with
  labelled bars. A comment containing scriptlet syntax had broken both
  templates; `template-guard` now pins the contract.
- **Batch 9:** the 7-day report, linked from the close message.
