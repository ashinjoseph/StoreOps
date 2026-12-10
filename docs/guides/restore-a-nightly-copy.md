# Restore a nightly copy into an empty local database

The Operations app writes a copy of every table to a bucket every night
([backups](../components/backups.md)). This guide is how you **try one**: you
download a copy's folder to your own computer, load it into an empty database
there, and a tool tells you whether every table came back. Nothing here touches
the live app or its database, and you can repeat it as often as you like. Do it
once before the switch to the new app (card P4-14), and again from time to
time: a backup nobody has restored is a hope, not a backup.

It takes about 15 minutes. You need Docker, Node 22 and this repository (the
same as the [dry run](cutover-dry-run.md)), and a Cloudflare login that can read
the `storeops-backups` bucket.

## What is private

| What | Holds | Share it? |
|---|---|---|
| The downloaded folder (`copy/`) | Everything: pay, takings, hashes of PINs | No. Keep it outside the repository and outside OneDrive or any synced folder; delete it when done |
| The tool's output (the lines it prints) | Table names, row counts, money totals | Yes, with care: it has totals of takings and pay, but no names and no row |

Work in a folder outside the repository, for example `~/storeops-restore`. The
steps call it `$RUN`.

### On Windows (Command Prompt)

The commands below are written for a bash terminal. In Command Prompt the `npm`
commands are the same; these differ:

| bash | Command Prompt |
|---|---|
| `export NAME="value"` | `set NAME=value` (no quotes: they would become part of the value) |
| `"$RUN/copy"` | `"%RUN%\copy"` |
| `cp a b` | `copy a b` |
| the `for` loop in step 2 | download the files in the Cloudflare dashboard instead (step 2, option A) |

Set the folder once with `set RUN=%USERPROFILE%\storeops-restore`. A `set` lasts
for that window only, so run every step in the same window.

## 1. Start an empty, freshly migrated local database

```sh
cp ops/.env.example ops/.env          # local-only passwords; fine as they are
npm --prefix ops ci
npm --prefix ops run db:reset         # a clean, fully migrated database
```

The restore refuses a database that holds any row (apart from the two rows the
migrations themselves insert: the main store and the two businesses), so start
from `db:reset` every time you repeat the run. It also refuses a database whose
newest migration is older than the copy's: use a checkout of the repository at
the version that made the copy, or newer.

## 2. Download one copy's folder

Pick the day in the bucket: the folders are `nightly/<Toronto day>/` (for example
`nightly/2026-11-27/`); a second copy the same day has a time after the day. **A
folder without `manifest.json` is an incomplete copy and cannot be restored:** use
another.

Download **the whole folder** into `$RUN/copy`, files and manifest, and nothing
else in it (the tool refuses a folder with an extra file).

**Option A: the Cloudflare dashboard.** R2, `storeops-backups`, open the folder,
and download each file (a store this size has about twenty). Put them all in
`$RUN/copy`.

**Option B: the command line** (bash; the file `manifest.json` lists the others):

```sh
DAY="nightly/2026-11-27"
mkdir -p "$RUN/copy" && cd "$RUN/copy"
npx wrangler r2 object get "storeops-backups/$DAY/manifest.json" --file manifest.json --remote
for f in $(node -e 'console.log(require("./manifest.json").files.map(f => f.file).join(" "))'); do
  npx wrangler r2 object get "storeops-backups/$DAY/$f" --file "$f" --remote
done
cd -
```

(`npx wrangler` needs a login to the Cloudflare account: `npx wrangler login`.)

## 3. Check it first (a dry run)

```sh
export OPS_DB_OWNER_URL="postgres://ops_owner:local-only-owner@127.0.0.1:54329/ops"
npm --prefix ops run restore:nightly -- "$RUN/copy" --dry-run
```

