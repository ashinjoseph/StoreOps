# ops/ — the Operations app

The new StoreOps server: a Cloudflare Worker in TypeScript over Postgres,
built beside the Apps Script app in `src/`. Not live yet.

Run it locally, from `ops/` (after `npm ci`):

1. `cp .env.example .env` then `npm run db:up` (Docker Postgres on 127.0.0.1:54329)
2. `npm run db:migrate`
3. `cp .dev.vars.example .dev.vars` (fake local values; git ignores it)
4. Add a person to sign in as, then give them a PIN:
   `npm run db:psql`, `insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S1', 'Asha Example', true, 'manager', 'cstore,vape');`
   then `npm run -s pin:set -- S1 4821` (a database not on this computer only over TLS with its CA, and one that says staging or production only with `--environment`: card K4)
5. `npm run dev`, then open http://localhost:8787 and sign in as "Asha Example"

`npm run build:ui` builds the page from `../src/Index.html` (`dev` does it for
you). `npm run typecheck` and `npm test` (needs `OPS_DB_SUPERUSER_URL`, see
`.env.example`) check the code. `GET /health` reports the database as `ok` or `down`.

`GET /health` also answers 503, with the reason, when the database link signs in
as anything but the app's own role (a superuser, the schema's owner, or a role
that cannot write).

Hosted, it runs as the staging Worker `storeops-ops-staging` (`wrangler.toml`,
`[env.staging]`), deployed only by `.github/workflows/ops-staging-deploy.yml` on a
push to the working branch: checks, the two staging buckets, `npm run db:migrate`
as `ops_owner` (with `OPS_DB_CA_CERT` the connection verifies the server's
certificate; a local database without it connects as before), then
`npx wrangler deploy --env staging` and a `/health` gate; then, when the owner
sets the repository variable `OPS_STAGING_SEED` to `fictional`, `tools/seed-staging.ts`
loads the fictional store into the empty staging database and `tools/staging.ts signin`
signs in once (card P2-10b; not an npm script on purpose). The top level of
`wrangler.toml` is production and keeps a placeholder database on purpose: never
deploy without `--env staging`. Steps and costs:
[docs/guides/hosted-deploy.md](../docs/guides/hosted-deploy.md).
`npx wrangler deploy --dry-run --env staging --outdir <dir>` shows the bindings
without an account.

`contracts/` is frozen: never edit or move anything in it.
