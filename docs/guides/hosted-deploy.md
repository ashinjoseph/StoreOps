# The hosted staging deploy

The Operations app (`ops/`) now has a place on the internet for the hosted
rehearsal: a Cloudflare Worker called **`storeops-ops-staging`**, over the
Supabase project you made for Operations. A GitHub workflow puts it there
every time the working branch changes something in `ops/`. This page says what
that workflow does, the steps that are still yours (in order, with where to
click), what each failure means, how to go back, and what it costs.

Nothing here is production. The old app (Apps Script, `main`) is not touched,
and the Operations app's production settings stay switched off on purpose.

**Never put a key or a password in the repository, a chat, a ticket or the
Sheet.** They go in your password manager and in the one place named below.

## What happens on each push

The workflow is `.github/workflows/ops-staging-deploy.yml`, named **Operations
app to staging** on the Actions tab. It runs on a push to the working branch
`claude/branch-divergence-merge-analysis-p4lsfm` that changes a file under
`ops/`, one of the pages under `src/` the app is built from, or the workflow
itself. One run at a time: a push made while one runs
waits for it, and a run is never stopped half way.

**Paused** (card K2): while the repository variable `OPS_STAGING_DEPLOY` is
`off`, every run is green and does one thing: it writes *Staging deploys are
paused: the repository variable OPS_STAGING_DEPLOY is off* in its summary. Since
the owner's decision of Dec 10 this is the normal state after the switch (the
one hosted database becomes production; staging lives on the owner's computer).
To turn hosted staging back on later, see "Production", "Hosted staging again".

| # | Step | What it does | Stops the run when |
|---|---|---|---|
| 1 | Preflight | Checks that the four settings below are there, without showing any of them; checks the migration secret signs in as `ops_owner` through the Session pooler. Reminds you, every run, that the Hyperdrive caching must be off (it cannot see that setting) | one is missing or wrong |
| 2 | Install, Typecheck, Test | The app's own checks, against a throwaway Postgres 17 inside the run. Only code that passes is deployed | a check fails |
| 2b | Environment check (card K2) | Asks the database `OPS_DB_OWNER_URL` points at which environment it is (`ops.environment`) | it says **production** (or **local**): *The database that the GitHub secret OPS_DB_OWNER_URL points at says it is production, not staging: the staging workflow stopped before touching it* |
| 3 | Buckets | Makes the two staging buckets, `storeops-receipts-staging` and `storeops-backups-staging`, if they are not there yet | Cloudflare refuses |
| 4 | Migrate | The environment check again, then brings the staging database's tables up to date, signed in as `ops_owner`, over an encrypted connection whose certificate is checked against Supabase's own certificate; a database not marked yet is then marked **staging**, and the summary says so in one line | a migration fails, or the certificate does not check out |
| 5 | Deploy | `wrangler deploy --env staging`: the Worker `storeops-ops-staging`, its page, its one schedule (card K3: one cron expression; a deploy replaces whatever schedules the Worker had), its database link and its two buckets | Cloudflare refuses |
| 6 | Health gate | Asks the new address's `/health` for up to a minute; it must also say its database is **staging** | it never answers "healthy", or the Worker and its database say different environments |
| 7 | Seed | Only when you set the variable `OPS_STAGING_SEED` to `fictional`: loads the fictional store into the **empty** staging database ("Try it with the fictional store" below). Otherwise says *not asked for* | a setting it needs is missing or too weak, the variable has another value, or the database holds something that is not the fictional store |
| 8 | Sign-in check | When the seed loaded the store (or found it there): signs in once, as the fictional admin, at the new address, and signs out | the PIN is refused (the two `PIN_PEPPER` values differ) |
| 9 | Timings | When the sign-in check ran: signs in once more, makes two reads and signs out, and prints one line of how long each took (the runner's stopwatch and the Worker's own figures). No token, PIN or name | never: a slow call is printed, not failed |

The address is printed in the run's summary (the first page of the run). It is
`https://storeops-ops-staging.<your workers.dev subdomain>.workers.dev`.

The settings the workflow reads (names only; the values are in GitHub):

| Name | Kind | What |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | already set |
| `CLOUDFLARE_ACCOUNT_ID` | secret | already set |
| `OPS_DB_OWNER_URL` | secret | **to add**: Step 2 |
| `OPS_DB_CA_CERT` | variable (a secret also works) | **to add**: Step 2. Public, not a secret |
| `OPS_STAGING_PIN_PEPPER` | secret | only for the fictional store: the Worker's `PIN_PEPPER` again ("Try it with the fictional store", item 1) |
| `OPS_STAGING_SEED_PIN` | secret | only for the fictional store: the PIN you choose (item 2) |
| `OPS_STAGING_SEED` | variable | only for the fictional store: `fictional` switches the load on (item 3) |

## Where the Worker runs

There is **no placement** (Dec 11): `ops/wrangler.toml` says `[placement]
mode = "off"` and `[env.staging.placement] mode = "off"`, so the Worker runs in
the Cloudflare location the call arrives at, the one nearest the person (Toronto). The database is in
Oregon, so each database query of a call crosses the continent and back (about
60 to 70 ms); a call makes several, one after another.

From Dec 6 to Dec 11 (card R8) the Worker was placed next to the database
(the `aws:us-west-2` region), which made each query a few milliseconds. On
Dec 11 the owner's browser recorded calls held 12 to 81 seconds before the
placed Worker (in Seattle, `cf-placement: remote-SEA`) ran them: the Worker's
own `Server-Timing` was about 100 ms and its `Date` header was 12 to 81 s late,
and calls sent while one was held were released together. Handing a call from
the location it arrives at to the placed Worker is the one step between
Cloudflare receiving a call and the Worker running it, so the hint was removed:
a known, steady cost per query in place of stalls of minutes.

- What to look for afterwards: a call's `cf-placement` header is `local-…` or
  absent (it is added when placement is on), the browser's wait is close to
  the `Server-Timing` total, and the Worker's *Request duration* chart has no
  spikes of seconds. If the holds come back without placement, the hand-off
  was not the cause: take the request IDs (`cf-ray`) to Cloudflare support.
- **Off by name, not by leaving it out.** The first deploy with the lines
  simply removed still answered `remote-SEA`: a setting left out keeps what the
  Worker already had. `mode = "off"` turns it off.
- **Putting placement back** is the same two blocks in `ops/wrangler.toml` and
  the test that pins them (`test/staging-config.test.ts`).
- Every `/rpc` answer carries a `Server-Timing` header (`total`, `conn`, `db`
  and `q`: milliseconds in all, to open the connection and waiting on
  statements, and the number of statements; numbers only). A **timings** step,
  `node --experimental-strip-types ops/tools/staging.ts timings`, runs after the
  sign-in check and prints one line from the runner: the sign-in and two reads
  (My Shift, the staff list), each with the runner's stopwatch and the Worker's
  figures. It never prints a token, a PIN or a name, and a slow call is printed,
  never a failure (the step always passes). The line ends with where Cloudflare
  ran the Worker (`local-…` or no header: where the call arrived, as now;
  `remote-…`: moved by a placement hint, as from Dec 6 to Dec 11). It is the workflow's last step,
  "Timings", after "Sign-in check": read its one line in the run's log to see
  what a call costs after each deploy.
- The app page is sent with `Cache-Control: no-cache` and its ETag, so a repeat
  open is answered 304 and a new deploy is fetched whole; a response with no ETag
  and the no-login pages stay `no-store`. The page is about 600 KB, 140 KB sent
  compressed (brotli, by Cloudflare).
- Checked offline: `npx wrangler deploy --dry-run --env staging` and without
  `--env` both pass with wrangler 4.168, and a wrong type for the region is
  refused by wrangler's own check.

## What it never does

- Never runs for a pull request. A fork's code would otherwise run with these
  secrets.
- Never deploys production. Every deploy in the workflow says `--env staging`;
  production has its own workflow (below, "Production"). Tests fail if either
  changes.
- Never touches a database that says it is production (card K2): the
  environment check, the migrate step and the seed each stop first, and the
  staging Worker's schedules do nothing over it.
