# Sales dashboard

> How trade is going, in the four questions a corner store acts on: is it
> up or down, which days are busy, which part of the month, and how much
> comes in as cash.

| Phone | Desktop |
|---|---|
| ![Sales on a phone: trend with a 7-day rolling average and the day-of-week bars](../images/sales.png) | ![Sales on a desktop: all four insight cards side by side, filters, and tender tiles](../images/desktop-sales.png) |

## What it does

**Sales** (managers and above) opens on the last 60 days for both tills. The
**All / Cstore / Vape** toggle switches company; dates and staff are filters.

| Insight | Answers | Guard against a misleading number |
|---|---|---|
| **Trend** | Up or down against the previous window of the same length, with a 7-day rolling average | Averages divide by **days that traded**, so a closed week isn't read as a collapse |
| **By day of week** | Busiest and quietest weekday, per till | Per trading day, not per calendar day |
| **By part of month** | Days 1–10, 11–20, 21–end, which is where paydays show | Hidden below 28 trading days, with the reason given |
| **Paid in cash** | Cash share of takings and its drift | Changes are in **percentage points** (`-0.1 pts`), not percent |

The whole phone view, top to bottom:
[sales-insights.png](../images/sales-insights.png).

Below the insights are the **tender tiles** (total, cash, card, misc) and a
**day chart** that opens on the newest day and labels every bar with its
amount. Tapping a day lists its shifts.

The tiles stay continuous across the cstore ePOS change: a range that mixes
split days and single-total days shows one **Card** tile, and a Credit/Debit
breakdown only for the days that had one.

