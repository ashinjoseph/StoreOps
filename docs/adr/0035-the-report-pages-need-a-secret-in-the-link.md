# 0035. The report pages need a secret in the link

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [public reports](../components/public-reports.md), [settings](../components/settings.md), [reconcile](../components/reconcile.md)

## Context

The two no-login pages, `/?v=recon` (who holds how much cash, the lotto pot,
whether each day added up) and `/?v=sales` (takings, up to 365 days), are opened
by owners and partners from a link in the WhatsApp close message
([ADR-0003](0003-public-pages-inline-their-data.md)). In the Apps Script app the
address is long and unguessable (`script.google.com/macros/s/<70 characters>/exec`),
which was all that kept them private. The Operations app serves them at its own
short, public address: on the staging address anyone who typed `/?v=sales&days=365`
got a year of takings with no sign-in (review of Dec 5, A4).

And `public_report_url`, imported from the Sheet, still pointed at the OLD app's
page, so the new app's close message would have linked there (A12).

The owner chose a secret in the link (Dec 5).

## Decision

- **The pages answer only `k=<secret>`.** The secret is 32 random bytes from the
  platform's cryptographic source, base64url (43 characters), kept in the
  `config` table as `public_report_secret`, a key of a new kind, **stored**: a
  secret the app makes itself. It is read only through `Config.storedSecret`;
  the settings readers refuse it; it is never listed, typed, returned or written
  to the audit log. `k` is compared with `sameSecret`, whose time depends only on
  the secret's length. No `k`, a wrong one, an old one, or no secret set: the
  same closed page, status 404, the same headers, no script, no data, no
  business name, and nothing to say whether a secret exists: *This report link is
  not valid any more. Ask the owner for the new one.* With no secret the pages
  are closed: **closed by default**.
- **One button makes the link.** **Make a new report link** on Settings
  (`rpcMakeReportLink`, admin only, after a confirm step saying the old link
  stops working at once) makes a new secret and sets `public_report_url` to this
  app's own sales link, built from the origin of the admin's request:
  `<origin>/?v=sales&k=<secret>`. It answers the two full links (recon and
  sales) once; the screen shows them once with a Copy button each. It is
  audited as `config.report_link`: who, when, and the link with its key hidden.
  `public_report_url` is shown and audited everywhere with `k=•••`, and a value
  with a `k` cannot be typed.
- **A message carries the link only while it is this app's.** The close and
  reconcile messages carry `public_report_url` only while its `k` is the current
  secret. Otherwise (the imported old address, a typed address, a link replaced
  since) the line is left out, and Settings warns *The report link in messages
  is not set for this app: press Make a new report link.* The link is only ever
  a line of the plain text (and so of the generic template's one parameter),
  never a template parameter of its own, so no template's parameter count
  changes ([ADR-0007](0007-message-shape-follows-the-template.md)).
- **The nightly copy keeps the secret** with the rest of the `config` table. A
  restore then keeps the links people already hold working; the copy already
  holds every figure the pages show and much more (pay, PIN hashes), and is
  kept in a private bucket. No call returns the copy's contents.
- **The window is unchanged**: recon 1 to 31 days, sales 1 to 365.

## Consequences

- ✅ Guessing the address gives nothing; a link that leaks can be stopped at
  once by pressing the button, and the old one dies with it.
- ✅ The app never sends a link to another app's page, or a dead one.
- ⚠️ Anyone the link is forwarded to can open it until a new one is made: it
  is a bearer link, by design (it is opened from a chat, with no sign-in).
- ⚠️ The link carries the secret in the query string. It is never sent onward
  (`referrer-policy: no-referrer`, no script, no outside requests), but it is in
  the chat, in the browser's history, and in the hosting provider's request log.
- ⚠️ After the switch the admin must press the button once (the cutover and
  hosted-setup guides say so); until then messages carry no link.
- ⚠️ The approved close templates' static **View sales dashboard** button is
  part of the template as Meta approved it, not of the send: it keeps pointing
  at the address it was approved with (the old app). Pointing it at this app
  means approving the template again; a static URL would bake the secret into
  the template, and a dynamic one adds a button parameter. That is the owner's
  call.
- ⚠️ A link that travels in a chat still opens 365 days of takings. Whether the
  sales window should be shorter for the link is a question for the owner.

## Alternatives considered

- **Sign in to see the pages:** the link is opened from a chat by owners and
  partners, some of whom have no PIN and should not need one; a sign-in page on
  a phone between the message and the figures is what the pages exist to avoid.
- **Leave them open:** a year of takings and who holds the cash, to anyone who
  guesses a short address.
- **A link per person:** knows who opened it and can stop one person's link,
  but it needs a list of people, a screen to manage it, and a message per person;
  the close message goes to one group. One link, replaced in one press, is
  enough for now.
- **The secret as a Worker binding (like the tokens):** the app cannot change a
  binding, so a new link would need the Cloudflare dashboard and a redeploy;
  the button would not be possible.
