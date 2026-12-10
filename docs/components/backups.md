# Backups: the nightly copy and the restore

> Every night the app writes every table to dated files in its own bucket, and
> a tool on the owner's computer can load any of those copies into an empty
> database and prove that every table came back.

<!-- No screenshot: the line lives on the Settings screen of the Operations app (ADR-0023),
     and the docs runtime (scripts/docs/runtime.js) runs the Apps Script server, which has
     no rpcGetSettings. Nothing in scripts/docs/screens.js can render it. -->

## What it does

The Sheet's version history was the safety net: "go back to how things were
yesterday". The Operations app's hosted database has **no automatic backups**,
so the app makes its own:

- **Every night at 03:00 Toronto time** the app writes a copy of every table to
  the `BACKUPS` bucket, in a folder named for the Toronto day
  (`nightly/2026-11-27/`). Nobody has to do anything.
- **"Make a copy now"** on **More → Settings** (admins only) does the same
  thing at once, for example before something risky. A second copy the same
  day goes to a new folder (`nightly/2026-11-27-151530/`); nothing is
  overwritten.
- **One line at the top of Settings** says how the copies are going (below).
  No message is sent anywhere: a warning is a line on a screen an admin looks
  at.
- **A restore tool** (`npm --prefix ops run restore:nightly -- <folder>`) loads a
  copy into an empty database, checks it, and ends with one line saying
  whether every table matches: on the owner's computer for a rehearsal, or,
  the day the hosted database is lost, into a new hosted one (card K5). The
  step-by-step guide is
  [restore a nightly copy](../guides/restore-a-nightly-copy.md), with
  [the real recovery](../guides/restore-a-nightly-copy.md#if-the-hosted-database-is-lost-a-real-recovery)
  at its end.

### The line on Settings

| It says | It means | Colour |
|---|---|---|
| `Last copy: 2026-11-27 03:00:12, 24 tables, 2268 rows` | The newest run was good and is less than 36 hours old. The time is Toronto time. | green |
| `Last copy: no copy yet. …` | No copy has been made and none has failed. Normal until the first night; press the button. | amber, with a warning sign |
| `The newest good copy is more than 36 hours old (…)` | A night was missed. Press "Make a copy now" and look at the [audit log](audit-log.md) for `backup.failed`. | amber |
| `The last copy failed on …: <reason>. The newest good copy is from …` | The newest run failed (a good one after it clears this). The reason names what failed, never a row. | amber |

36 hours: a nightly copy is never more than about a day old; a day and a half
means a night was missed.

## How it works

```mermaid
sequenceDiagram
    participant C as Cron 07,08,13,14 UTC (the 03:00 one)<br/>or "Make a copy now"
    participant N as backup/nightly.ts
    participant P as Postgres
    participant R as R2 BACKUPS
    C->>N: due? (03:00 in Toronto) / admin
    N->>P: begin; set transaction repeatable read, read only; try the advisory lock
    loop each table, from the catalogue
        N->>P: declare cursor … order by seq / primary key; fetch 200 at a time
        N->>R: put <table>.NNNN.ndjson (a part: ≤ 5,000 rows or ~2 MB)
    end
    N->>R: put manifest.json (LAST)
    N->>P: commit
    N->>P: begin; insert one audit row (backup.nightly); commit
```

**One consistent picture.** The whole copy is read inside a single read-only,
repeatable-read transaction, so every table is as of the same instant, however
long the copy takes and whatever the store commits meanwhile (a till close that
lands in the middle is in the copy completely or not at all; a test pins it).
It takes no lock that blocks the store; the one advisory lock it takes is a
private key that makes copies run one at a time (a second request while one
runs is refused: "A copy is already being made…").

**Every table, found at run time.** The tables are read from the catalogue, so
a table a later migration adds is copied with no change to the code. The
exceptions are a short list in `ops/src/backup/snapshot.ts`, each with its
reason:

| Not copied | Why |
|---|---|
| `sessions` | Live sign-ins last hours; a restored copy would revive sign-ins nobody means to keep. People sign in again with their PIN. |
| `login_failures` | Counts of recent wrong PINs; a restore starts with nobody locked out. |
| `receipt_upload_tickets` | One-time tickets for an assistant's upload that last minutes. |
| `assistant_calls` | The record of assistant calls (no arguments, no answers): large, and it starts again as assistants call. |
| `device_tokens` | The phones people signed in on (card R1). A restore makes every phone a new phone again, which means one PIN entry each; reviving them could re-trust a phone the owner had meant to drop. |
| `signin_refusals` | Counts of refused sign-ins of the last day (card R1); a restore starts with no address or phone held back. |
| `signin_passes` | One-time passes to sign in that last 15 minutes (card R1). |
| `environment` | Which environment the database is (card K2). A restored database keeps its own mark, so a copy loaded into a scratch database never comes up claiming to be production. |
| `schema_migrations` | The migration tool's own bookkeeping. A restore needs a database that tool has just made (it keeps its own rows); the manifest records the newest migration instead, and the restore refuses a database whose newest migration is older. |

Everything else is copied, **including the hashes of PINs (`staff.pin_hash`)
and of assistants' keys (`assistant_keys.key_hash`)**: a restore must let
people sign in again, and a hash is not the secret. A test fails if a table
exists that is neither copied nor on this list, and if a copied table has a
foreign key to an excluded one (a restore of that copy could not load).

**Receipt originals are not in the copy.** The photos and PDFs live in their
own bucket (`RECEIPTS`, under a retention lock,
[ADR-0026](../adr/0026-receipt-originals-are-kept-as-received.md)). The copy
holds their records (`receipt_originals`: the hash, the size, the key, who and
when), not the files.

### The format

One folder per copy, in the `BACKUPS` bucket:

```
nightly/2026-11-27/
  audit_log.0001.ndjson     one table, one part (more rows → .0002, .0003 …)
  sales.0001.ndjson
  staff.0001.ndjson
  …                         (a table with no rows has no file)
  manifest.json             written LAST
```

A **file** is newline-delimited JSON: one row per line, one JSON object per
row, the keys in the table's column order. Every value is exact:

| Column type | In a file |
|---|---|
| text | a JSON string (newlines, quotes, backslashes, tabs, U+2028 and U+2029 escaped, so it is always one line) |
| `numeric` (money, hours, rates) | a JSON **string**, as the database prints it: `"12.50"`, `"17.6000"`, `"-3.25"`. Never a number. |
| `bigint` (identity columns such as `seq`) | a JSON string of digits (a number past 2^53 would lose digits in JavaScript) |
| `integer` | a JSON number |
| `boolean` | `true` / `false` |
| `date` | `"2026-03-08"` |
| `timestamptz` | `"2026-03-08T05:00:00.000000Z"`: UTC, six decimals (the database's own precision) |
| `bytea` | `{"$hex":"0a0b…"}` |
| `json` / `jsonb` | the JSON value itself (a JSON `null`, or an object with the key `$json`, is wrapped as `{"$json":…}` so it can never be read as SQL NULL) |
| NULL | `null`: never `""`, never `"null"` (those are texts) |

Rows are in a stable order: `seq` where the table has one (the order rows were
written in), otherwise the primary key (text keys with the `C` collation, so the
order is the same on every server). A table with neither makes the copy fail
loudly instead of copying in an unstable order.

**Parts.** A large table is written in parts of at most **5,000 rows**, and a
part is closed at the first row end after it reaches **2 MB**. The bound exists
so that what the Worker holds in memory at once is one part, never a table: it
reads from a server-side cursor 200 rows at a time and writes each part to R2
as soon as it is full. A part is always written as a whole buffer, so its length
is known (R2 needs the length of anything that is not a string or buffer).

**The manifest** (`manifest.json`) is the last object written. A folder without
one is an incomplete copy, and the restore refuses it. It holds: the format
(`storeops-nightly-copy/1`), the folder, the Toronto business day, the instant
of the snapshot, the newest migration applied (number, name, checksum), the part
limits, the exceptions with their reasons, then **for each file** its table,
part number, row count, byte length and SHA-256, and **for each table** its
columns (name, type, kind), its row count and its totals: the row count, the
exact sum of every money and whole-number column (in cents, never as floating
point; pay rates left out, as the cutover leaves them out) and the same per month
in Toronto time. They are the cutover reconcile's own measures
(`ops/src/cutover/compare.ts`), so the restore compares like with like.

The manifest holds money sums: it is as private as the files.

### Never deleted, never overwritten

The storage interface (`ops/src/backup/storage.ts`) has `put` (a new key only:
R2 is asked to refuse a key that exists) and `anyUnder`. There is no delete, no
overwrite and no read. A test fails if the word "delete" appears under
`ops/src/backup/`. A folder that already holds anything is never written into
again: a second copy the same day goes to `nightly/<day>-<HHmmss>`, and a copy
that failed part-way leaves its folder (files, no manifest) where it is.

**Keeping only 90 days is a lifecycle rule on the bucket, not code in the
app.** The app only ever adds. Where the bucket is made, add a rule that
deletes objects 90 days after they are written (below). The copies go to their
own bucket so that the receipts bucket's permanent retention and this one's 90
days never meet.

### When it runs

`wrangler.toml` schedules the Worker with ONE expression, `0 7,8,13,14 * * *`
(UTC; card K3, `ops/src/schedule.ts`). Toronto is UTC−4 in summer and UTC−5 in
winter, so **03:00 in Toronto is 07:00 UTC in summer time and 08:00 UTC in winter
time** (and the Monday commission run's 09:00 is 13:00 or 14:00). All four fire
every day and the handler makes the copy only at the one that is 03:00 in
Toronto. Exactly one of the four is 03:00 every day of the year: on
the spring clock-change day (the second Sunday of March, 02:00 jumps to 03:00)
07:00Z is 03:00 EDT; on the autumn day (the first Sunday of November, 02:00 repeats)
08:00Z is 03:00 EST; 03:00 is never skipped or repeated. A test walks every firing
of every day of 2026 and 2027. A firing that is neither the copy nor the Monday run
makes one small read instead (`select now()`), the **keep-awake** (card P2-10): so every daily firing
queries the database, whatever the state (copy due or not, no bucket, a bucket
that fails), and a free hosted project is never idle long enough to be paused.
`now()` because Hyperdrive never answers it from its cache. It never throws; a
failure is logged as `keep_awake.failed`. It stops only if the Worker is not
deployed ([the deploy guide](../guides/hosted-deploy.md)).

**How a firing is told apart (card K3).** From its scheduled time alone, on the
Toronto clock (`jobAt` in `ops/src/schedule.ts`): 03:00 there, any day, is the
copy; 09:00 on a Monday is the commission run; anything else is the keep-awake.
Never from the cron string Cloudflare hands the handler (it is read once, for the
environment guard's log line; a test fails if the handler reads it again). The two
jobs can never be due in one firing (an hour is not both 3 and 9; the two-year walk
finds none); if they ever were, the copy would win, which never throws. Each is an
independent job. The copy never throws out of the scheduled handler (a failure is
audited and logged, and the Settings line shows it), so it cannot stop the Monday
run; `runWeeklyCommissions` is unchanged.

### What it writes in the audit log

One row per run, `target_type = backup`:

| Action | When | Holds |
|---|---|---|
| `backup.nightly` | a good copy | the folder, tables, rows, bytes, files, seconds |
| `backup.failed` | a run that did not finish | what failed (`the bucket refused nightly/…/sales.0001.ndjson: Error (10001)`, `database error (…)`, `the Worker has no BACKUPS bucket bound…`), never a row's content |

The actor is `SYSTEM` for the cron and the admin's staff id for the button. A
request refused because a copy is already running is not a failure and writes
nothing.

## What the hosted setup must do

1. **Create the bucket:** `npx wrangler r2 bucket create storeops-backups`. The
   binding `BACKUPS` is declared in `ops/wrangler.toml`.
2. **Add the 90-day rule:** `npx wrangler r2 bucket lifecycle add storeops-backups keep-90-days --expire-days 90`
   (or in the dashboard: R2, `storeops-backups`, Settings, Object lifecycle
   rules). Without it the copies pile up (a few MB a night): nothing in the app
   removes them.
3. **Keep it private,** with no public address and no API token shared with
   anything that does not need it.
4. **Check the pooler.** The copy is one read transaction held open for the whole
   copy. The plan reaches Postgres through the connection pooler via Hyperdrive;
   the hosted rehearsal must show the transaction holds for the time a copy
   takes (see the open questions below), and that
   `idle_in_transaction_session_timeout` on the database is longer than the
   gap between one table's last read and the next table's first (a few
   seconds).
5. **Run it once and restore it,** as the guide says, before the switch.

## What a full recovery needs

The copy is the **tables**. A full recovery after losing the hosted setup also
needs, from their own places:

| Needs | From | Why |
|---|---|---|
| **The receipt files** (photos, PDFs) | the `RECEIPTS` bucket (under its retention lock) | the copy holds their records, not the files |
| **`PIN_PEPPER`** | wherever the owner keeps the Worker's secrets | the PIN hashes in `staff` are made with it; without the same value nobody can sign in, and every PIN must be set again |
| **The other secrets** (`WHATSAPP_API_TOKEN`, `CLOVER_CSTORE_TOKEN`, `CLOVER_VAPE_TOKEN`, `TILL_API_KEY`) | their providers | they live only as Worker secrets, never in the database |
| **Assistants' keys** | the people who hold them | only a hash of each key is stored (copied), the key text is not; if a key is lost, make a new one |
| **The Cloudflare setup** (Worker, Hyperdrive config, both R2 bindings, the cron lines, the assets) | `ops/wrangler.toml` and the dashboard | none of it is in the database |
| **A migrated, empty database** | the repository: `ops/contracts/roles.sql`, then `npm --prefix ops run db:migrate` | the restore loads into one; the copy has no schema |
| **The app at the copy's version** (or newer) | the repository | the restore refuses a database whose migrations are older than the copy's |
| **Settings** | inside the copy (`config`) | nothing extra: they are a table |

**Loading a copy into a hosted database** (card K5) is what a real recovery
needs, and the tool does it under exactly the Sheet import's rules, with the
same helpers (`ops/src/db/tls.ts`, `ops/src/db/tool-connect.ts`,
`ops/src/db/environment-owner.ts`): TLS with the database's certificate checked
against the CA the owner gives (`OPS_DB_CA_CERT_FILE` or `OPS_DB_CA_CERT`;
none: refused before anything is sent), the Session pooler, the line
`this database says it is: …` before anything is written, and
`--environment production` (or `staging`) required and equal to the mark; an
unmarked database elsewhere is refused (the production workflow marks it
first). Everything else holds as on the owner's computer: every table it loads
is empty, the migrations are at least the copy's, every file is checked before
the first row is written, one transaction, every table compared afterwards and
kept only if all match. It signs in as **`ops_owner`**, the role the owner
already has there (the production workflow migrates as it): only the owner may
set where the identity numbering continues and turn the staff change log's
trigger off while the copy loads, and no grant is widened for it; another login
is refused in words. Its last lines say that it cannot check `PIN_PEPPER`. On
the owner's computer the rehearsal's commands and output are unchanged. The old
flag (`--yes-load-into-a-database-that-is-not-on-this-computer`, refused since
card K4) stays refused, and its sentence says what to give instead. The steps:
[if the hosted database is lost](../guides/restore-a-nightly-copy.md#if-the-hosted-database-is-lost-a-real-recovery).

## Size and time

On the fictional fixture (22 tables copied, 2,269 rows, about 120 days of two
tills) a copy is **about 0.9 MB in 17 files**, and takes **about 0.1 s** against
a local database. The first rehearsal loaded about 10,000 rows, most of them
audit log: that is about **4 MB** at the same shape. Adding 100,000 synthetic audit
rows to the fixture makes a copy of **about 35 MB in 37 files**, taking about 1 s
of wall time and about 1.1 s of CPU on a local database, with no part larger than
about 1.7 MB. R2 on a real network adds a round trip per put and per fetch: tens
of puts and a few hundred fetches for a store this size. These are measurements on
a laptop, not on a Worker.

**Open questions for the hosted rehearsal.** What a scheduled Worker may use is
stated here from Cloudflare's documentation as it was last read and was *not
verified in this repository*: a cron-triggered Worker may run for up to about 15
minutes of wall time with a CPU limit of 30 seconds by default (configurable up to
5 minutes with `limits.cpu_ms`), in 128 MB of memory, with a cap on subrequests per
invocation (R2 and database calls count). A copy of this store is far inside all of
them, but the rehearsal should confirm, with the real Hyperdrive and R2: the wall
time of a copy; that the repeatable-read transaction survives the pooler for that
long; that the subrequest count is under the plan's limit; and that "Make a copy
now" (which holds one HTTP request open for the whole copy) finishes inside a
request's limits.

## Rules it must not break

- **One consistent picture.** The copy is read in one read-only, repeatable-read
  transaction; no table is read in a transaction of its own. A test commits a till
  close in the middle and finds none of it in the files.
- **Every table, found at run time**, with exceptions only in the written list. A
  test compares the catalogue with the manifest and the list.
- **The manifest is written last.** A failure at any file leaves none; the restore
  refuses a folder without one.
- **Money is a string, never a float; NULL is `null`**, never `""` or `0`
  ([ADR-0004](../adr/0004-blank-is-not-zero.md)).
- **Never delete, never overwrite.** No delete in the storage interface or the
  folder; a folder with anything in it is never reused. Pruning is the bucket's
  lifecycle rule.
- **No row content in a log or an audit row.** A failure names a table, a key, a
  code; never a value.
- **A failed copy never stops another job.** The scheduled handler resolves; the
  Monday run is a separate firing.
- **A firing is told by its time on the Toronto clock, never by its cron string**
  (card K3). One expression per Worker, with no weekday field.
- **The restore leaves nothing half-done.** One transaction: a refusal, an error or
  a difference keeps nothing. It never contacts the bucket. A hosted database it
  reaches only over checked TLS, says which database it is before writing, and
  writes one that says staging or production only when `--environment` names it
  (card K5).
- **Roles from the session only.** "Make a copy now" is admin only
  ([ADR-0023](../adr/0023-the-operations-app-has-rpcs-and-screens-of-its-own.md)).

## Code map

| What | Where |
|---|---|
| The format, both ways (pure) | `ops/src/backup/encode.ts` |
| The table list, the exceptions, reading a table in parts | `ops/src/backup/snapshot.ts` |
| Per-table totals (the cutover's measures) | `ops/src/backup/totals.ts` |
| The bucket interface (put and anyUnder only) and an in-memory bucket for tests | `ops/src/backup/storage.ts` |
| The run: transaction, files, manifest, audit row; the 03:00 gate | `ops/src/backup/nightly.ts` |
| The Settings line (from the audit log) | `ops/src/backup/status.ts` |
| The restore (Node only) | `ops/src/backup/restore.ts`, `ops/tools/restore-nightly.ts` (`npm run restore:nightly`) |
| RPC `rpcRunBackupNow` (admin) | `ops/src/rpc/handlers/backup.ts`; `ops/contracts/rpc-ops.json` |
| `lastBackup` in `rpcGetSettings` | `ops/src/rpc/handlers/settings.ts` |
| The scheduled handler | `ops/src/index.ts` |
| What a firing is (the Toronto clock: copy, Monday run, keep-awake) | `ops/src/schedule.ts` (`jobAt`, `SCHEDULE`) |
| The schedule and the binding | `ops/wrangler.toml` (`[[r2_buckets]] BACKUPS`, `crons`: one expression) |
| UI: the line and "Make a copy now" | `src/Index.html`: `backupLineHTML_`, `runBackupNow_`, `renderSettingsTab` |

## Tests

| Suite | Holds down |
|---|---|
| `ops/test/backup-encode.test.ts` | the format as a table in both directions: money with trailing zeros, a 4-decimal rate, a negative, a very large numeric, NULL against `""` against the text `"null"`, newlines, quotes, backslashes, tabs, U+2028, a NUL-like escape, midnights of both clock-change days, a date, `bytea`, nested JSON, a boolean, a bigint past 2^53 |
| `ops/test/backup-copy.test.ts` | the round trip into a second database (every table equal value for value, the cutover reading equal, identity counters continue, a PIN signs in); one consistent picture; the table list; parts and the memory bound; the manifest written last, every length and SHA-256 recomputed independently, a failure at every file leaving none, a second run the same day in a new folder, no delete; that a copy only reads |
| `ops/test/backup-run.test.ts` | failures (the bucket refusing, the database dropping mid-read, the binding missing: audited with no row content, never thrown); the scheduled handler at each of the four hours and every day of two years; who may press the button; two at once; each state of `lastBackup` |
| `ops/test/backup-restore.test.ts` | the restore refusing (no manifest, a missing, a changed, a shorter and an extra file, a database with rows, an older migration, a database elsewhere with no CA, a mark not named by `--environment`) and leaving the database exactly as it was; a difference reported and nothing kept; a dry run; the tool's exit codes and last line |
| `ops/test/hosted-restore.test.ts` | card K5, against a real database behind a TLS front made in the test: a restore into a database elsewhere over checked TLS, the line first and the `PIN_PEPPER` warning last; each rule with "nothing written" checked table by table (no CA, another CA, unmarked elsewhere, production without the flag, the flag differing, rows, older migrations, a damaged file before any connection, a difference after loading, the app's login); `ops_owner` (not a superuser) enough and no grant changed; the round trip through the real router (restore, sign in, close a till, pay a shift, copy, restore into a third database, equal); the local rehearsal's output unchanged; the old purchase list's import under the same rule |
| `ops/test/schedule.test.ts` | card K3: every firing of every day of 2026 and 2027 through the one decision (365 copies and 52 runs a year, never two jobs in one firing, never a job at a wrong local hour); the handler never branches on `controller.cron`; what each firing sends (the guard's one statement, then the job's own); a failed copy never throws, a failed run always does; one invented week through the real handler |
| `ops/test/keep-awake.test.ts` | every daily firing (every hour of a summer and a winter day; a good bucket, none, a failing one) makes at least one query the database answers; the keep-awake read is never cached by Hyperdrive and never throws; the Worker's scheduled handler goes through it |
| `ops/test/settings.test.ts`, `ops/test/cron.test.ts` | `lastBackup` in `rpcGetSettings`; `wrangler.toml` names one expression per Worker, field by field (card K3) |
| `ops/test/environment-marker.test.ts` | card K2: no scheduled firing does anything unless the Worker and its database say the same environment (a staging Worker over the production database writes nothing to the bucket); the copy leaves `ops.environment` out |
| `tests/suites/ui-backups.js` | the line and the control on Settings: for an admin only, each state's words, a warning visibly a warning, the button's call, result and refusal, everything escaped |

## History

- **Nov 2026 (card P4-06a):** the nightly copy, "Make a copy now", the Settings
  line and the restore tool; [ADR-0028](../adr/0028-the-app-makes-its-own-nightly-copy.md).
  A second, readable copy in a Google Sheet is a later card.
- **Dec 2026 (card P2-10):** the firing that makes no copy reads the database
  once (the keep-awake for a free hosted project); the staging Worker writes to
  its own bucket, `storeops-backups-staging`.
- **Dec 10, 2026 (card K2):** every scheduled firing first reads which
  environment the database is (`ops.environment`) and does nothing, in one log
  line, unless it is the Worker's own (`OPS_ENVIRONMENT`): a staging Worker left
  pointing at the production database copies nothing into the staging bucket.
  The copy leaves the mark out, so a restored copy never claims to be
  production ([ADR-0045](../adr/0045-the-database-says-which-environment-it-is.md)).
- **Dec 10, 2026 (card K3):** one cron expression per Worker,
  `0 7,8,13,14 * * *`, instead of four (the Workers Free plan allows 5 cron
  triggers per account, and staging and production must both fit); the handler
  tells the copy, the Monday run and the keep-awake apart by the scheduled time
  on the Toronto clock, never by the cron string. The copy is still made once a
  night at 03:00 ([ADR-0028](../adr/0028-the-app-makes-its-own-nightly-copy.md), "Changed").
- **Dec 10, 2026 (card K5):** a real recovery. The restore loads a copy into a
  new hosted database under the Sheet import's rules (checked TLS, the line
  `this database says it is: …`, `--environment` equal to the mark), as
  `ops_owner`, with every check it already made; it warns that it cannot check
  `PIN_PEPPER`. The recovery written down, in order, in
  [the guide](../guides/restore-a-nightly-copy.md#if-the-hosted-database-is-lost-a-real-recovery)
  ([ADR-0028](../adr/0028-the-app-makes-its-own-nightly-copy.md), "Changed (Dec 10, card K5)").
