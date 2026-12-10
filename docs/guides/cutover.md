# The switch: from the Sheet app to the Operations app

This is the runbook for card P4-05 in the
[task cards](../plans/2026-11-operations-app-tasks.md): the steps of
[the plan, section 6](../plans/2026-11-operations-app-migration.md#6-data-migration-and-the-switch),
with the exact commands, who does each, about how long each takes, and the way
back. It is written for the owner. Nothing in it is done by an agent: the
agent's part is the code, the checks and this page.

It has three parts, on three different days:

| Part | When | Takes | The old app |
|---|---|---|---|
| [1. Get ready](#part-1-get-ready) | a week or more before | about 2 hours, in pieces | works as always |
| [2. The rehearsal](#part-2-the-rehearsal) | 3 to 5 days before | about 1 hour, plus a look the next morning | works as always |
| [3. The switch](#part-3-the-switch) | a quiet morning, before opening | about 90 minutes | frozen from the first step |

Then [the first week](#the-first-week) and [the way back](#the-way-back).

**Three rules for all of it.**

1. A step that does not end the way this page says it ends is a stop, not a
   detour. Before the freeze, stopping costs nothing. After it, see
   [the way back](#the-way-back).
2. Keys and passwords go from your password manager into the box that asks
   for them and nowhere else: not into the Sheet, a chat, a ticket or a file
   in this repository.
3. The downloaded workbook and its export hold everything (pay, takings, the
   codes people sign in with). Keep them outside the repository and outside
   OneDrive or any synced folder, and delete them when the switch has held for
   30 days.

## What is where

| Thing | Before the switch | After |
|---|---|---|
| The records | the Google Sheet | the hosted database (Supabase project `store-operations`), schema `ops`, marked **production** |
| The app staff use | the Apps Script address | `https://storeops-ops.<your subdomain>.workers.dev` |
| The old app | live | still there, **frozen**: read-only, a line at the top pointing at the new address, for 30 days |
| Hosted staging (`storeops-ops-staging`) | the fictional store | **gone**: paused and deleted in part 3 |
| Staging | hosted | **local Docker on your computer** ([the dry-run guide](cutover-dry-run.md), section 7) |
| The backup | Google's version history | the nightly copy in the bucket `storeops-backups`, and a restore you have tried. If the hosted database is ever lost: [a real recovery](restore-a-nightly-copy.md#if-the-hosted-database-is-lost-a-real-recovery) loads the newest copy into a new one; what is lost is what was entered since that copy, at most a day |

## Part 1: get ready

None of this changes anything staff see. Do it in any order except where a
step says "after".

### 1.1 The old app learns to freeze (about 20 minutes, plus a day of watching)

The freeze ([read-only mode](../components/read-only-mode.md)) is in the code
on the working branch, not yet in the live app. Getting it there means merging
the branch to `main`, which also brings the live app every page change made
since the summer. They are all switched off inside Apps Script, and 1,020
old-against-new comparisons and the page suites say the live app behaves as
before; this step is where you see it for yourself.

1. **Try the test copy first.** Every push to the working branch already
   deploys to the test Apps Script project. Open it, sign in, open a till,
   close it, look at Payroll and Sales. It should look and behave like the
   live app.
2. **Hold the Operations app's production deploy** so the merge cannot start
   it: GitHub, the repository's **Settings**, **Secrets and variables**,
   **Actions**, **Variables**, **New repository variable**, name
   `OPS_PROD_DEPLOY`, value `off`.
3. **Ask for the merge to `main`.** (An agent never merges to `main` without
   being asked.) Two runs start on the Actions tab: *Deploy* puts the code in
   the live Apps Script app; *Operations app to production* ends green in a
   few seconds with *Production deploys are paused*.
4. In the Sheet: **🏪 StoreOps → 🔑 Sync config keys**. Two rows appear in the
   `config` tab: `app_read_only` (leave it `FALSE`) and `app_moved_to_url`
   (leave it blank).
5. **Watch the live app for a normal day or more** before going on. If
   anything is off, say so: the fix goes through the same path, and nothing
   else in this runbook has happened yet.

### 1.2 The production app's place in Cloudflare and GitHub (about 45 minutes)

These are the one-time steps of
[the deploy guide, "Production"](hosted-deploy.md#your-one-time-steps-for-production-in-order).
Do its steps 1 to 4 now:

1. **The production Hyperdrive config.** Done on Dec 10: it is
   `operations-production`, and its id is committed. (It points at the same
   database staging uses today. Nothing uses it until part 3.)
2. **The Worker `storeops-ops` and its `PIN_PEPPER`**: a new value of 32
   characters or more, in the password manager as *StoreOps production
   PIN_PEPPER*, kept for ever.
3. **Schedules: look once.** Cloudflare's free plan allows 5 scheduled jobs
   for the whole account. This app uses one per Worker. Open each of the
   account's other Workers (**Settings**, **Trigger events**) and count their
   schedules: production deploys as long as they hold 3 or fewer between them.
4. **The GitHub environment `production`** with its three secrets and one
   variable. Tick **Required reviewers** and add yourself: every production
   deploy then waits for your **Approve and deploy**.

Leave `OPS_PROD_DEPLOY` at `off`.

Then, on the Worker **storeops-ops** (Settings, Variables and Secrets), add
the keys the live app uses, each as a **Secret**, from the password manager
([the checklist](hosted-setup-checklist.md#4-the-keys-and-where-each-goes)):

| Secret | Without it |
|---|---|
| `WHATSAPP_API_TOKEN` | no message is sent; the close says so |
| `CLOVER_VAPE_TOKEN` | the vape till's cards read "not verified" |
| `CLOVER_CSTORE_TOKEN` | **left unset on purpose** (the owner, Dec 10): the cstore till does not use Clover, as in the Sheet today, so its cards read "not verified" and Settings lists the key as *not set*. Three secrets on the Worker is the right count |

Not `TILL_API_KEY`: the till link stays off until it has been tried on
purpose, after the switch has settled.

### 1.3 The two buckets (about 5 minutes)

- `storeops-receipts`: private, with the **seven-year lock** (added Dec 9).
  **No rule that moves files to "infrequent access"**, on this or any bucket
  ([why](hosted-setup-checklist.md#3-cloudflare)).
- `storeops-backups`: private, with the rule **delete after 90 days**, and a
  **bucket lock of 30 days** (Settings, **Bucket lock rules**, **Add rule**:
  all objects, 30 days). The app writes a copy of every table there each
  night at 03:00; for its first 30 days no copy can be deleted or overwritten
  by anyone. This is the backup, it costs nothing at this size, and part 2
  has you restore one.

### 1.4 Your computer (about 20 minutes)

You need Docker, Node 22 and this repository, as for the
[dry run](cutover-dry-run.md). Also:

1. **The database's certificate.** Supabase dashboard, the project
   `store-operations`, **Project Settings**, **Database**, **SSL
   Configuration**, **Download certificate**. Save it in your run folder
   (below). With it the tools encrypt the connection and check that the server
   is your database; without it they refuse and send nothing.
2. **Two addresses from Supabase**, both the **Session pooler** string (port
   5432; **Connect**, *Session pooler*), into the password manager:
   - for the **app** role: user `ops_app.<project ref>`, the app password;
   - for the **read** role: user `ops_read.<project ref>`, the read password.
3. **A run folder** outside the repository and outside OneDrive:
   `%USERPROFILE%\storeops-switch` on Windows. This page calls it `RUN`.

What each refusal of the import and the check means, and the same commands
for a bash terminal:
[the deploy guide](hosted-deploy.md#running-the-import-and-the-check-against-the-hosted-database).

### 1.5 People

- Tell staff the day, and that on that morning the address changes and
  nothing else does: the same names, the same PINs, the same screens.
- Pick the morning: a weekday with a late opening or a slow start, **not a
  Monday** (the weekly commission run is at 09:00 on Mondays) and not the day
  after a day somebody still has to correct.
- Decide who is with you for the first open and the first close.

## Part 2: the rehearsal

The whole of part 3 once, for practice, with the real Sheet, into the hosted
**staging** app. The old app is **not** frozen and nobody changes what they
do. What it proves, that nothing before it has: the import and the check
working from your computer against the hosted database (the encrypted
connection, the real size, the time it takes), a nightly copy of the real
records, and a restore of that copy.

At the end, hosted staging holds a copy of the real records. That is fine: it
is the same database production will be, behind the same sign-in. Part 3
empties it.

### 2.1 Empty hosted staging (about 10 minutes)

[The deploy guide](hosted-deploy.md#try-it-with-the-fictional-store), item 7:
delete the repository variable `OPS_STAGING_SEED` **first**, run the six SQL
lines in the Supabase SQL editor, then re-run *Operations app to staging*.
It ends green; its summary says the database was marked **staging**, and the
seed step says *not asked for*.

### 2.2 Download, export, import, check (about 30 minutes)

Open one Command Prompt window and stay in it: a `set` lasts only for its
window. (In a bash terminal, write `export NAME="value"` and `"$RUN/x"`.)

```bat
set RUN=%USERPROFILE%\storeops-switch
cd <the repository folder>
npm --prefix ops ci
```

1. **Download.** In Google Sheets: **File → Download → Microsoft Excel
   (.xlsx)**. Save it as `%RUN%\storeops.xlsx`.
2. **Export.**

   ```bat
   npm --prefix ops run export:sheet -- "%RUN%\storeops.xlsx" "%RUN%\export"
   ```

   One line per tab. The tab count and each tab's rows should match the
   Sheet, and `errors` should be `0` ([the five checks](cutover-dry-run.md#2-download-the-sheet-and-export-it)).
3. **The connection.** Paste each value from the password manager; no quotes.

   ```bat
   set OPS_DB_CA_CERT_FILE=%RUN%\<the certificate file you downloaded>
   set OPS_DB_APP_URL=<the app role's Session pooler string>
   set PIN_PEPPER=<the STAGING Worker's PIN_PEPPER>
   ```

   The PINs are hashed with `PIN_PEPPER`. It must be the value the Worker you
   are loading for has, or nobody can sign in: staging's today, production's
   in part 3. If a password holds any of `& | < > ^`, write that line as
   `set "OPS_DB_APP_URL=…"`, with the quotes round the whole of `NAME=value`.
4. **Import as a dry run.**

   ```bat
   npm --prefix ops run import:sheet -- "%RUN%\export" --dry-run --environment staging --report "%RUN%\dry"
   ```

   It first prints *this database says it is: staging*. A dry run does
   everything and rolls back. Read the last lines:
   - `rejects:` **11** is what the first real run gave (Nov 27): the test rows
     you ruled out. Open `%RUN%\dry\rejects.csv` and compare **tab and row**
     with [the list](#the-eleven-rows-left-out). The same count with different
     rows is a stop.
   - `config keys left out:` **6** (the three tokens, the shopping-list
     template, the two freeze settings).
   - `PINs: N hashed, M blank`: the blank ones cannot sign in until a PIN is
     set on the Staff screen.
   - `open till sessions:` how many tills were open when you downloaded.
5. **Import for real.**

   ```bat
   npm --prefix ops run import:sheet -- "%RUN%\export" --environment staging --report "%RUN%\import" --accept-rejects 11
   ```

   It must end with `committed.` Anything else means nothing was kept, and it
   can be run again.
6. **Check the Sheet against the database.**

   ```bat
   set OPS_DB_READ_URL=<the read role's Session pooler string>
   npm --prefix ops run reconcile:import -- "%RUN%\export" --import-report "%RUN%\import\import-report.json" --out "%RUN%\reconcile"
   ```

   The last line must be **`RESULT: no unexplained difference.`** Read the
   "not loaded" list in `%RUN%\reconcile\reconcile-report.md`: the 11 rows and
   the 6 settings, and nothing else.

Each of steps 4, 5 and 6 should take a few minutes at most (the database is
about 80 ms away; the import sends about a thousand rows at a time). Write
down how long they took: those are the times for part 3.

### 2.3 Look at it (about 15 minutes)

At the staging address (the run's summary has it), sign in **with your own
name and PIN**. The yellow line at the top says *Staging: nothing here is
kept*.

- As an admin, **Settings**: read the warnings at the top; press **Make a new
  report link** and open both links; set the wrong-PIN lockout to **1440**;
  press **Make a copy now** and see *Last copy* turn green.
- Payroll, Sales, Reconcile, the Audit log: the figures you know.
- Have one other person sign in with their own PIN on their own phone.

No WhatsApp or Clover key is on staging, so a close there says "not sent" and
"not verified". That is right.

### 2.4 The restore (about 15 minutes, the next morning)

The copy made at 03:00 holds the real records. Download it and restore it on
your computer: [the restore guide](restore-a-nightly-copy.md). It must end
with **every table matches**. This is card P4-14: the backup has now been
restored once, with the real data.

### 2.5 The next Monday, if one falls before the switch

At 09:00 the weekly commission run should make a run by itself (Commissions
screen, or the Audit log: `commission.run` by `SYSTEM_TRIGGER`). It did not on
Dec 7; the cause was fixed on Dec 10 and this is the first place to see it
work.

**The rehearsal is done when** 2.2 ended with `committed.` and `no unexplained
difference`, you signed in with your own PIN, and the restore said every table
matches. If any of them did not, the switch waits.

## Part 3: the switch

Before opening, with nobody on a till. Have this page open, the password
manager open, and the Command Prompt window from the rehearsal (or a new one
with the same `set RUN`).

### The night before

- Every till is **closed** and yesterday is reconciled. A till left open is
  imported as open (the import says how many), and its close would then be
  done in the new app without the old app's half.
- Payments you meant to make this week are made, or left for the new app.
  Nothing should be half done.

### 3.1 Freeze the old app (5 minutes). **From here the old app saves nothing.**

In the Sheet's `config` tab:

1. `app_moved_to_url`: `https://storeops-ops.<your subdomain>.workers.dev`
2. `app_read_only`: `TRUE`

Reload the old app on a phone: one line at the top says it is read-only and
links to the new address; **Open** or **Close** answers *StoreOps has moved …
nothing was saved*. It obeys from the very next tap; there is nothing to wait
for.

### 3.2 Download and export (5 minutes)

As in 2.2, steps 1 and 2, into a **new** folder so the rehearsal's files
cannot be picked up by mistake:

```bat
set RUN=%USERPROFILE%\storeops-switch\day
npm --prefix ops run export:sheet -- "%RUN%\storeops.xlsx" "%RUN%\export"
```

### 3.3 Retire hosted staging (10 minutes)

After this nothing of staging can reach the database that is about to become
production.

1. GitHub, repository variables: **`OPS_STAGING_DEPLOY` = `off`**.
2. Cloudflare, **Workers & Pages**, **storeops-ops-staging**, **Settings**,
   **Delete**. (Its address stops answering and its schedules are freed.)
3. Cloudflare, **Storage & databases**, **Hyperdrive**: delete the **staging**
   config (the id that is in `ops/wrangler.toml` under `[env.staging]`), not
   the production one.
4. GitHub, repository **secrets**: delete `OPS_DB_OWNER_URL`,
   `OPS_STAGING_PIN_PEPPER` and `OPS_STAGING_SEED_PIN`. (The staging workflow
   then has no way in, paused or not.)

The two staging buckets can stay; they cost nothing. They hold the
rehearsal's nightly copies of the real records: delete those files when the
switch has held (R2, `storeops-backups-staging`, select all, delete).

### 3.4 Empty the database (5 minutes)

Supabase dashboard, project `store-operations`, **SQL editor**. The same six
lines as in the rehearsal
([the deploy guide](hosted-deploy.md#try-it-with-the-fictional-store), item
7, step 2). **`drop schema ops cascade` destroys every table of the Operations
app.** That is the rehearsal's copy, which is what you want gone. The real
records are in the Sheet and in the workbook you just downloaded.

### 3.5 Deploy production (15 minutes)

1. GitHub, repository variables: **delete `OPS_PROD_DEPLOY`**.
2. Actions, **Operations app to production**, **Run workflow**, branch
   `main`. Approve it when it asks (**Review deployments**).
3. It ends green. Its summary says the database was marked **production** and
   gives the address. `https://…/health` in a browser says
   `"environment":"production"`.

If it stops, the red line says why in words:
[what each production failure says](hosted-deploy.md#what-each-production-failure-says).

### 3.6 Import (about 10 minutes: use your times from the rehearsal)

```bat
set OPS_DB_CA_CERT_FILE=%USERPROFILE%\storeops-switch\<the certificate file>
set OPS_DB_APP_URL=<the app role's Session pooler string>
set PIN_PEPPER=<the PRODUCTION Worker's PIN_PEPPER>
npm --prefix ops run import:sheet -- "%RUN%\export" --dry-run --environment production --report "%RUN%\dry"
```

It prints *this database says it is: production*. Compare
`%RUN%\dry\rejects.csv` with [the eleven rows](#the-eleven-rows-left-out),
tab and row, exactly as in the rehearsal. Then:

```bat
npm --prefix ops run import:sheet -- "%RUN%\export" --environment production --report "%RUN%\import" --accept-rejects 11
```

**`committed.`**

> `PIN_PEPPER` here must be the **production** value. With staging's, the
> import still commits and nobody can sign in. If that happens: empty the
> database again (3.4), run the workflow again (3.5), import again. Nothing is
> lost; it costs 20 minutes.

### 3.7 Check (5 minutes)

```bat
set OPS_DB_READ_URL=<the read role's Session pooler string>
npm --prefix ops run reconcile:import -- "%RUN%\export" --import-report "%RUN%\import\import-report.json" --out "%RUN%\reconcile"
```

**`RESULT: no unexplained difference.`** and the same "not loaded" list as in
the rehearsal. **This is the line the switch stands on.** If it says anything
else, stop and send `reconcile-report.md` (it has totals by month and no
names): the old app is still there, and [the way back](#the-way-back) is one
cell.

### 3.8 First sign-in and settings (10 minutes)

At the new address, sign in as yourself. No line at the top: this is the real
one.

On **Settings**, as an admin, in this order:

1. Read the warnings at the top and clear each.
2. **Make a new report link.** Copy the two links it shows once; open each.
   Until you press it the report pages are closed and the close message
   carries no report link.
3. Wrong-PIN lockout (`login_lockout_mins`): **1440**.
4. `receipt_archive_after_days`: **blank**.
5. The keys read *set*: WhatsApp, the two Clover tokens. The till link and
   the assistants' door stay **off**.
6. **Make a copy now**: *Last copy* turns green.

### 3.9 Hand it over

- Send staff the new address. Each signs in with their usual name and PIN.
  A phone's first sign-in is the only one a wrong PIN can lock for a day;
  **Staff → Let them sign in** clears it.
- Anyone who opens the old address sees the line and the link.
- **The first open** of the day is in the new app. **The first close** sends
  its WhatsApp message and reconciles.

**The switch is done when** staff are on the new address and the first close
has reconciled.

## The first week

| When | Look at | Should be |
|---|---|---|
| The first close | the WhatsApp message; Reconcile | sent, with the new report link; the day reconciles as it would have |
| The next morning | Settings, *Last copy* | last night, green |
| Within 2 days | [the restore](restore-a-nightly-copy.md), from `storeops-backups` | every table matches |
| The first Monday, 09:00 | Commissions | a run for last week, made by itself |
| Cloudflare, Billing, Billable Usage | once, a few days in | US$0.00 on every line |
| Day 30 | the old app | card P4-07: retire the Apps Script deploy; delete the workbook, the export and the rehearsal's copies |

Known and left as it is:

- The approved WhatsApp close templates have a fixed button, **View sales
  dashboard**, that opens the **old** app's sales page. That page now says in
  one line that it stopped on the day of the switch and that the current
  report is the link in the message itself. Changing the button needs the
  template approved again by Meta.
- Changes to the app are tried in local Docker
  ([the dry-run guide](cutover-dry-run.md), section 7) and by the tests on
  every push; there is no hosted staging until it is given a database of its
  own ([the deploy guide](hosted-deploy.md#hosted-staging-again-later)).

## The way back

For 30 days the Sheet app stays, frozen. **Going back means re-entering in the
old app every day worked since the switch**, so the plan's rule is: decide
within the **first two trading days**, or not at all.

| If | Then |
|---|---|
| a step **before 3.1** did not end as written | stop. Nothing has changed for anyone |
| a step from **3.2 to 3.8** did not end as written, and it is not fixed in the time you have | set `app_read_only` to `FALSE`. The old app works again from the next tap, with nothing to repair. Blank `app_moved_to_url`. Try another morning |
| the new app is in use and you decide to go back | 1. `app_read_only` = `FALSE`, `app_moved_to_url` blank. 2. Tell staff: the old address again. 3. `OPS_PROD_DEPLOY` = `off` (a deploy would switch the address back on). 4. Take the new app out of use so nobody carries on in it: Cloudflare, **Workers & Pages**, **storeops-ops**, **Settings**, **Domains & Routes**, on `workers.dev` press **Disable** (the records stay). 5. Re-enter the days since the switch in the old app, from the new app's records (switch the address on again for yourself to read them, or use the nightly copy) |

Going back never needs the database emptied, and never loses what the new app
recorded: it stays where it is until you decide.

## The eleven rows left out

Ruled test data by the owner on Nov 27. The import is given the count, and
you compare the rows, because the count alone would also accept a different
eleven.

| Tab | Row in the Sheet | Why it cannot load |
|---|---|---|
| `till_sessions` | 3, 4 | their attendance row does not exist |
| `sales` | the two rows of those sessions | their session was left out |
| `cash_handover_items` | the two lines of those sessions | their session was left out |
| `till_sessions` | 525, 526 | they repeat the ids of rows 521 and 522 |
| `sales` | 523, 524 | they point at sessions that are not in the tab |
| `bonuses` | 3 | it points at a commission run that is not in the tab |

The exact rows of the four dependent lines are in the `rejects.csv` of your
Nov 27 run and of the rehearsal; the rehearsal's file is the one to compare
with on the day. **Or remove the eleven from the Sheet before the rehearsal**:
then both imports are run without `--accept-rejects` and must say `rejects:
0`, which is the simpler thing to check on the morning.

## Who does what

| Who | What |
|---|---|
| The owner | every step on this page |
| A second person | the first open and the first close with you; a second sign-in in the rehearsal |
| An agent, when asked | the merge to `main` (1.1); committing the production Hyperdrive id (1.2); reading a report you send; a fix |
| Nobody | a deploy from a laptop; a table edited by hand in Supabase; a key pasted anywhere but its box |