- Never prints a secret, never puts one in a command, never turns on the
  command tracing that would show one, and uploads nothing.
- Never touches `main`, the old app or its Sheet.
- Never sets the Worker's own secrets (`PIN_PEPPER` and the others). You set
  those, in Cloudflare (Step 4).
- Never changes the Hyperdrive config. You do (Step 1).
- Never loads anything unless you set `OPS_STAGING_SEED` to `fictional`;
  never loads real data; never adds to, changes or deletes rows that are
  already in the database.

## Your remaining steps, in order

### Step 1. The Hyperdrive config: sign in as `ops_app`, and turn caching off

The database link (Hyperdrive) was first made with the project's own
administrator, `postgres`, and with query caching on. **Both were changed on
Dec 5** (checked: it signs in as `ops_app`, caching is off). The steps stay
here for the day a second link is made, for production.

1. In the Cloudflare dashboard, open **Hyperdrive** (under *Storage &
   databases*) and select the configuration whose ID starts `9060c89d`.
2. Open its **Settings** and edit the connection:
   - **User:** `ops_app`, when the link uses the project's direct host
     (`db.<project ref>.supabase.co`), as this one does. Only if a link is
     made through the Session pooler is the user written with the project
     reference after a dot: `ops_app.<project ref>`.
   - **Password:** the **app** password from your password manager (the one
     you gave `ops_app` when you ran the roles script).
   - Leave the host, port and database as they are.
3. In the same settings, turn **caching off** (*Disable caching*). With it on,
   Hyperdrive answers a repeated read from a copy up to a minute old and does
   not refresh it when the app writes: a till just closed could still read as
   open, a person just switched off could still sign in. The app cannot switch
   it off for itself (see "Why caching is a manual setting" below).
4. Save.

If it is left signed in as `postgres`, the last step of every run fails with:
*the database link signs in as a superuser: it must be ops_app*.

### Step 2. The migration secret and the certificate, in GitHub

**`OPS_DB_OWNER_URL`**, the connection the migrations use:

1. In the Supabase dashboard, open the Operations project and press
   **Connect** (top of the page). Choose **Session pooler**. Copy the URI. It
   looks like
   `postgresql://postgres.<project ref>:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:5432/postgres`.
   Use the **Session pooler** one, not *Direct connection*: the direct address
   has no IPv4 on the free plan, and GitHub's machines have IPv4 only.
2. In a text editor (not a chat), change two things:
   - `postgres.` at the start of the user becomes `ops_owner.`, so the user
     reads `ops_owner.<project ref>`;
   - `[YOUR-PASSWORD]` (brackets included) becomes the **owner** password from
     your password manager. If that password has any of `@ : / ? # %` in it,
     write each as its code (`@` is `%40`, `:` is `%3A`, `/` is `%2F`, `?` is
     `%3F`, `#` is `%23`, `%` is `%25`).
3. In GitHub: the repository's **Settings**, **Secrets and variables**,
   **Actions**, **Secrets** tab, **New repository secret**. Name
   `OPS_DB_OWNER_URL`, paste the string, save. Then clear the text editor.

**`OPS_DB_CA_CERT`**, Supabase's certificate, so the connection can check it is
really talking to your database:

1. In the Supabase dashboard: **Project Settings**, **Database**, **SSL
   Configuration**, **Download certificate**.
2. Open the downloaded file in a text editor. It starts
   `-----BEGIN CERTIFICATE-----` and ends `-----END CERTIFICATE-----`. Copy
   all of it.
3. In GitHub: **Settings**, **Secrets and variables**, **Actions**,
   **Variables** tab, **New repository variable**. Name `OPS_DB_CA_CERT`,
   paste, save. (It is public, so a variable is fine; a secret of the same
   name works too.)

### Step 3. The first run

Once Steps 1 and 2 are done, the next push that changes `ops/` or a page under `src/` runs the
workflow. (If you would rather not wait, ask for a push.) Open the repository's
**Actions** tab and the run named **Operations app to staging**.

- A green run ends with the address in its summary, and `/health` at that
  address answers `{"ok":true,"service":"storeops-ops","db":"ok"}`.
- A red step: open it. The red line says what is wrong and which step of this
  page fixes it (the table below has each message). Fix it, then press
  **Re-run all jobs** on the run, or push again.
- If the account has never had a Worker, Cloudflare may first ask you to pick
  a **workers.dev subdomain**: open **Workers & Pages** in the Cloudflare
  dashboard once and accept or choose one, then re-run.

The database is empty after the first run (tables, no people). To try the
app with invented data first, see "Try it with the fictional store" below.
Bringing the real data in is the rehearsal itself ([the checklist](hosted-setup-checklist.md),
section 6), not this workflow.

### Step 4. After the first green run: `PIN_PEPPER`

The Worker exists only after the first deploy, so its sign-in secret is set
after it:

1. Make a new long random value in your password manager (32 characters or
   more), saved as *StoreOps staging PIN_PEPPER*. Staging gets its own; it is
   not the production one.
2. In the Cloudflare dashboard: **Workers & Pages**, **storeops-ops-staging**,
   **Settings**, **Variables and Secrets**, **Add**. Type **Secret**, name
   `PIN_PEPPER`, paste the value, **Deploy**.

Without it the app still runs: `/health` answers, the sign-in page loads, and
every sign-in is refused: the page shows **SERVER_ERROR** under the PIN, and the
Worker's log (**Workers & Pages**, **storeops-ops-staging**, **Logs**) says
*Secret binding PIN_PEPPER is missing or empty*, never a value. So
SERVER_ERROR at sign-in on a new staging Worker means this step is not done.
Keep the value for as long as the staging data is kept: every PIN set under one
value is useless under another.

`TILL_API_KEY`, `WHATSAPP_API_TOKEN`, `CLOVER_CSTORE_TOKEN` and
`CLOVER_VAPE_TOKEN` are left out for the rehearsal: it sends nothing and reads
"not verified".

### Step 5. If Cloudflare refuses a step: the token's permissions

The token `CLOUDFLARE_API_TOKEN` was made from the **Edit Cloudflare Workers**
template. That template gives: *Workers Scripts: Edit*, *Workers KV Storage:
Edit*, *Workers R2 Storage: Edit*, *Workers Tail: Read*, *Account Settings:
Read* (account), *Workers Routes: Edit* (zone), *User Details: Read* and
*Memberships: Read* (user). The workflow needs:

| Step | Needs |
|---|---|
| Buckets | *Workers R2 Storage: Edit* (in the template) |
| Deploy | *Workers Scripts: Edit* (in the template) |
| Deploy, with the Hyperdrive link | possibly *Hyperdrive: Edit*: the template has no Hyperdrive permission, and Cloudflare's pages do not say whether deploying a Worker **bound** to a Hyperdrive config needs one. If the deploy is refused with words about Hyperdrive or the binding, add it |

To add a permission: the Cloudflare dashboard, your profile (top right), **API
Tokens**, the token, **Edit**, **Add more**, choose it, **Continue to
summary**, **Update token**. The token's value does not change, so the GitHub
secret stays as it is.

## Try it with the fictional store

After the first green run the staging database has its tables and no rows:
nobody can sign in. This section loads the repo's **fictional store** into it
(the same invented people, tills and sales the tests and the screenshots use),
so you can try the hosted app on your phone before anything real goes near
it. Do it once `PIN_PEPPER` is set on the Worker (Step 4).

It is switched on by you, with a repository variable, and happens on the
next run. It loads only into an **empty** staging database: if anything is
there, it says *the staging database already holds data: nothing was loaded*
and touches nothing. There is no setting that loads real data.

1. **The GitHub secret `OPS_STAGING_PIN_PEPPER`.** The same value you gave the
   Worker as `PIN_PEPPER` in Step 4 (from your password manager, *StoreOps
   staging PIN_PEPPER*). The PINs are hashed with it, and a PIN hashed with a
   different value never signs in. Cloudflare cannot show the Worker's value
   again, so copy it from the password manager. In GitHub: the repository's
   **Settings**, **Secrets and variables**, **Actions**, **Secrets** tab,
   **New repository secret**. Name `OPS_STAGING_PIN_PEPPER`, paste, save. It
   must be 16 characters or more.
