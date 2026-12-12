---
name: verify
description: Run the Operations app (ops/) locally against a throwaway database and the fake till, and drive a change in Chromium at phone size. Use to see a change working, not to run tests.
---

# Verify a change in the running Operations app

`npm run dev` (wrangler) can't reach a till: the till address is fixed to the till's real hosts. This
harness runs the Worker's own entry (`ops/src/index.ts`) in Node over HTTP instead, with only
Cloudflare's runtime replaced:

- a throwaway database (`ops/test/helpers/db.ts`), four invented people, PINs 1111 (admin Ada Quill),
  2222 (manager), 3333 (Cleo, employee), 4444 (Dara, vape employee, matched to the fake till's Maya);
- static files from `ops/public`; the fake till (`ops/src/till/fake.ts`) answers the till's address;
  requests to Meta (WhatsApp) are captured, never sent; any other host is refused;
- `/__ctl/sql`, `/__ctl/till`, `/__ctl/tilldata`, `/__ctl/meta`, `/__ctl/cron` (the nightly job) to
  set up and read state. Local only.

## Start

```sh
pg_ctlcluster 16 rev2 start                     # the test cluster (127.0.0.1:54372)
cd ops && npm run -s build:ui
S=<scratchpad>/verify && mkdir -p $S && cp ../.claude/skills/verify/{server.ts,drive.js} $S/
npx esbuild $S/server.ts --bundle --platform=node --format=esm --target=node22 --outfile=$S/server.mjs \
  --external:pg-native --banner:js="import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);"
OPS_DB_SUPERUSER_URL=postgres://tester:tester-pw@127.0.0.1:54372/postgres node $S/server.mjs   # background
curl -s http://127.0.0.1:8791/health             # {"db":"ok"}
```

Bundle first: the Worker imports JSON without an import attribute, which plain Node refuses.
Drive with `drive.js` (`require('./drive')`: `signIn`, `rpc`, `login`, `ctl`, `shot`). Stop the
server by its own path (`pkill -f "$S/server.mjs"`).

## Gotchas

- The nightly job (`/__ctl/cron`) refuses an unmarked database: insert
  `('local', now(), 'unknown', 'local-migrate')` into `ops.environment` first. It logs
  `backup.failed` (no bucket) and still runs the delivery wipe.
- Times typed on the page use the browser's clock: give the context `timezoneId: 'America/Toronto'`.
- WhatsApp sends only with `notifier_enabled` = `true`.
- The fake till's "today" is the day the server started.
- Closing a sheet with typed values asks "discard?": reload instead.
