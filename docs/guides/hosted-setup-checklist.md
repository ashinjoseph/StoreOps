# The hosted setup: one checklist

Everything the Operations app needs when it stops running on your own
computer and runs hosted. It is the list for the hosted rehearsal (card
P2-10 in the [task cards](../plans/2026-11-operations-app-tasks.md)) and,
done a second time with production names, for the switch itself.

Each build that needs something from the hosted side wrote it in its own
card. This page gathers those in one place.

**Dec 5:** the Supabase project, the roles, the Hyperdrive config and the two
production buckets exist, and the staging deploy is built (card P2-10). Its
own guide, [The hosted staging deploy](hosted-deploy.md), has the steps still
yours, in order: the Hyperdrive config's user and caching, two settings in
GitHub, and `PIN_PEPPER` after the first run.

**Never put a key in the repository, a chat, a ticket or the Sheet.** Keys
go in your password manager and into the place named below, nowhere else.

## 1. What you provide

| What | Why |
|---|---|
| A Cloudflare account | It runs the app (a Worker), stores the receipt files and the nightly copies (R2), and holds the keys |
| A fresh Supabase project, in the slot freed from the till's staging | The database. A new project, not a reused one, so nothing of the till's is left in it |
| The keys you already have | WhatsApp, the two Clover tokens. Not needed for the rehearsal: leave them out and it sends nothing |
| A day's notice to the till side | For a staging key of theirs, when the till link is tried |

## 2. The database

1. Create the project. Check its Postgres version (`show server_version;`)
   and tell me: the local database is set to the same major version.
2. Run the roles script once in the SQL editor, with three new strong
   passwords (owner, app, read). Password manager first.
3. In the project's API settings, keep `ops` **out of the exposed schemas**.
4. The deploy runs the migrations (there are 20 so far) before the app, as
   `ops_owner`, through the **Session pooler** (the direct address has no IPv4
   on the free plan), with Supabase's certificate checked. It needs the GitHub
   secret `OPS_DB_OWNER_URL` and the variable `OPS_DB_CA_CERT`
   ([the deploy guide](hosted-deploy.md), Step 2).

To confirm in the rehearsal:

- that the connection the app uses can hold **one read open for the length
  of a nightly copy** (about a second for the store's size today), and for
  the 8 seconds a till read may take;
- how many connections the plan allows against what the app opens at a
  busy moment;
- that the free plan does not pause the project. The Worker keeps it awake by
  itself: every daily firing of the nightly-copy schedule queries the
  database (built in card P2-10; [the deploy guide](hosted-deploy.md),
  "Keeping the free database awake"). It stops if the Worker is not deployed.

## 3. Cloudflare

| Thing | Name | Notes |
|---|---|---|
| The app | `storeops-ops` | Deployed by a workflow, never by hand from a laptop. For the rehearsal: **`storeops-ops-staging`**, deployed by `.github/workflows/ops-staging-deploy.yml` on every push to the working branch that changes `ops/` ([the deploy guide](hosted-deploy.md)) |
| Database connection (Hyperdrive) | binding `HYPERDRIVE` | Signs in as **`ops_app`** (through the Session pooler: `ops_app.<project ref>`) with the **app** role's password, never `postgres`: `/health` answers 503 otherwise. **Query caching OFF**: cached reads are not refreshed by writes, and the app cannot switch it off for itself. The staging config's id is in `ops/wrangler.toml` under `[env.staging]`; the top level holds the production config's id (`operations-production`, committed Dec 10). Production cannot be deployed by accident: only the production workflow deploys the top level, on `main`, while `OPS_PROD_DEPLOY` is not `off`, with its own secrets, and its health gate fails unless the database says it is production |
| Where the Worker runs | `ops/wrangler.toml`: **no placement**, switched off by name: `[placement] mode = "off"` and `[env.staging.placement] mode = "off"` (leaving the lines out keeps what the Worker already had) | The Worker runs in the Cloudflare location the call arrives at (Toronto). From Dec 6 to Dec 11 it was placed next to the database (`aws:us-west-2`, card R8); on Dec 11 the owner's browser recorded calls held 12 to 81 seconds before the placed Worker ran them, so the hint was removed ([the deploy guide](hosted-deploy.md#where-the-worker-runs)). Each database query now crosses the continent (about 60 to 70 ms there and back). A test fails if a placement comes back without that test being changed |
| Staging buckets | `storeops-receipts-staging`, `storeops-backups-staging` | Made by the staging workflow if missing, so rehearsal files never go into the locked receipt bucket. No lock, no rules needed |
| Receipt files | bucket `storeops-receipts` | Private. **Put a retention lock on it** for seven years (the owner confirmed seven, Nov 28): the app cannot be denied the right to erase from its own storage, so the lock is the real guard. (The CRA's guide says six years from the end of the tax year a record belongs to, which can be nearly seven years after the purchase.) **Do not add a rule that moves files to "infrequent access" storage** (corrected Dec 6). The plan of Nov 28 was to move a receipt file to that cheaper class after 30 days. At this store's size it costs money instead of saving it: Cloudflare bills infrequent-access operations by the million with none included, rounded UP, so a month in which even one file is moved costs US$9.00 and a month in which even one archived file is opened costs US$0.90 more ([R2 pricing](https://developers.cloudflare.com/r2/pricing/)), while ordinary storage is free for the first 10 GB and the saving is half a cent per GB a month. It would pay only above about 1,800 GB of old receipts. If such a rule exists on any bucket, remove it (R2, the bucket, Settings, Object lifecycle rules), and **leave `receipt_archive_after_days` (Settings, *Other*) blank**: since Dec 7 blank means off, so the app treats no file as archived (a stored 3650 means off too; a stored number below 3650 turns it on and the Settings screen warns about it). Files already moved stay in that class (a rule cannot move them back): leave them; they cost nothing more until one is opened. Where the bucket is: no requirement (the owner, Nov 28), so the default location is fine. Every receipt file is in this bucket from the moment it is added, and stays in the same ordinary class; the nightly copy holds the records about each file, not the files themselves |
| Nightly copies | bucket `storeops-backups` | Private. **Add a rule that removes copies after 90 days**: the app never deletes one, so without the rule they pile up **And a bucket lock of 30 days** (Settings, Bucket lock rules, Add rule: all objects, 30 days; the owner, Dec 10, as on the other project's backup bucket): for 30 days after it is written no copy can be deleted or overwritten by anyone, the app and a stolen key included. The two rules work together: Cloudflare keeps a locked file until its lock ends, then the 90-day rule removes it ([bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/), read Dec 10, 2026). The app never overwrites a copy (a second copy the same day goes to its own folder), so the lock refuses nothing the app does. While a lock rule exists the bucket cannot be emptied in one go: remove the rule first |
| Schedules | four, already in `ops/wrangler.toml` | Two for the Monday commission run, two for the nightly copy at 03:00 Toronto. Two each so the hour is right in winter and summer |

To confirm in the rehearsal:

- the limits on a scheduled run (time, processing, memory) against a real
  nightly copy;
- that showing an assistant a large receipt photo (an answer of about 11 MB
  that takes about a third of a second to build) is inside the plan's
  limits;
- the size of the app's upload against the plan's limit (about 1.8 MB today,
  0.33 MB compressed).

## 4. The keys, and where each goes

All are set as the Worker's secrets (the dashboard, or `wrangler secret put
NAME`). The Settings screen lists each as "set" or "not set" and never
shows one.

| Key | Needed for | If it is missing |
|---|---|---|
| `PIN_PEPPER` | Every sign-in | Nobody can sign in. **Keep it for ever**: a restored copy of the records is useless without the same value |
| `WHATSAPP_API_TOKEN` | The close and reconcile messages | No message is sent, and the log says so |
| `CLOVER_CSTORE_TOKEN`, `CLOVER_VAPE_TOKEN` | Checking card takings | Cards read "not verified" |
| `TILL_API_KEY` | The till link | The link says "not set up". It lasts 90 days: type its expiry day into Settings when you install it |

Also in the password manager and nowhere else: the three database
passwords, and any assistant key you make (the app shows one once and keeps
only its fingerprint).

## 5. After the first sign-in

On the Settings screen, as an admin:

- check every setting that came over from the Sheet;
- press **Make a copy now** and see "Last copy: …" turn green;
- press **Make a new report link** (Public report): the report pages stay
  closed until you do, and the close message carries no report link (the one
  imported from the Sheet points at the old app). Copy the two links it shows
  you once, and open each: they should show the report and the sales page;
- set **the wrong-PIN lockout** (Sign-in, `login_lockout_mins`) to **1440**, a
  day: the Sheet's 60 came over with the import, and the warning above
  *Sign-in* says so until you save 1440 (phones that have signed in before are
  never locked out; [ADR-0034](../adr/0034-sign-in-limits-and-known-devices.md#changed-dec-6-the-owner));
- leave **the till link** and **the assistants' door** switched off until
  each has been tried on purpose;
- leave **`receipt_archive_after_days`** (Other) blank, which is off: no bucket should have a rule that
  moves files to "infrequent access" storage (see the receipt bucket's row above for why). If the
  Settings screen warns about it, a number is stored: clear it.

## 6. What to try in the rehearsal

To try all of this first with invented data (five fictional people, two
tills, 120 days of sales) before anything real is loaded: [the deploy
guide](hosted-deploy.md), "Try it with the fictional store". It loads only
into an empty staging database, and says how to empty it again before the
real copy.

In this order, each on the hosted app:

1. Sign in, open and close a till, reconcile. (No WhatsApp or Clover keys:
   it should say "not sent" and "not verified", not fail.)
2. A nightly copy, then **download it and restore it** on your computer
   ([the guide](restore-a-nightly-copy.md)). The restore has to end with
   "every table matches".
3. A receipt from **a real phone**: take a photo, see it on the Receipts
   screen. iPhone and Android both, if you have them.
4. The assistants' door with Muse: make a key, connect, ask it who it is
   ([the guide](connect-an-assistant.md)); then have it read a waiting
   receipt and propose the figures.
5. The till link, with the till's staging key: match the store and two
   people; look at sales by channel.
6. The Monday commission run, by waiting for one or by pressing "Run
   engine".

## 7. What it will cost

**A rule for whoever edits this checklist.** A step that turns on or configures
anything on a service that can charge (a bucket, a rule, a schedule, a plan, a
binding) must, **in the same change**, add a row for it to the cost table in
[the deploy guide](hosted-deploy.md), "What this costs", naming its pricing
page (with the day it was read), its free allowance, its billing unit and how
usage is rounded. If you cannot name those four, the step is not ready to be
written. (On Dec 6 a step here told the owner to add a storage rule that the
cost table next door already showed had no free allowance: US$9.90.)

Service by service, with the free plans' limits this app may meet: [the
deploy guide](hosted-deploy.md), "What this costs". In short: nothing at this
store's size, unless the Workers Free plan's 10 ms of processing per request
stops sign-in or the nightly copy; then the Workers Paid plan, US$5 a month.
Also: the database plan in use has no automatic backups (hence the nightly
copy), and file storage is charged by how much is kept (a nightly copy of the
store's records today is about 4 MB; receipt photos are a few MB each).

## 8. What is still not built for hosting

- ~~The workflow that deploys to a staging address and runs the migrations
  first (card P2-10).~~ Built: [the deploy guide](hosted-deploy.md).
- ~~The weekly request that keeps a free database project awake (P2-10).~~
  Built: the Worker's daily schedule queries the database every day (no
  GitHub schedule: those only run from the default branch).
- ~~The production deploy workflow (card K2).~~ Built:
  `.github/workflows/ops-production-deploy.yml`, main only, in the GitHub
  environment `production`, with its own `OPS_PROD_…` secrets ([the deploy
  guide](hosted-deploy.md), "Production"). Still yours before its first run, in
  that guide's order: the production Hyperdrive config (its id committed in
  `ops/wrangler.toml`), the Worker `storeops-ops` with its own `PIN_PEPPER`,
  room for one more schedule (each Worker has one since card K3; the Free plan
  allows 5 for the whole account), the GitHub environment and its secrets, and
  the pause variable `OPS_STAGING_DEPLOY` = `off`. **All but the last were done
  by the owner on Dec 10** and tried by one production run on purpose: it
  passed its settings, the tests and the `PIN_PEPPER` check, and stopped where
  it should, at the environment check, because the database says staging.
- ~~A way to tell the databases apart (card K2).~~ Built: every database says
  which it is (staging, production or local, ADR-0045); the workflows, the
  seed and the Worker's schedules check it before acting.
- The switch itself, the runbook (card P4-05).
- A limit on how often the public pages can be asked for.
- The readable Google Sheet copy each night (card P4-06b), if still wanted.