2. **The GitHub secret `OPS_STAGING_SEED_PIN`.** A PIN of **6 to 8 digits**
   that you choose, for signing in as any of the fictional people. Same
   place, **New repository secret**, name `OPS_STAGING_SEED_PIN`. The staging
   address is on the public internet, so easy PINs are refused: `000000`,
   `111111`, `123456`, `654321`, one digit repeated (`777777`), and a straight
   run up or down (`234567`, `87654321`). Keep it in your password manager.

   The sign-in page takes a PIN of 4 to 8 digits (it took exactly 4 until
   Dec 5; the server and the Staff screen always took 4 to 8).
3. **The repository variable `OPS_STAGING_SEED` = `fictional`.** Same page,
   **Variables** tab, **New repository variable**: name `OPS_STAGING_SEED`,
   value `fictional` (lower case, nothing else). Left empty or not there, the
   load does nothing. Any other value fails the run.
4. **Re-run the workflow.** On the Actions tab, open the last run of
   **Operations app to staging** and press **Re-run all jobs** (or push a
   change to `ops/`). Two steps at the end are new:
   - **Seed (the fictional store, when asked for)** says
     *seed: loaded the fictional store … tables, … rows*, then *5 people,
     every one with the PIN in OPS_STAGING_SEED_PIN*. On later runs it says
     *the staging database already holds data: nothing was loaded (it is the
     fictional store …)*: that is right, nothing is loaded twice.
   - **Sign-in check (the fictional admin, once)** signs in to the staging
     address as the fictional admin with your PIN, then signs out. *the two
     peppers are the same* means sign-in works. If it says *the PIN was
     refused: OPS_STAGING_PIN_PEPPER in GitHub is not the same value as
     PIN_PEPPER on the Worker (or the Worker has none)*, the two values differ:
     see the table below.

   The run's summary page says which happened, in one line each.