**From the till (Operations app only, card P5-03b).** With the **All** or
**Vape** view selected, a section under the tiles shows the vape till's own
sales by channel (in store, online, delivery, and all together) for the same
range and the selected day, read live from the till after the screen has drawn.
It sits beside what cashiers entered and is never added into the tiles, the
trend or the bars; the cstore view and Apps Script have no section. When the till
cannot be read it says why in one line and the rest of the screen is unchanged.
See [till-link.md](till-link.md#sales-by-channel-card-p5-03b).

## How it works

```mermaid
flowchart LR
    rpc["rpcGetSalesDashboard<br/>(range, company, staff)"] --> read["Sales.getAll_<br/>one sheet read per execution"]
    read --> filter["filter to the range"]
    filter --> totals["tender totals<br/>cash + all three card columns + misc"]
    filter --> daily["per-day sums<br/>by company"]
    read --> base["previous window<br/>same length, whole days"]
    filter --> ins["buildInsights_<br/>trend · weekday · month part · cash share"]
    base --> ins
    totals & daily & ins --> out["one payload<br/>every field the UI reads"]
```

## Data

| Tab | Reads | Writes |
|---|:-:|:-:|
| `sales` | ✓ | |
| `staff` (names for the filter) | ✓ | |

## Rules it must not break

- **Sum all three card columns** (credit, debit, card total) and their misc
  counterparts. Reading only credit and debit undercounts every ePOS day and
  looks like a decline rather than a bug
  ([ADR-0005](../adr/0005-card-shapes-are-mutually-exclusive-columns.md)).
- **Short ranges say so** instead of drawing a confident line through three
  points.
- **The RPC forwards every field the UI reads.** A hand-written projection
  once dropped `insights`, which were computed on every request and then
  thrown away.
- **One sheet read per load**, however long the range
  ([ADR-0016](../adr/0016-per-execution-caches-for-read-paths.md)).
- **A blank is not "$0.00"** (Operations app): a day row whose cash sales were
  left blank (a till corrected that way) says `cash not entered`. The answer
  carries `cashEntered: false` on that row only, so every other row is exactly
  the old app's; the totals still count the blank as 0.
- **Money is readable and fits a phone** (Operations app): `$238,076.51`, and
  the total cards stack two to a row and never cut a figure at 320 wide. Apps
  Script prints as it always did.
- **The sales file is the screen's rows** (card S2, [ADR-0043](../adr/0043-exports-are-plain-csv-through-single-use-tickets.md)): one row per close, each figure in the close's own card shape (the other shape blank, never 0), its total `totalForRow`, so the file's sums are the screen's totals to the cent; a cash figure nobody entered is blank.

## Code map

| What | Where |
|---|---|
| Server | `src/Sales.gs`: `getDashboard`, `buildInsights_`, `aggregateByStaffCompany` |
| RPC | `src/WebApp.gs`: `rpcGetSalesDashboard` |
| UI | `src/Index.html`: `renderSalesScaffold`, `renderSalesInsights`, `renderSalesBody`, `barChart_`, `sparkline_`, `seedSalesFilters_` |

## Tests

| Suite | Holds down |
|---|---|
| `sales-insights` | weekday averages per trading day; the day-10 boundary; short ranges suppressed; trend window; per-company split |
| `sales-cards` | two card shapes, one continuous total |
| `ui-dashboard` | tiles never drop a tender mid-range; the chart opens on the newest day |
| `perf` | one read per load; a write invalidates the cache; cost doesn't grow with the range |
| `wiring` | the RPC forwards every `data.*` field `Index.html` reads |
| `ui-sales-channels` | the *From the till* section only in the Operations app and only for All and Vape; the screen in Apps Script byte-identical to before |
| `ui-money-format` | thousands separators in the Operations app (`money`, `compactMoney`, `signedMoney_`), Apps Script printing exactly the frozen text; "cash not entered" on a blank day row |
| `ops/test/sales-blank-cash.test.ts` | a blank cash figure is flagged `cashEntered: false` (a real 0 is not), stays 0 in `cash` and in the totals, and an ordinary row has no extra key |
| `ops/test/exports.test.ts` | card S2, through the Worker's own fetch and the real router against a real database: who may make each file by the call and by the route (the pay file refused to a manager and an employee, also with a ticket made for someone else); a ticket single use (twice, three at once), for its own file only, two minutes, its person's role checked again; POST only, the app's origin only; the range (370 days, real days, one business for the books) and the row limit (20,000, refused with words by the call and the route, never cut; exactly 20,000 made whole); each file's sums equal its screen's for the same range to the cent; voided and replaced receipts out of the books file and in it, with their status, on request; blanks blank, negatives numbers, a formula-looking supplier prefixed; the audit rows (who, file, range, business, rows; never the contents or the ticket); the headers |
| `ops/test/exports-csv.test.ts` | card S2: the one CSV function as a table: each type, blanks, negatives, formula-looking text (`=`, `+`, `-`, `@`, tab, CR), RFC 4180 quoting (commas, quotes, newlines), accents, the BOM and CRLF |
| `tests/suites/ui-exports.js` | card S2: who is offered which download button (pay: admin and payroll admin only; none inside Apps Script, for any role); where each button is; what a sheet pre-fills and sends; the ticket and token posted in a POST body (fetched by the page since Dec 12), never a URL; a refusal shown in the sheet; the touched functions byte for byte as at a84dc85 with the Operations-only lines taken out |

## History

- **Dec 2026 (card S2, review B2):** Sales has a **Download sales by day (CSV)** button at the foot of the filters card (admin, manager, payroll admin), pre-filled with the screen's range and till: one row per close with every figure the close recorded, the cash counted and the variance ([ADR-0043](../adr/0043-exports-are-plain-csv-through-single-use-tickets.md); [the owner's guide](../guides/exports.md)).

- **Dec 2026 (card R3, review item A10):** money prints with thousands
  separators in the Operations app; the Sales total cards no longer cut a
  figure on a phone; a day row with blank cash sales says "not entered".
- **Nov 2026 (card P5-03b):** the Operations app's Sales screen gains *From the
  till*, the vape till's sales by channel beside the entered figures
  ([till-link.md](till-link.md#sales-by-channel-card-p5-03b)). Nothing about how
  the screen's own figures are computed changed.

- **#7, #8 (Aug 2026):** split by company without losing the consolidated
  view; the chart opens on the newest days.
- **Batch 10:** one read per load; the default window is 60 days.
- **Batch 9:** the four insights; Sales and Reconcile become separate tabs.
