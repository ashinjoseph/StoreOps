# 0045. The database says which environment it is, and the Worker checks it before acting

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [backups](../components/backups.md), [commissions](../components/commissions.md), [app shell and auth](../components/app-shell-and-auth.md)

## Context

There is one hosted database. Until the switch it is staging and holds the
fictional store; at the switch (card P4-05) it is emptied, the real data is
imported into it, and it becomes production. The owner decided on Dec 10 that
staging then lives on the owner's own computer (local Docker,
[the dry-run guide](../guides/cutover-dry-run.md), section 7), and hosted
staging is paused. So for a while after the switch the staging Worker's
settings and the staging workflow's secrets can still point at what is now the
production database.

What can go wrong from there: the staging workflow migrates, seeds the
fictional store into, or deploys over production; the staging Worker's
schedules run a second Monday commission run and copy real pay and takings into
the *staging* bucket every night; the production workflow deploys over a
database holding invented people; production is deployed from another branch,
or without `PIN_PEPPER`. And a lesson from Dec 10: a schedule written `* * 1`
passed every test and never ran on the host, because Cloudflare counts 1 as
Sunday. Tests here cannot see what the host does with a setting; the hosted
settings are now checked against the host's own pages
([the deploy guide](../guides/hosted-deploy.md), "Every hosted setting").

## Decision

**The database carries one fact, which environment it is, and every tool and
every scheduled job compares it with its own before it acts.**

- **The mark:** one row of `ops.environment` (migration 0026): `staging`,
  `production` or `local`, when, by which commit, by what. Only `ops_owner`
  writes it; `ops_app` may only read it (a test reads the grants). No row is
  "unmarked".
- **Who marks:** the first workflow that migrates a database marks it as that
  workflow's environment (`ops/tools/environment.ts migrate`), with one line in
  the run's summary; the local migrate command (`npm --prefix ops run
  db:migrate`) marks a database **on this computer** `local`, and never marks
  anything else. A marked database is never re-marked by a workflow. Changing
  it is the owner's own command, `npm --prefix ops run environment:set --
  --from <now> --to <new>`, which refuses unless told the current value and
  writes an audit row (so it is done **after** a Sheet import, which needs an
  empty audit log).
- **The workflows:** the staging workflow and the seed stop before touching
  anything when the database says `production` (or `local`), in one sentence
  that names the secret pointing at the wrong database. The production workflow
  stops when it says `staging` or `local`, or when the audit log holds the
  fictional store's row `staging.seeded`. An unmarked database is accepted and
  marked after the migrations.
- **The Worker's own word** is the plain variable `OPS_ENVIRONMENT`.
  `ops/wrangler.toml`'s top level says `local` (it is what `wrangler dev` runs
  on a computer) and `[env.staging.vars]` says `staging`. The production Worker
  is the same top level deployed by **one** step of the production workflow
  with `--var OPS_ENVIRONMENT:production` (Cloudflare: a `--var` wins over
  `[vars]`). Nothing local can ever say production; a production deploy
  without the flag says local, its database contradicts it, and the gate fails.
- **Before any scheduled job** the Worker reads the mark (one statement per
  firing): unless the two say the same, it does nothing at all (no copy, no
  Monday run, no keep-awake read) and logs one line. An unmarked database, a
  Worker with no word, and a database it cannot read are all "do nothing".
- **`/health`** (one more statement, on the same connection) is 503
  `wrong_environment`, in words, when the two disagree; healthy over an
  unmarked database, exactly as before; when they agree its body says
  `environment`, which the staging workflow's sign-in check reads before it
  sends anything. **No RPC pays anything** (the round-trip test pins it).
- **The page:** a staging Worker serves `<html data-ops-env="staging">`, a
  local one `data-ops-env="local"`; the page's CSS (under `html.ops-app`) draws
  one thin line at the top of every screen: *Staging: nothing here is kept*, or
  *Local copy: not the live app* (a local copy may hold a real import, so it
  never says "invented"). Production and Apps Script never get the attribute.
- **Copies:** the nightly copy leaves the mark out, so a copy restored into a
  scratch or local database never comes up claiming to be production; the
  database it is restored into keeps, or gets, its own mark. The Sheet import
  never loads it and does not ask it to be empty; the Sheet-against-database
  check lists it as an Operations-only table.
- **The production workflow** runs on main only (trigger, job condition and
  preflight), in the GitHub environment `production` (where the owner can
  require their own approval), with its own secrets (`OPS_PROD_…`, none of
  staging's names), one run at a time and never cancelled. It refuses while the
  production Hyperdrive id committed in `ops/wrangler.toml` is the placeholder
  (or the staging one), and checks `PIN_PEPPER` on `storeops-ops` by name.
  Each workflow can be paused by a repository variable (`OPS_STAGING_DEPLOY`,
  `OPS_PROD_DEPLOY` = `off`): a paused run is green and says so in one line.

## Consequences

- ✅ A secret pointing at the wrong database stops a workflow before it touches
  anything, and says which secret. A staging Worker left pointing at the
  production database runs no job and reports itself unhealthy.
- ✅ Local use needs no new step: `db:reset` / `db:migrate` marks the local
  database `local`, and `npm run dev` says `local` by itself.
- ⚠️ Every scheduled firing now opens one connection, including the firing that
  used to open none (the nightly cron's off-hour twin): that read is also what
  keeps a free database awake.
- ⚠️ A database migrated by the test helpers (or by `migrate()` directly) is
  unmarked, so no scheduled job runs over it; tests that fire schedules mark
  their database first.
- ⚠️ The owner's `environment:set` writes an audit row; the Sheet import
  refuses a database whose audit log holds a row. Change the mark after the
  import, never before.
- ⚠️ The production Worker's word is a deploy flag, not a line of
  `wrangler.toml`: a test pins that the one deploy step carries it and that
  nothing else says production.

## Alternatives considered

- **A row in `ops.config`:** the app role can update `config` (Settings
  writes it), and the Sheet import loads `config`; the mark must be out of the
  app's reach and out of the import.
- **The fictional store's audit row alone (`staging.seeded`):** it says what
  was loaded, not what the database is; an emptied staging database has none,
  and production needs a positive "this is production".
- **`[env.production]` in `wrangler.toml`:** a new Worker name
  (`storeops-ops-production`) or a repeated name, every binding repeated, and
  the top level still a deployable production-looking Worker for `wrangler dev`.
- **Check the mark in every RPC:** a statement on every call (the round-trip
  budget is pinned); sign-in and the app's own calls are protected by the
  Worker's database link, which `/health` checks at every deploy.
- **Treat an unmarked database as healthy for scheduled jobs too:** a deployed
  Worker over a database nobody pointed it at on purpose would then run the
  Monday commission run; a workflow always marks before it deploys, so refusing
  costs nothing on the hosted path.