5. **Who is in the fictional store.** Five invented people, all with the PIN
   you chose in item 2 (the fixture's own four-digit PINs are never used):

   | Name | Role | |
   |---|---|---|
   | Priya Nair | admin | the owner; the sign-in check signs in as her |
   | Daniel Okafor | manager | the store manager; holds the business cash |
   | Maya Chen | employee | her cstore till is open today |
   | Jordan Reyes | employee | |
   | Sam Patel | employee | |

   The store: both tills, **cstore** and **vape**, with **120 days** of shifts,
   sales and daily reconciliations up to the day before the load (the dates
   move with the day it is loaded). The cstore moved to ePOS 21 days before
   (one card figure since then); the vape till splits credit and debit. Also:
   pay and payments, three commission rules and the bonuses they gave, and
   weekly cash handovers to the manager, with the last few shifts' cash still
   out. Products, suppliers and the shopping list are not in the Operations
   app, so they are not loaded.

   The load switches off what would call anyone: `notifier_enabled` is
   written `false` (the fixture has it on), and the fixture's two WhatsApp
   phone numbers and its WhatsApp address are left blank. Clover, the till
   link and the assistants' door stay off as they are by default. The
   database is marked as the fictional load by one row in the audit log,
   action `staging.seeded` (Audit screen, by SYSTEM), saying which commit
   loaded it.
6. **What to try:** [the hosted setup checklist](hosted-setup-checklist.md),
   section 6, on your phone, at the address in the run's summary. Sign in as
   Priya Nair to see everything, as Maya Chen to close her open till.
7. **When you are done with the fictional store** and the real copy is to
   be loaded, the staging database has to be emptied first: the real import
   refuses a database that holds anything, so fictional and real data can
   never mix. No tool here deletes anything; you do it, in this order:
   1. Delete the repository variable `OPS_STAGING_SEED` (Settings, Secrets
      and variables, Actions, Variables). Do this **first**, or the next run
      loads the fictional store again.
   2. In the Supabase dashboard, open the Operations project's **SQL
      editor** and run:

      ```sql
      drop schema ops cascade;
      create schema ops authorization ops_owner;
      grant usage on schema ops to ops_app, ops_read;
      alter default privileges for role ops_owner in schema ops grant select, insert, update on tables to ops_app;
      alter default privileges for role ops_owner in schema ops grant select on tables to ops_read;
      alter default privileges for role ops_owner in schema ops grant usage, select on sequences to ops_app;
      ```

      The first two statements empty it: **`drop schema ops cascade`
      destroys every table of the Operations app and every row in them** (the
      fictional store, every sign-in and audit row since, the record of which
      migrations ran); `create schema` makes it again, empty. The last four put
      back what dropping the schema also removes: the app's and the reader's
      right to use it, as the roles script first gave them. Without those
      four, the app cannot read its own tables (the health gate then fails).
      It does not touch the three roles or their passwords, the Hyperdrive
      config, the Worker, `PIN_PEPPER`, or the files in the two staging
      buckets.
   3. Re-run the workflow. The migrations rebuild every table, empty, and
      the seed step says *not asked for*. The database is then ready for the
      real import.

   The two GitHub secrets `OPS_STAGING_PIN_PEPPER` and `OPS_STAGING_SEED_PIN`
   can then be deleted too; nothing uses them while the variable is unset.

## Production (card K2)

The production workflow is `.github/workflows/ops-production-deploy.yml`,
named **Operations app to production** on the Actions tab. It runs on a push to
`main` that changes `ops/`, a page under `src/` the app is built from, or the
workflow itself, and by hand (Actions, **Operations app to production**, **Run
workflow**, branch `main`). From any other branch it does nothing: the job runs
only for `main`, and its preflight refuses anything else. It runs in the GitHub
environment **`production`**, so you can make every run wait for your own
approval. One run at a time; a run is never stopped half way.

| # | Step | What it does | Stops the run when |
|---|---|---|---|
| 1 | Preflight | `main` only; the four production settings are there (names said, values never); the production Hyperdrive id committed in `ops/wrangler.toml` is real, not the placeholder `REPLACE_IN_P2-10`, and not staging's | any of those |
| 2 | Install, Typecheck, Test | The app's own checks, against a throwaway Postgres 17 inside the run | a check fails |
| 3 | The Worker's secrets | Lists the secret **names** of the Worker `storeops-ops` and looks for `PIN_PEPPER` (never a value) | `PIN_PEPPER` is not there, or the Worker does not exist yet. If the token may not list names, it says *Not checked* and passes: it does not pretend |
| 4 | Environment check | The database `OPS_PROD_DB_OWNER_URL` points at must say **production** (or nothing yet) and must not hold the fictional store | it says **staging** or **local**, or its audit log has the row `staging.seeded` |
| 5 | Migrate | The check again, the migrations as `ops_owner`, then a database not marked yet is marked **production** (one line in the summary) | a migration fails |
| 6 | Deploy | `wrangler deploy --env="" --var OPS_ENVIRONMENT:production`: the top level of `ops/wrangler.toml` as the Worker `storeops-ops`, saying it is production | Cloudflare refuses |
| 7 | Health gate | `/health` at the new address must answer 200, healthy, **environment production** | it never does, or the Worker and its database disagree |
| 8 | Timings | One line: three `/health` calls (no sign-in), the runner's stopwatch and the Worker's own figure, and where it ran | never |

There is no seed, no seed PIN and no sign-in in it, ever. Its settings are its
own and never staging's names:

| Name | Kind | Where |
|---|---|---|
| `OPS_PROD_CLOUDFLARE_API_TOKEN` | secret | the `production` environment |
| `OPS_PROD_CLOUDFLARE_ACCOUNT_ID` | secret | the `production` environment |
| `OPS_PROD_DB_OWNER_URL` | secret | the `production` environment: the production database's Session pooler string, user `ops_owner.<project ref>` |
| `OPS_PROD_DB_CA_CERT` | variable (a secret also works) | the `production` environment |
| `OPS_PROD_DEPLOY` | repository variable | `off` pauses production deploys (a green run, one line); anything else, or unset, deploys |

### Which environment a database is

Every database carries one fact, `ops.environment`: **staging**, **production**
or **local**, written only by `ops_owner`
([ADR-0045](../adr/0045-the-database-says-which-environment-it-is.md)):

- the first workflow that migrates a database marks it as its own environment;
- `npm --prefix ops run db:migrate` (and so `db:reset`) marks a database **on
  your computer** `local`, and never marks anything else;
- after that only you change it, on purpose:
  `npm --prefix ops run environment:set -- --from staging --to production`
  (from `ops/.env`'s `OPS_DB_OWNER_URL`; it refuses unless `--from` is what the
  database says now, and writes an audit row). Because of that audit row, do
  it **after** a Sheet import, never before: the import refuses a database
  whose audit log holds anything.

The Worker says its own environment too (`OPS_ENVIRONMENT`: `local` for `npm
run dev`, `staging` for the staging Worker, `production` only from the
production workflow's deploy). Before any scheduled job it compares the two:
unless they agree it does nothing (no nightly copy, no Monday run) and logs one
line, `scheduled.skipped_wrong_environment`. `/health` answers 503 with the
words when they disagree. The page shows a thin line at the top on staging
(*Staging: nothing here is kept*) and on a computer (*Local copy: not the live app*);
production shows nothing.

### Your one-time steps for production, in order

1. **The production Hyperdrive config.** Cloudflare dashboard, **Storage &
   databases**, **Hyperdrive**, **Create configuration**. Connect it to the
   production database (at the switch: the same Supabase project), with user
   `ops_app` and the **app** password, as in Step 1 above, and turn **caching
   off** (*Disable caching*). Copy its **ID** (32 characters). Then the id goes
   into `ops/wrangler.toml` in place of `REPLACE_IN_P2-10` under the top-level
   `[[hyperdrive]]`, committed to `main` (ask for the change; it is not a
   secret). **Why committed, not a variable:** the deployed configuration is
   then exactly the reviewed file, a test can check it is not the staging id,
   and nothing rewrites the file during a deploy. **Done on Dec 10:** the config
   is `operations-production`, its id is committed, and it was read back from
   Cloudflare: the same database as staging's link, user `ops_app`, caching
   off. A commit that reaches `main` starts a production run unless
   `OPS_PROD_DEPLOY` is `off`, which it is until the switch.
2. **The Worker and its `PIN_PEPPER`.** Production gets its own value, made
   in your password manager (32 characters or more, *StoreOps production
   PIN_PEPPER*); **keep it for ever** (every PIN, and every restored copy,
   needs it). The Worker must exist before it can hold a secret: Cloudflare
   dashboard, **Workers & Pages**, **Create**, **Start with Hello World**, name
   **`storeops-ops`**, **Deploy**. Then **storeops-ops**, **Settings**,
   **Variables and Secrets**, **Add**, type **Secret**, name `PIN_PEPPER`, paste,
   **Deploy**. (The first production run replaces the Hello World code.)
3. **Schedules: nothing to do (card K3).** Each Worker has ONE schedule (one
   cron expression, `0 7,8,13,14 * * *`), and the Workers Free plan allows 5 per
   account, every Worker together. With staging still deployed this app holds
   **2** (staging's and production's); with staging removed, **1**. The next
   staging deploy replaces the staging Worker's four old schedules with its one
   (Cloudflare: "When deploying a Worker with Wrangler any previous Cron Triggers
   are replaced with those specified in the `triggers` array"). Only if the
   account's other Workers hold more than 3 between them would the first
   production deploy be refused: look once at **Workers & Pages**, each Worker,
   **Settings**, **Trigger events**. See "What this costs".
4. **The GitHub environment and its secrets.** GitHub, the repository's
   **Settings**, **Environments**, **New environment**, name `production`,
   **Configure environment**:
   - **Deployment branches and tags**: **Selected branches and tags**, **Add
     deployment branch or tag rule**, `main`.
   - **Required reviewers**: tick it and add yourself, if you want to approve
     every production run (a run then waits on the Actions tab until you press
     **Review deployments**, **Approve and deploy**).
   - **Environment secrets**, **Add environment secret**: `OPS_PROD_DB_OWNER_URL`
     (made as in Step 2 above, from the production project's Session pooler
     string), `OPS_PROD_CLOUDFLARE_API_TOKEN` and `OPS_PROD_CLOUDFLARE_ACCOUNT_ID`
     (a token like Step 5's; the same token's value may be pasted again).
   - **Environment variables**, **Add environment variable**:
     `OPS_PROD_DB_CA_CERT`, the whole certificate file (Step 2 above).
5. **The pause variables.** Repository **Settings**, **Secrets and variables**,
   **Actions**, **Variables**, **New repository variable**:
   `OPS_STAGING_DEPLOY` = `off` **before** the production database is emptied
   for the switch (the runbook does this first), and `OPS_PROD_DEPLOY` only when
   you want to hold production deploys (`off`; delete it to deploy again).
6. **The first run.** Push to `main` (or **Run workflow**). A green run ends
   with the address `https://storeops-ops.<your subdomain>.workers.dev` and
   *environment production* in its summary.

### What each production failure says

| The red line says | What it means | Fix |
|---|---|---|
| *production is deployed from main only* | the run was started on another branch | run it on `main` |
| *the GitHub secret … is missing or empty. Add it in GitHub: … Environments, production* | that setting is not in the `production` environment | step 4 |
| *the production Hyperdrive id in ops/wrangler.toml is still the placeholder* | step 1 not done | step 1 |
| *… is the staging one* or *… is not a Hyperdrive id* | the wrong id was committed | step 1: copy it again |
| *the Worker storeops-ops does not exist yet* or *… has no secret PIN_PEPPER* | step 2 not done | step 2 |
| *Not checked: … PIN_PEPPER … was NOT checked* | a warning: the token may not list secret names | check it by hand in the dashboard (step 2) |
| *The database that the GitHub secret OPS_PROD_DB_OWNER_URL points at says it is staging, not production* | the secret points at a staging database, or the owner has not changed the mark | point the secret at the production database; or, at the switch, change the mark after the import (`environment:set`) |
| *… holds the fictional store (its audit log has the row staging.seeded)* | the fictional store was not emptied out | the cutover runbook: empty it and import the real data |
| *The production Worker refuses to call itself healthy: the Worker is production but its database says it is staging* | the production Hyperdrive config points at another database | step 1 |
| *… answered healthy but its database does not say which environment it is* | the migrate step did not mark it, or the Worker's link points elsewhere | re-run; ask if it persists |

### Going back (production)

The code: **Workers & Pages**, **storeops-ops**, **Deployments**, roll back to
the previous version, and revert the change on `main`. Migrations go forward
only, as for staging. To stop deploys while you decide: `OPS_PROD_DEPLOY` =
`off`.

### Hosted staging again, later

Hosted staging stays paused after the switch. Before turning it back on
(`OPS_STAGING_DEPLOY` deleted or set to anything but `off`), all of this must
be true, or its first run stops at the environment check:

1. It has **a database of its own**: a new project (or schema) that is empty
   (unmarked) or already says **staging**. Never the production one.
2. **Its own secrets**: `OPS_DB_OWNER_URL` and `OPS_DB_CA_CERT` for that
   database, and the staging Hyperdrive config (`[env.staging]` in
   `ops/wrangler.toml`) pointed at it.
3. Its schedule fits the plan (step 3 above: one per Worker, 2 of the account's 5 with both deployed).

## Running the import and the check against the hosted database

On the morning of the switch you run the Sheet import and the
Sheet-against-database check from your own computer, against the hosted
production database (card K4). They are the same commands as in the
[local rehearsal](cutover-dry-run.md); four things differ: the address, the
certificate, the `--environment` flag, and the line each prints first.

**Before you start.** The production workflow has run once (it marks the
database **production**: the import refuses a database on another computer
that is not marked), the database's tables are empty, and you have the
production `PIN_PEPPER` and the passwords of `ops_app` and `ops_read` from your
password manager.

**The address.** In the Supabase dashboard, open the production project, press
**Connect**, choose **Session pooler** and copy the URI, exactly as for
`OPS_DB_OWNER_URL` in Step 2 above, but with another user and password:

| For | The user becomes | The password becomes |
|---|---|---|
| the import (`OPS_DB_APP_URL`) | `ops_app.<project ref>` | the **app** password |
| the check (`OPS_DB_READ_URL`) | `ops_read.<project ref>` | the **read** password |

Use the **Session pooler** (port **5432**). Not *Direct connection* (it has no
IPv4 address on the free plan, and your network may have no IPv6), and not
*Transaction pooler* (port **6543**): the import is one transaction on one
connection, and there one connection is not one session. The tools refuse a
Supabase address on port 6543 in words.

**The certificate.** In the same project: **Project Settings**, **Database**,
**SSL Configuration**, **Download certificate**. Keep the downloaded file where
it is (Downloads is fine) and give the tools its full path in
`OPS_DB_CA_CERT_FILE`. A certificate cannot be put in a Command Prompt `set`;
in bash you may instead give the text itself in `OPS_DB_CA_CERT`. Both set and
different is refused. With the certificate the tools use TLS and check that the
server is your database; without it they send nothing.

**In bash** (`$RUN` as in the rehearsal: a folder outside the repository that
holds the export):

```sh
export OPS_DB_CA_CERT_FILE="$HOME/Downloads/<the downloaded certificate file>"
export PIN_PEPPER='<the production PIN_PEPPER>'
export OPS_DB_APP_URL='postgresql://ops_app.<project ref>:<app password>@aws-0-<region>.pooler.supabase.com:5432/postgres'
npm --prefix ops run import:sheet -- "$RUN/export" --environment production --dry-run --report "$RUN/dry"
npm --prefix ops run import:sheet -- "$RUN/export" --environment production --accept-rejects <n> --report "$RUN/import"
export OPS_DB_READ_URL='postgresql://ops_read.<project ref>:<read password>@aws-0-<region>.pooler.supabase.com:5432/postgres'
npm --prefix ops run reconcile:import -- "$RUN/export" --import-report "$RUN/import/import-report.json" --out "$RUN/reconcile"
```

**In Windows Command Prompt** (`set NAME=value`, no quotes; every line in the
same window):

```bat
set RUN=%USERPROFILE%\storeops-cutover
set OPS_DB_CA_CERT_FILE=%USERPROFILE%\Downloads\<the downloaded certificate file>
set PIN_PEPPER=<the production PIN_PEPPER>
set OPS_DB_APP_URL=postgresql://ops_app.<project ref>:<app password>@aws-0-<region>.pooler.supabase.com:5432/postgres
npm --prefix ops run import:sheet -- "%RUN%\export" --environment production --dry-run --report "%RUN%\dry"
npm --prefix ops run import:sheet -- "%RUN%\export" --environment production --accept-rejects <n> --report "%RUN%\import"
set OPS_DB_READ_URL=postgresql://ops_read.<project ref>:<read password>@aws-0-<region>.pooler.supabase.com:5432/postgres
npm --prefix ops run reconcile:import -- "%RUN%\export" --import-report "%RUN%\import\import-report.json" --out "%RUN%\reconcile"
```

If a password holds any of `& | < > ^`, Command Prompt cuts the line there:
write that one `set` as `set "OPS_DB_APP_URL=postgresql://..."` (the quotes go
round the whole of `NAME=value`, and are then not part of the value).

**The first line.** Once connected, and before anything is written, each tool
prints what the database says it is: `this database says it is: production`.
If it says anything else, stop: the address is the wrong database.

**`--environment`.** A database that says **production** (or **staging**) is
written only when the command names it with `--environment production`, the
dry run too. The check only reads, so it needs no flag. A database on your
computer that says **local**, or is not marked, needs no flag: the rehearsal's
commands are unchanged. `pin:set` follows the same rule, and so do the old
purchase list's import and, for a real recovery, the restore of a nightly copy
(card K5: [If the hosted database is lost](restore-a-nightly-copy.md#if-the-hosted-database-is-lost-a-real-recovery)).

**How long.** The database is about 80 ms from you, and each statement waits
for its answer. A clean import of about 10,000 rows sends about 110 statements
(the loader writes up to 1,000 rows in one), so 10 to 20 seconds; each row the
*database itself* refuses costs about 70 more while the loader halves its batch
to find it (rows refused by the import's own rules cost nothing), so 11 of those
add up to about a minute. The check sends about 22 statements and then reads
every row back: well under half a minute. Nothing sends a statement per row.

**What each refusal means** (each is one sentence; nothing was sent or written):

| The tool says | It means | Do |
|---|---|---|
| *the database is on another computer and no CA certificate was given* | no `OPS_DB_CA_CERT_FILE` (or `OPS_DB_CA_CERT`) in this window | set it to the downloaded file's full path |
| *OPS_DB_CA_CERT_FILE names a file that cannot be read (ENOENT)* | the path is wrong (or the file was moved) | copy the path again from File Explorer |
| *OPS_DB_CA_CERT_FILE is not a certificate file in PEM text* | it names another file | download the certificate again, unchanged |
| *OPS_DB_CA_CERT and OPS_DB_CA_CERT_FILE are both set and hold different certificates* | an old value is still set | unset one (`set OPS_DB_CA_CERT=` in Command Prompt) |
| *the database's certificate could not be verified (…)* | the certificate is not the one that signed this database's | download the certificate of **this** project again |
| *… it does not name the host in the connection string* | the address was changed by hand, or is not the Session pooler's | copy the Session pooler address again |
| *the database connection string asks for sslmode …* | the address ends with `?sslmode=…` | remove that part |
| *the database address is Supabase's Transaction pooler (port 6543)* | the wrong pooler | copy the **Session pooler** address (port 5432) |
| *could not use the database connection (28P01)* | the user or password is wrong | the user is `ops_app.<project ref>` (or `ops_read.…`) with that role's own password |
| *this database says it is production, so nothing was written: … add --environment production* | the flag is missing | add `--environment production` |
| *this database says it is production, but --environment staging was given* | the flag and the database disagree | check the address; give the flag the database says, only if it is the one you mean |
| *this database is on another computer and does not say which environment it is* | the production workflow has not run on it yet | run it first (it marks the database), then the import |

What could not be tried before the day: the real pooler and its certificate
(the tests use a certificate and a TLS server made on the test computer). The
first time, look at three things: the first line says `production`; the dry run
ends `dry run: everything was done and rolled back`; and if the certificate is
refused, the words name which part to fix.

## What each failure message means

| The red line says | What it means | Fix |
|---|---|---|
| *the GitHub secret … is missing or empty* | that setting is not in GitHub (or is blank) | Step 2 (or Step 5 for the two Cloudflare ones) |
| *OPS_DB_OWNER_URL signs in as another user* | the user in it is not `ops_owner.<project ref>` | Step 2, item 2 |
| *OPS_DB_OWNER_URL has no password in it* | `[YOUR-PASSWORD]` was taken out but nothing put in | Step 2, item 2 |
| *OPS_DB_OWNER_URL is the database's direct address* | the *Direct connection* string was copied | Step 2: use *Session pooler* |
| *OPS_DB_OWNER_URL asks for an sslmode that would not check…* | the string ends `?sslmode=…` | remove that part |
| *OPS_DB_CA_CERT is not a certificate in PEM text* | a file name or part of the file was pasted | Step 2: paste the whole file |
| *Not checked by this run: the Hyperdrive config must…* | a reminder on every run, not a failure | Step 1, once |
| *Cloudflare refused to make the bucket…* | the token may not manage R2 | Step 5 |
| *the database's certificate could not be verified (…): check that OPS_DB_CA_CERT…* | the certificate is not the one from this project | Step 2: download it again |
| *…does not name the host in the connection string* | the host in the string was changed by hand | copy the string again |
| *password authentication failed for user "ops_owner…"* | the owner password in the string is wrong | Step 2 |
| *Migration … failed and was rolled back* | a migration could not run; nothing of it was kept | ask: it is a code problem |
| *Migration … is recorded as applied but its file is missing* | the code is older than the database (see "Going back") | push the newer code again |
| a red **Deploy** step | Cloudflare refused the Worker | the words name the cause; for a permission, Step 5 |
| *The staging Worker refuses to call itself healthy: the database link signs in as a superuser: it must be ops_app* | the Hyperdrive config still signs in as `postgres` | Step 1 |
| *… as the owner of schema ops* or *… a role that cannot write* | the Hyperdrive config signs in as `ops_owner` or `ops_read` | Step 1 |
| *The staging Worker answers but cannot reach the database* | the link's host, port, user or password is wrong, or the project is paused | Step 1; in Supabase, resume the project if it says *Paused* |
| *Wrangler's output did not name an address* or *did not answer /health with 200* | the address is new and not reachable yet, or workers.dev is off | Re-run; Step 3, last item |
| *seed: not asked for* | a message, not a failure: `OPS_STAGING_SEED` is not set | "Try it with the fictional store", item 3, if you want the load |
| *the repository variable OPS_STAGING_SEED holds a value this step does not know* | it is set to something other than `fictional` | set it to `fictional`, or delete it |
| *the GitHub secret OPS_STAGING_PIN_PEPPER is missing or empty* or *… is shorter than 16 characters* | item 1 not done, or something else pasted | "Try it with the fictional store", item 1 |
| *the GitHub secret OPS_STAGING_SEED_PIN is missing or empty*, *… must be 6 to 8 digits*, *… one of the first PINs anyone would try*, *… one digit repeated* or *… a straight run of digits* | item 2 not done, or the PIN is too easy (it is never shown) | choose another: item 2 |
| *the staging database already holds data: nothing was loaded (it is the fictional store …)* | a message, not a failure: it was loaded on an earlier run | nothing |
| *the staging database already holds data: nothing was loaded, and it is NOT the fictional load* | something else is in the staging database; nothing was touched | delete the variable `OPS_STAGING_SEED`, and ask before emptying anything (item 7) |
| *the seed runs only from the staging workflow's own step* | the seed tool was started some other way | it is not meant to be run by hand |
| *the PIN was refused: OPS_STAGING_PIN_PEPPER in GitHub is not the same value as PIN_PEPPER on the Worker (or the Worker has none)* | the two pepper values differ. The PINs in the database were hashed with the GitHub value, so they do not work with the Worker's | Decide which value to keep. Easiest: put the Worker's value in `OPS_STAGING_PIN_PEPPER` and load again (item 7, then the variable again). Or set the Worker's `PIN_PEPPER` to the GitHub value (Step 4) and re-run: nothing has to be reloaded |
| *The fictional admin is locked out by the app's own lockout* | five runs in a row were refused within the lockout, a day in the staging seed (each run tries once and counts as one wrong PIN for Priya Nair; so does a wrong try on a phone that has not signed in before) | fix the pepper as above, then wait a day from the first refused run (the message says how long) or have an admin press **Let them sign in** on the Staff screen, re-run |
| *The sign-in answered SERVER_ERROR* | the Worker has no `PIN_PEPPER`, or sign-in ran out of processing time | Step 4; or "Limits of the free plans" below |
| *The sign-in check signs in only to the staging Worker's own address* | the deploy did not print the `storeops-ops-staging` address | Step 3, last item |

## Going back

- **The code:** in the Cloudflare dashboard, **Workers & Pages**,
  **storeops-ops-staging**, **Deployments**: choose the previous version and
  roll back to it. That puts the earlier code back at once and touches
  nothing else. The next push deploys whatever it carries, so also revert the
  change in the branch.
- **Re-running an old run** works only if no newer migration has been applied
  since: the migration step refuses to run older code against a database that
  has a migration the code does not know (*recorded as applied but its file is
  missing*), so it never deploys code older than the tables.
- **Migrations go forward only.** Once one has run, the tables have changed and
  stay changed; there is no "undo" for it. The way back from a migration is a
  new migration that changes things back, written, tested and pushed like any
  other. Migrations only ever add (a new column, a new table), so the
  previous code keeps working with the newer tables, which is why rolling the
  code back is safe.

## Keeping the free database awake

A free Supabase project is paused after about a week without enough database
activity. The Worker keeps it awake by itself: its one schedule fires four
times every day (07:00, 08:00, 13:00 and 14:00 UTC; card K3); one firing makes
the nightly copy, on Mondays one makes the commission run, and every other one
makes one small read of the database. Every day, whatever happens to the copy,
the database is asked something at least three times.

It stops if the Worker is not deployed (or is deleted), if its schedule is
removed, or if the database link is broken (the Worker's log then shows
`keep_awake.failed` each day). Supabase emails a warning about a week before it
pauses a project; opening the project in the dashboard also counts as
activity. A paused project can be resumed from its page in the dashboard
(**Resume project**) for 90 days.

## Why caching is a manual setting

Cloudflare's pages on Hyperdrive say caching is turned on or off **per
configuration**, in the dashboard or with
`npx wrangler hyperdrive update <id> --caching-disabled`, and offer no way for
the Worker to turn it off per query or to ask whether it is on. (They say
plainly that SQL comments are not a way to control it.) So it has to be set in
the configuration, once, by you (Step 1), and the workflow reminds you on
every run.

Two things in the app soften a mistake without replacing the setting: the
keep-awake read uses `now()`, which Hyperdrive never answers from its cache,
and `/health` checks who the link signs in as on every request.

## Every hosted setting, checked against Cloudflare's own pages (card K2)

Tests here cannot see what the host does with a setting: on Dec 10 the Monday
schedule was written `* * 1`, every test passed, and Cloudflare (which counts 1
as Sunday) never ran it. So every line of `ops/wrangler.toml`, and every
Cloudflare-specific step of the two workflows, is listed here with what we
assume and the sentence on Cloudflare's own page that says so. Read on Dec 10,
2026 through Cloudflare's documentation search (the pages' text as it was that
day); "not checked" means no page was found saying it, and a test pins what we
rely on instead.

| Setting (where) | What we assume | Cloudflare's page says (Dec 10, 2026) | Pinned by |
|---|---|---|---|
| `crons = ["0 7,8,13,14 * * *"]` (`[triggers]`, `[env.staging.triggers]`; card K3) | ONE expression per Worker; five fields, UTC; a comma list in the hours; no weekday (`*`), so its numbering cannot matter; the handler tells the jobs apart by the Toronto clock, never by this string | [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/): "Cloudflare supports cron expressions with five fields"; its table lists for Hours "0-23" with the characters "\* , - /" (the comma list); "Cron Triggers execute on UTC time." And: "Days of the week go from 1 = Sunday to 7 = Saturday" (why there is no weekday) | `test/cron.test.ts` (field by field), `test/staging-config.test.ts`, `test/production-config.test.ts`, `test/schedule.test.ts` |
| `[triggers]` written again under `[env.staging]` | an environment inherits `triggers`; writing it again changes nothing | [Configuration](https://developers.cloudflare.com/workers/wrangler/configuration/): "The majority of keys are inheritable … Bindings, such as `vars` or `kv_namespaces`, are not inheritable." `triggers` is listed among the inheritable keys. Also: "When deploying a Worker with Wrangler any previous Cron Triggers are replaced with those specified in the `triggers` array" | `test/staging-config.test.ts` (read through wrangler's own reader) |
| Schedules per account | 5 on the Free plan; this app holds 1 per Worker (card K3) | [Limits](https://developers.cloudflare.com/workers/platform/limits/): "Number of Cron Triggers per account: 5 (Free), 1,000 (Paid)". That one expression with a comma list counts as one trigger is not said in so many words: the page counts triggers, and a trigger is one entry of `crons` | one expression per section: `test/cron.test.ts`; the account's count is not testable ("Your one-time steps for production", step 3) |
| `compatibility_date = "2026-11-01"`, `compatibility_flags = ["nodejs_compat"]` | the `pg` driver needs Node compatibility; the flag is harmless | [Hyperdrive, Get started](https://developers.cloudflare.com/hyperdrive/get-started/): "For compatibility dates of `2026-08-04` or later, Workers … enable both `nodejs_compat` and `nodejs_compat_v2` by default … Existing projects do not need to remove them." Our date is later, so the flag is now redundant, not wrong | `test/staging-config.test.ts` (same in both environments) |
| `main`, `[build] command` | inherited by `[env.staging]` | [Configuration](https://developers.cloudflare.com/workers/wrangler/configuration/), "Inheritable keys": `main`, `build`, `triggers` are inheritable | `test/staging-config.test.ts` |
| `[assets] directory, binding = "ASSETS", run_worker_first = true` | every request reaches the Worker first (security headers, the staging line) and the page is fetched through `env.ASSETS` | [Static assets, binding](https://developers.cloudflare.com/workers/static-assets/binding/): "`run_worker_first = true` will unconditionally invoke your Worker script" | `test/staging-config.test.ts`, `test/worker.test.ts` |
| no `[placement]` (either environment; removed Dec 11) | the Worker runs where the call arrives | [Placement](https://developers.cloudflare.com/workers/configuration/placement/): without a placement setting a Worker runs in the location that receives the request | `test/staging-config.test.ts` |
| `[[hyperdrive]] binding = "HYPERDRIVE", id` (the production config at the top level; `[[env.staging.hyperdrive]]`) | a binding is not inherited, so staging lists its own | [Environments](https://developers.cloudflare.com/workers/wrangler/environments/): "bindings and environment variables are non-inheritable, and must be specified per environment" | `test/staging-config.test.ts`, `test/production-config.test.ts` (the placeholder is refused) |
| `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` (local) | `wrangler dev` connects there | [Hyperdrive, local development](https://developers.cloudflare.com/hyperdrive/configuration/local-development/): "The environment variable format is `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<BINDING_NAME>`" | the browser run |
| `[[r2_buckets]] binding, bucket_name` (both) | not inherited; staging lists its own two | [Configuration](https://developers.cloudflare.com/workers/wrangler/configuration/): `r2_buckets` is a non-inheritable key | `test/staging-config.test.ts` |
| `[vars] OPS_ENVIRONMENT = "local"`, `[env.staging.vars] OPS_ENVIRONMENT = "staging"` | not inherited, so staging says its own | [Environment variables](https://developers.cloudflare.com/workers/configuration/environment-variables/): "As `vars` is a non-inheritable key, they are not inherited by environments and must be specified for each environment" | `test/production-config.test.ts` (wrangler's reader) |
| `--var OPS_ENVIRONMENT:production` on the production deploy | wins over `[vars]` | [Wrangler commands, deploy](https://developers.cloudflare.com/workers/wrangler/commands/workers/): "`--var` … This flag is an alternative to defining vars in your Wrangler configuration file. If defined in both places, this flag's values will be used." | `test/production-config.test.ts` |
| `wrangler deploy --env=""` | the top level, with no warning | wrangler 4.168's own message (read in its code, not a page): "If your intention is to use the top-level environment … pass an empty string to the flag … `--env=\"\"`" | `test/production-config.test.ts` |
| `workers_dev` (not written) | the Worker gets a `workers.dev` address, which the gates read | [Configuration](https://developers.cloudflare.com/workers/wrangler/configuration/): "`workers_dev` … Defaults to `true` when the configuration has no `route` or `routes`" | the health gates' host check |
| `WRANGLER_OUTPUT_FILE_PATH` (deploy steps) | one JSON object per line; a `deploy` entry with `targets` holding the https address | [System environment variables](https://developers.cloudflare.com/workers/wrangler/system-environment-variables/): "Wrangler writes one JSON object per line … The `deploy` entry is written when a deployment completes successfully and includes the worker name, version ID, and deployment URLs" (example: `"targets":["https://my-worker.example.workers.dev"]`) | `test/staging-tool.test.ts` |
| `wrangler secret list --env= --format json` (production preflight) | names and types only, as JSON | [Wrangler commands, secret list](https://developers.cloudflare.com/workers/wrangler/commands/workers/): "`--format` `\"json\" \| \"pretty\"` default: json"; example output `[{"name": "FOO", "type": "secret_text"}]`. The "Worker not found" words are wrangler 4.168's (code 10007), read in its code | `test/production-config.test.ts` |
| `wrangler r2 bucket create` (staging buckets) | "already exists" is not a failure | not checked on a page (codes 10004 and the words, as before) | `test/staging-tool.test.ts` |
| A GitHub environment's required reviewers, branch rule | as GitHub's settings page shows them | not checked (no GitHub documentation search here): **not re-checked** | the owner's clicks |

Found while checking, and left alone: Cloudflare now offers a `[secrets]
required = [...]` setting that makes `wrangler deploy` itself refuse a Worker
missing a named secret. It also changes which keys `wrangler dev` loads from
`.dev.vars`, so it is not used here; the production preflight checks
`PIN_PEPPER` by name instead.

## What this costs

At this store's size, nothing, if the free plans' limits hold (the next
sections say which can fail, and what can make a charge appear). **Rewritten
Dec 7, 2026, after a US$9.90 charge on Dec 6 that this table should have
prevented** (the receipt rule; see below): every row now names what the
app turns on, the free allowance, the billing unit and **how usage is
rounded**, what the app uses, and the page the figures were read from, with
the day.

**Rounded up** matters: where a unit is "per million", one operation is billed
as a whole million, and a gigabyte of storage or retrieval is billed as the
next whole gigabyte (Cloudflare's wording: usage is rounded up to the next
billing unit; 1.1 GB is billed as 2 GB). A thing with no free allowance costs
money from its first operation.

"Read" below means read by a person from the page named. Figures marked **(not
re-checked on Dec 7)** were read on Dec 5 through the documentation search and
have not been read from the pricing page again since; check the page before
relying on them. Only the R2 figures were read from the page itself, on Dec 6.

| What the app turns on | Free allowance | Billing unit, and rounding | What this app uses (staging; production would be the same size or smaller) | Cost | Pricing page, and when read |
|---|---|---|---|---|---|
| **The Worker** `storeops-ops-staging` (Workers Free plan): requests and CPU | 100,000 requests a day; 10 ms of processing per request or per scheduled run | On the Free plan a limit, not a bill: past it requests fail. On the Paid plan (US$5 a month) 10 million requests and 30 million ms a month are included, then billed by the million requests and the million ms (rounding on the Paid plan: not recorded here) | a few hundred requests a day; 4 scheduled runs a day per Worker (card K3). Signing in and the nightly copy are the two that can pass 10 ms (next section) | $0 | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [limits](https://developers.cloudflare.com/workers/platform/limits/): read Dec 5, 2026 (not re-checked on Dec 7) |
| **Static assets** (`[assets]`: the page and its script, served through the Worker with `run_worker_first = true`, so each request is also a Worker request) | not recorded in this guide: assets are served through the Worker, so they count as its requests | as the Worker's requests | the page and one script per page load | $0 | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/): assets allowance not read (not re-checked on Dec 7) |
| **The schedule** (`[triggers]`: ONE cron expression, `0 7,8,13,14 * * *`; card K3. The handler makes the nightly copy at the firing that is 03:00 in Toronto, the commission run at the one that is Monday 09:00, and the keep-awake read at every other) | 5 cron triggers per account on the Free plan, every Worker together | a count of schedules on the account, not a unit of usage | **1 per Worker**: 2 with staging and production both deployed, 1 with staging removed; 4 runs a day per Worker | $0 | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/): "Number of Cron Triggers per account: 5 (Free), 1,000 (Paid)", read Dec 10, 2026 |
| **Placement** (none since Dec 11) | nothing turned on | none | none | $0 | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) (not re-checked on Dec 11) |
| **Hyperdrive** (binding `HYPERDRIVE`, caching off) | 100,000 database statements a day on the Free plan (unlimited on Paid); caching and pooling are not charged | a limit on the Free plan, not a bill | a few thousand statements a day | $0 | [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/): read Dec 5, 2026 (not re-checked on Dec 7) |
| **R2, Standard storage** (all four buckets: `storeops-receipts`, `storeops-backups`, and the two `-staging` ones; no storage class is set on any, so each is Standard; the receipts bucket has a retention lock, the backups bucket a rule that **deletes** after 90 days) | first 10 GB-month of storage, 1 million Class A and 10 million Class B operations a month | per GB-month, per million Class A, per million Class B; **usage is rounded up to the next billing unit** | the nightly copy, a few MB a night (about 120 MB a month until the 90-day rule removes old copies); receipt photos | $0. Beyond the allowance: US$0.015 per GB-month (read Dec 5; not re-checked on Dec 7) | [R2 pricing](https://developers.cloudflare.com/r2/pricing/): read Dec 6, 2026 (the allowance), Dec 5 (the storage price, not re-checked on Dec 7) |
| **R2, Infrequent Access** (**nothing here turns it on; it is the class that was billed**) | **none**: "the free tier only applies to Standard storage" | Class A US$9.00 and Class B US$0.90 **per million, one operation billed as a million**; retrieval US$0.01 per GB, rounded up (1.1 GB is 2 GB); minimum storage duration 30 days; a lifecycle transition into the class is itself a Class A operation | **none, and it must stay none** | US$9.90 on Dec 6 for 5 Class A and 5 Class B operations | [R2 pricing](https://developers.cloudflare.com/r2/pricing/): read Dec 6, 2026 |
| **Supabase** (Free plan, the existing project) | 500 MB database, 5 GB egress; Nano compute (60 direct connections, 200 through the pooler); paused after a week idle | a size limit on the Free plan (paid plans: not recorded here) | a few MB of data | $0 | [billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk), [pausing](https://supabase.com/docs/guides/platform/free-project-pausing): read Dec 5, 2026 (not re-checked on Dec 7) |
| **Bucket lock rules**: `storeops-receipts` (seven years, set Dec 9) and `storeops-backups` (30 days; the owner, Dec 10) | No charge is listed for a lock rule on Cloudflare's bucket-locks page or its R2 pricing page | Saving a rule is one bucket-settings request on an ordinary (Standard) bucket: a Class A operation, inside the first million a month. **Not yet seen on a bill**: look at Billable Usage the day after saving one | two rules, saved once each | $0 | [bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/): read Dec 10, 2026; [R2 pricing](https://developers.cloudflare.com/r2/pricing/): read Dec 6, 2026 |
| **A replacement Supabase project** (card K5: only in a real recovery, and only if the project itself is lost; [the steps](restore-a-nightly-copy.md#if-the-hosted-database-is-lost-a-real-recovery)) | the Free plan's, as the row above: 500 MB database, 5 GB egress. The Free plan gives **two active projects** across every organization you own or administer, and a paused project does not count ([billing FAQ](https://supabase.com/docs/guides/platform/billing-faq), read Dec 10, 2026): both are in use today (the till's and this one), so a replacement fits only when the lost one is gone or paused first; a third active project means the Pro plan (US$25 a month, plus about US$10 for each further project) | a size limit on the Free plan, not a bill (paid plans: not recorded here); no rounding | one project in place of the lost one; restoring the nightly copy loads about 5 MB once (about 270 statements) | $0 | [billing](https://supabase.com/docs/guides/platform/billing-on-supabase): read Dec 5, 2026 (not re-checked on Dec 10). Repointing the existing production Hyperdrive config costs nothing; a new one is the "second Hyperdrive config" row below. Downloading a copy from `storeops-backups` is about 20 Class B operations of Standard storage, inside the R2 row's allowance |
| **GitHub Actions** (the workflows in `.github/workflows/`) | **the repository is public, so its minutes are free** | minutes, rounded up per job on the plans that bill them | about 5 minutes a run (install, checks, deploy) | $0 | [GitHub Actions billing](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions): not read (not re-checked on Dec 7); the repository's visibility is the fact that matters: **if it is ever made private, minutes count against the plan** |
| **The production Worker** `storeops-ops` (card K2; a second Worker) | 100 Workers per account (Free); requests and processing are counted per account, not per Worker | as the staging Worker's row | the same size as staging | $0 | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/): "Number of Workers: 100 (Free)", read Dec 10, 2026; [pricing](https://developers.cloudflare.com/workers/platform/pricing/): "Requests to static assets are free and unlimited" (but with `run_worker_first` each page request is a Worker request), read Dec 10, 2026 |
| **A second Hyperdrive config** (production; card K2) | 10 configurations per account (Free), 25 (Paid; 100 since Nov 11 per Cloudflare's changelog) | a count, not a unit of usage; statements as the Hyperdrive row above | 2 configurations | $0 | [Hyperdrive limits](https://developers.cloudflare.com/hyperdrive/platform/limits/): "Maximum configured databases: 10 per account (Free)", read Dec 10, 2026 |
| **One more schedule** (production's `[triggers]`; cards K2, K3) | **5 per account on the Free plan, in all** | a count of schedules on the account | 1 for production, beside staging's 1 (nothing to delete) | $0 while the account's other Workers hold 3 or fewer | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/): "Number of Cron Triggers per account: 5 (Free), 1,000 (Paid)", read Dec 10, 2026 |
| **The GitHub environment `production`** (required reviewers, environment secrets; card K2) | not recorded | not recorded | one environment | **not re-checked**: GitHub's page on environments was not read (no GitHub documentation search here). Required reviewers on environments are documented by GitHub for public repositories; check the page before relying on it | [GitHub: deployments and environments](https://docs.github.com/en/actions/deployment/targeting-different-environments/using-environments-for-deployment): **not re-checked** |

### What can make this cost money

- **The Infrequent Access storage class.** It has no free allowance, bills by
  the million with every operation rounded up to a million, and moving a file
  into it counts as an operation. A rule on a bucket that moves files after N
  days, or a bucket created with that class, costs US$9.00 in the first month
  one file moves and US$0.90 more in any month one is read. This is what was
  billed on Dec 6. **Do not add it to any bucket**; a test fails if the docs
  or the configuration say to
  (`tests/suites/no-archive-class.js`). The backups' 90-day rule is
  different: it deletes, which is free.
- **More schedules on the Free plan.** The account allows 5, every Worker
  together; this app's Workers have one each (card K3). A change that adds a
  cron expression must count the account's schedules first.
- **The Workers Paid plan** (US$5 a month).
  The fix for the 10 ms limit if sign-in or the nightly copy hits it; it is a
  decision, not a default.
- **Anything billed in rounded-up units.** Check the billing unit before
  turning on anything new: one operation of a "per million" item is a whole
  million; a "per GB" item is a whole GB. The question for any new switch is
  "what does the first operation cost?", not "what does the typical month
  cost?"
- **The repository going private** (GitHub Actions minutes), and **a
  database over 500 MB** (Supabase Free).

### How to see a charge the day it happens

- **Cloudflare:** *Manage Account*, *Billing*, **Billable Usage**. It shows
  usage by product as it accrues, before any invoice; look at it after turning
  on anything new, and the day after.
- **A budget alert at US$1** (Cloudflare billing notifications): this stops a
  surprise at the first dollar, not the tenth. The owner has two budget alerts
  already.
- **A spending limit** under *Spend Management* (Cloudflare account billing),
  which stops usage past an amount. Set one.
- After any change to a bucket, a schedule or a plan, read Billable Usage the
  next morning.

## Limits of the free plans that this app may meet

- **10 ms of processing per request and per scheduled run** (Workers Free).
  Waiting for the database does not count; computing does. Two things in this
  app compute a lot: **signing in** (a PIN is checked with 100,000 rounds of
  hashing, on purpose, to make guessing slow) and **the nightly copy** (every
  table turned into files). Both are likely to go over 10 ms. Cloudflare
  allows an occasional overrun, but a request that keeps going over is
  stopped (*Worker exceeded CPU time limit*). The rehearsal is where this is
  found out; if sign-in or the copy fails that way, the fix is the Workers
  Paid plan (US$5 a month), not a code change.
- **5 schedules per account** (Workers Free). Staging uses 1 and production 1
  (card K3: one cron expression per Worker, the jobs told apart by the Toronto
  clock).
- **50 outgoing requests per request** (Workers Free): far above what one
  request of this app makes.
- **The app's size:** about 2.2 MB, 0.44 MB compressed, against a limit of
  64 MB on both plans.
- **Supabase's pooler** in Session mode holds a database connection per
  client for as long as the client stays connected: Hyperdrive keeps a small
  pool, well inside the 200 the free compute allows.