The tool uses the database's **owner** (or a superuser, in `OPS_DB_SUPERUSER_URL`),
not the app's role: a restore has to set the identity counters so that the next
new row continues after the restored ones, and the app's role may not do that.
A rehearsal is for a scratch database here, which `db:reset` marks **local**: it
needs no flag and no certificate. The tool refuses a database that says it is
**staging** or **production** unless the command names it, and one on another
computer unless it is given that database's certificate: that is the real
recovery, [below](#if-the-hosted-database-is-lost-a-real-recovery), never a
rehearsal. The old flag for another computer is not accepted.

A dry run does everything and then rolls back, so the database stays empty. It
prints, in order:

```
copy: nightly/2026-11-27, snapshot 2026-11-27T08:00:12.000Z, 24 tables, 2268 rows, newest migration 12
files: 17 files checked: every length and SHA-256 is the manifest's.
sales                    rows     360 of 360     ok
    cash_sales                          184888.63  copy 184888.63
    …
dry run: every table matches (22 tables, 2269 rows); everything was done and rolled back, nothing was kept.
```

For each table: the rows restored against the rows the copy says, and for each
money or whole-number column the total restored against the copy's. The last line
is the answer.

## 4. Restore for real (into the local database)

```sh
npm --prefix ops run restore:nightly -- "$RUN/copy"
```

The last line is the answer:

- **`every table matches: 22 tables, 2269 rows, restored and kept.`** Every file
  was checked, every table was loaded in one transaction, every table was read
  back out and compared (row count, money sums per month, and a SHA-256 of what
  the database now holds against the copy's), and the result was kept.
- **`NOT RESTORED: …`** lists what does not match (a table and what differs).
  Nothing was kept: the database is exactly as it was.

If the tool **refuses** before loading anything, it says why and that nothing
was written. The usual reasons:

| It says | What to do |
|---|---|
| `this folder has no manifest.json` | That copy never finished: use another day's |
| `the file X is missing` / `holds X, which the manifest does not list` | The download is incomplete or has an extra file: download the folder again, into an empty folder |
| `X has the right length but its SHA-256 is not the manifest's` | The file was changed or damaged: download it again; if it does, that copy is damaged |
| `this database is not empty (…)` | Start from step 1 (`db:reset`) |
| `newest migration is N, older than the copy's M` | Run `npm --prefix ops run db:migrate`, or use a newer checkout |
| `the database is on another computer and no CA certificate was given` | You pointed it at a hosted database: for a rehearsal, don't. Use the local one |
| `this database says it is production` (or `staging`) | You pointed it at the live (or staging) database: for a rehearsal, don't. Use the local one |

## 5. Look at it in the app (optional)

```sh
cp ops/.dev.vars.example ops/.dev.vars
npm --prefix ops run dev
```

Open the address it prints and sign in with your own name and PIN. You are looking
at the copy's records in the app on your own computer. **PINs only work if
`PIN_PEPPER` in `ops/.dev.vars` is the same as the Worker's real one**: the copy
holds the hashes of the PINs, made with that secret. With the local example value
nobody can sign in (a real PIN hash does not match), and you set a PIN with
`npm --prefix ops run pin:set -- <staff_id> <pin>` instead.

## 6. Clean up

Delete `$RUN` (it holds real pay and takings), and run `npm --prefix ops run db:down`
to stop the database.

## What a restore needs besides the copy

The copy is the tables. After losing the hosted setup you also need the receipt
files (from the `RECEIPTS` bucket), the Worker's secrets (above all `PIN_PEPPER`),
the Cloudflare configuration and the assistants' keys: the list is in
[what a full recovery needs](../components/backups.md#what-a-full-recovery-needs).

## What this rehearsal does not cover

- It tests the copy and the restore on your computer. Whether the hosted app makes
  its copy on time, inside its limits and through the connection pooler is the
  hosted rehearsal (card P2-10).
- It does not load a copy into a hosted database. That is the real recovery,
  below; its rules are tested against a database behind a TLS server made by the
  tests, never against the real provider.
- It cannot show that the copy is the *live* database at the time: it shows that
  the files are the copy the manifest describes and that they load.

## If the hosted database is lost: a real recovery

The hosted database's plan keeps **no backups of its own**: the app's nightly
copy is the backup ([ADR-0028](../adr/0028-the-app-makes-its-own-nightly-copy.md)).
This is for the day the production database is gone (the Supabase project
deleted, or its data wrecked beyond correcting in the app). It loads the newest
copy into a **new, empty hosted database**, with the same two guards as the
Sheet import on the morning of the switch: the connection is TLS with the
database's certificate checked, and the tool writes only to a database that
says it is **production** when the command says `--environment production`.

It is not for one wrong entry: that is corrected in the app.

**How long.** About an hour of your time, most of it steps 1 and 2. The restore
itself sends about 270 statements for a copy the size of the store's (about
10,300 rows in 34 tables, about 5 MB); at about 80 ms a statement that is about
20 to 30 seconds, plus the time to send 5 MB. Under a minute.

**What is lost.** Everything entered after the copy was made: the copies are
made at 03:00 Toronto time, so up to a day. Until step 6 the tills keep their
figures on paper.

### 1. A database to load into: empty, migrated, marked production

The restore needs a database with the three roles, every migration, no rows,
and the mark **production**. The production workflow makes all of that from an
empty database.

**If the Supabase project still exists** (its data is wrecked): empty it as in
[Try it with the fictional store](hosted-deploy.md#try-it-with-the-fictional-store),
item 7.2 (the six statements, in the project's SQL editor). `drop schema ops
cascade` destroys every table: if you want to keep the wrecked data to look at
later, make a new project instead (next paragraph).

**If the project itself is gone:**

1. Supabase: a **new project** on the Free plan, in the same region
   ([what it costs](hosted-deploy.md#what-this-costs)). Download its
   certificate (**Project Settings**, **Database**, **SSL Configuration**,
   **Download certificate**) and keep the file.
2. Its **SQL editor**: run `ops/contracts/roles.sql` with the three passwords
   in front of it, as the top of that file says (the owner, app and read
   passwords from your password manager; new ones are fine, if you then use
   them below).
3. GitHub, **Settings**, **Environments**, **production**: replace the secret
   `OPS_PROD_DB_OWNER_URL` with the new project's **Session pooler** address
   (user `ops_owner.<project ref>`, the owner password; made as in
   [Step 2](hosted-deploy.md#step-2-the-migration-secret-and-the-certificate-in-github)),
   and the variable `OPS_PROD_DB_CA_CERT` with the new certificate's text.
4. Cloudflare, **Hyperdrive**: **edit the existing production configuration**
   (the one whose id is in `ops/wrangler.toml`) to the new project's host, user
   `ops_app` and the app password, caching still off. Its id stays the same,
   so nothing is committed. (A new configuration also works, but its id must
   then be committed to `main` in place of the old one.)

**Then, either way:** GitHub, **Actions**, **Operations app to production**,
**Run workflow** on `main`. It migrates the empty database, marks it
**production** (one line in its summary) and deploys. Its health gate needs no
sign-in. **Go straight on to step 3**: the restore refuses a database that
holds any row, and one sign-in attempt (even a wrong PIN) or the 03:00 copy
writes one. If it refuses for that reason (`this database is not empty
(audit_log, login_failures …)`), empty it again and re-run the workflow.

### 2. Which copy, and downloading it

Take **the newest folder in `storeops-backups` that has a `manifest.json`**:
`nightly/<Toronto day>/`, or `nightly/<day>-<time>/` for a copy made with
"Make a copy now". A folder without `manifest.json` is a copy that never
finished: take the one before. Download the whole folder, and nothing else,
into a new, empty folder outside the repository (it holds everyone's pay and
PIN hashes).

**bash:**

```sh
RUN="$HOME/storeops-recovery"
DAY="nightly/2026-12-09"
mkdir -p "$RUN/copy" && cd "$RUN/copy"
npx wrangler r2 object get "storeops-backups/$DAY/manifest.json" --file manifest.json --remote
for f in $(node -e 'console.log(require("./manifest.json").files.map(f => f.file).join(" "))'); do
  npx wrangler r2 object get "storeops-backups/$DAY/$f" --file "$f" --remote
done
cd -
```

**Command Prompt** (every line in the same window; the list of files goes next
to the folder, not in it, because the tool refuses a file the manifest does not
list):

```bat
set RUN=%USERPROFILE%\storeops-recovery
set DAY=nightly/2026-12-09
mkdir "%RUN%\copy"
pushd "%RUN%\copy"
call npx wrangler r2 object get "storeops-backups/%DAY%/manifest.json" --file manifest.json --remote
node -p "require('./manifest.json').files.map(f => f.file).join('\n')" > "%RUN%\files.txt"
for /f "usebackq delims=" %f in ("%RUN%\files.txt") do call npx wrangler r2 object get "storeops-backups/%DAY%/%f" --file "%f" --remote
popd
```

Or download each file in the Cloudflare dashboard (R2, `storeops-backups`, the
folder), as in [step 2](#2-download-one-copys-folder) above. `npx wrangler`
needs a login to the Cloudflare account (`npx wrangler login`).

### 3. Restore it

From the repository folder, with the **owner's** address: the new project's
Session pooler string, user `ops_owner.<project ref>`, the owner password (the
same string as `OPS_PROD_DB_OWNER_URL`). Not `ops_app`: the restore sets where
the numbering of new rows continues and turns the staff change log's trigger
off while it loads, which only the owner may do; the tool refuses any other
login in words. No grant is changed.

**bash:**

```sh
export OPS_DB_CA_CERT_FILE="$HOME/Downloads/<the downloaded certificate file>"
export OPS_DB_OWNER_URL='postgresql://ops_owner.<project ref>:<owner password>@aws-0-<region>.pooler.supabase.com:5432/postgres'
npm --prefix ops run restore:nightly -- "$RUN/copy" --environment production --dry-run
npm --prefix ops run restore:nightly -- "$RUN/copy" --environment production
```

**Command Prompt:**

```bat
set OPS_DB_CA_CERT_FILE=%USERPROFILE%\Downloads\<the downloaded certificate file>
set OPS_DB_OWNER_URL=postgresql://ops_owner.<project ref>:<owner password>@aws-0-<region>.pooler.supabase.com:5432/postgres
npm --prefix ops run restore:nightly -- "%RUN%\copy" --environment production --dry-run
npm --prefix ops run restore:nightly -- "%RUN%\copy" --environment production
```

(If a password holds any of `& | < > ^`, write the `set` as
`set "OPS_DB_OWNER_URL=postgresql://..."`.)

It prints, in order: the copy and its files checked; then
**`this database says it is: production`** (if it says anything else, or
nothing, stop: the address is the wrong database); one line per table; a line
about `PIN_PEPPER`; and last, the answer.

**`every table matches: 34 tables, 10287 rows, restored and kept.`** (your
numbers) means every file was checked against the manifest before the first row
was written, every table was loaded in one transaction, and every table was
then read back out of the hosted database and compared with the copy: its row
count, its money and whole-number sums per month, and a SHA-256 of what the
database now holds against the copy's. Only then was it kept. `NOT RESTORED: …`
means something differed and nothing was kept: the database is as empty as
before; keep the lines it printed (they hold totals, no names). A refusal before
loading says why and that nothing was written; the
[table above](#4-restore-for-real-into-the-local-database) and the
[import's table](hosted-deploy.md#running-the-import-and-the-check-against-the-hosted-database)
say what each means.

### 4. PIN_PEPPER

The copy holds the PINs' hashes, made with the production Worker's
`PIN_PEPPER`. The tool cannot check it (its last lines say so). Nobody can sign
in until the Worker has **the same value**:

- the Worker `storeops-ops` still exists: it still has it; nothing to do;
- the Worker or the Cloudflare account was lost too: set it again from your
  password manager (*StoreOps production PIN_PEPPER*), as in
  [Your one-time steps for production](hosted-deploy.md#your-one-time-steps-for-production-in-order), step 2;
- the value is lost: every PIN must be set again
  (`npm --prefix ops run pin:set -- <staff_id> <pin> --environment production`,
  with `OPS_DB_APP_URL` and the certificate as for the import).

### 5. What is not in the copy, and where it comes from

| Not in the copy | After the restore, or where it comes from |
|---|---|
| The receipt files (photos, PDFs) | Untouched: they are in their own locked bucket (`storeops-receipts`), and the copy holds their records, so the app finds them. A receipt sent after the copy has its file in the bucket but no record: send it again |
| The Worker's secrets (`PIN_PEPPER`, `WHATSAPP_API_TOKEN`, `CLOVER_CSTORE_TOKEN`, `CLOVER_VAPE_TOKEN`, `TILL_API_KEY`) | Never in the database: still on the Worker, or set again from their providers and your password manager |
| Assistants' keys | Their hashes are in the copy: the keys keep working |
| Sign-ins (`sessions`), trusted phones (`device_tokens`) | Empty: everyone signs in again with their PIN, and each phone asks for it once more |
| Wrong-PIN counts and held-back sign-ins (`login_failures`, `signin_refusals`), one-time passes and upload tickets (`signin_passes`, `receipt_upload_tickets`) | Empty: nobody is locked out; a pass or an upload started before the loss is started again |
| The record of assistant calls (`assistant_calls`) | Empty: it starts again as assistants call |
| Which environment it is (`environment`), the migrations' record (`schema_migrations`) | The new database's own, from the workflow (production) |

The staff change log is in the copy and comes back exactly: the restore adds
no row to it, so the Audit log screen's count of changes made outside the app
is the copy's, not one more.

### 6. After it

1. Sign in yourself; check the **Settings** line and one recent day.
2. **Make a copy now** (More, Settings): the first copy of the new database.
3. **Find what was lost**: everything after the copy's time. Each till close
   sent its WhatsApp message with the day's figures, and each till keeps its
   own day reports (Clover). Enter the missing days again in the app, as you
   would a day kept on paper (a missed shift, a payment, a handover).
4. Delete the folder `RUN` names: it holds everyone's pay and PIN hashes.
