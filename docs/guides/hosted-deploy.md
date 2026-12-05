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

| # | Step | What it does | Stops the run when |
|---|---|---|---|
| 1 | Preflight | Checks that the four settings below are there, without showing any of them; checks the migration secret signs in as `ops_owner` through the Session pooler. Reminds you, every run, that the Hyperdrive caching must be off (it cannot see that setting) | one is missing or wrong |
| 2 | Install, Typecheck, Test | The app's own checks, against a throwaway Postgres 17 inside the run. Only code that passes is deployed | a check fails |
| 3 | Buckets | Makes the two staging buckets, `storeops-receipts-staging` and `storeops-backups-staging`, if they are not there yet | Cloudflare refuses |
| 4 | Migrate | Brings the staging database's tables up to date, signed in as `ops_owner`, over an encrypted connection whose certificate is checked against Supabase's own certificate | a migration fails, or the certificate does not check out |
| 5 | Deploy | `wrangler deploy --env staging`: the Worker `storeops-ops-staging`, its page, its four schedules, its database link and its two buckets | Cloudflare refuses |
| 6 | Health gate | Asks the new address's `/health` for up to a minute | it never answers "healthy" |

The address is printed in the run's summary (the first page of the run). It is
`https://storeops-ops-staging.<your workers.dev subdomain>.workers.dev`.

The settings the workflow reads (names only; the values are in GitHub):

| Name | Kind | What |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | already set |
| `CLOUDFLARE_ACCOUNT_ID` | secret | already set |
| `OPS_DB_OWNER_URL` | secret | **to add**: Step 2 |
| `OPS_DB_CA_CERT` | variable (a secret also works) | **to add**: Step 2. Public, not a secret |

## What it never does

- Never runs for a pull request. A fork's code would otherwise run with these
  secrets.
- Never deploys production. The production part of `ops/wrangler.toml` has a
  placeholder for its database on purpose, and every deploy in the workflow
  says `--env staging`. Tests fail if either changes.
- Never prints a secret, never puts one in a command, never turns on the
  command tracing that would show one, and uploads nothing.
- Never touches `main`, the old app or its Sheet.
- Never sets the Worker's own secrets (`PIN_PEPPER` and the others). You set
  those, in Cloudflare (Step 4).
- Never changes the Hyperdrive config. You do (Step 1).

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

The database is empty after the first run (tables, no people). Bringing data
in and signing in are the rehearsal itself ([the checklist](hosted-setup-checklist.md),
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
activity. The Worker keeps it awake by itself: its nightly-copy schedule fires
twice every day (07:00 and 08:00 UTC), one firing makes the nightly copy and
the other makes one small read of the database. Every day, whatever happens to
the copy, the database is asked something at least once.

It stops if the Worker is not deployed (or is deleted), if its schedules are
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

## What this costs

At this store's size, nothing, if the free plans' limits hold (see the next
section for the one most likely not to).

| Service | Turned on here | Free allowance | This app at staging | Expected cost |
|---|---|---|---|---|
| Cloudflare Workers (Free plan) | the Worker `storeops-ops-staging`, 4 schedules | 100,000 requests a day; 10 ms of processing per request or per scheduled run; 5 schedules per account | a few hundred requests a day; 6 scheduled runs a day | $0, unless the 10 ms limit is met (below); then the Workers Paid plan, US$5 a month, which includes 10 million requests and 30 million ms of processing a month |
| Hyperdrive | the existing config | 100,000 database statements a day on the Free plan (unlimited on Paid); caching and pooling are not charged | a few thousand statements a day | $0 |
| R2 storage | 2 new buckets | 10 GB-month, 1 million writes and 10 million reads a month (Standard storage only) | the nightly copy, a few MB a night (about 120 MB a month while no rule removes old copies); receipt photos tried in the rehearsal | $0. Beyond: US$0.015 per GB-month |
| Supabase (Free plan) | the existing project | 500 MB database, 5 GB egress; Nano compute (60 direct connections, 200 through the pooler); paused after a week idle | a few MB of data | $0 |
| GitHub Actions | the new workflow | depends on the plan (not checked) | about 5 minutes a run (install, checks, deploy) | $0 within the plan's minutes |

The pages these figures come from (read through Cloudflare's and Supabase's
documentation search, Dec 5, 2026):
[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/),
[R2 pricing](https://developers.cloudflare.com/r2/pricing/),
[Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase),
[Supabase compute and connections](https://supabase.com/docs/guides/platform/compute-and-disk),
[Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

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
- **5 schedules per account** (Workers Free). Staging uses 4. Production will
  need its own 4: on the Free plan both cannot exist at once.
- **50 outgoing requests per request** (Workers Free): far above what one
  request of this app makes.
- **The app's size:** about 2.2 MB, 0.44 MB compressed, against a limit of
  64 MB on both plans.
- **Supabase's pooler** in Session mode holds a database connection per
  client for as long as the client stays connected: Hyperdrive keeps a small
  pool, well inside the 200 the free compute allows.
