# Notifications

> The owner and manager get a WhatsApp message when a till opens, when the day
> is reconciled, and when the shopping list is sent. When a message fails, the
> app says that it failed.

An example close message for cstore, as the recipient sees it (fictional staff and figures):

```text
🧾 Shift Reconciliation
📅 Thu 8 Oct 2026

🏪 cstore
⏰ 08:00–22:15
👤 Maya Chen, Jordan Reyes

Σ Total sales
$4531.66 — cash $2005.37 · card $2526.29

💵 Cash · recorded / counted
$2255.37 / $2255.37 (var +$0.00) ✅
↳ float $250.00 back · $2005.37 in hand

🤝 Cash in hand
Sam Patel $2403.11 · Jordan Reyes $2229.16 · Maya Chen $1586.71

🎟 Lotto reserve
$500.00

💳 Cards
$2526.29 — single total, not independently verified

Result: ✅ Cash matched

StoreOps · automated
[ View sales dashboard ]
```

## What it does

| Event | Template config key | Parameters |
|---|---|---|
| Both tills opened (Operations app: one message a day, once the cstore and the vape till are both open; Apps Script: one per till) | `whatsapp_template_shift_open` | names, tills (*Cstore and Vape*), time |
| Day reconciled, cstore | `whatsapp_template_shift_close_cstore` | 11 |
| Day reconciled, vape | `whatsapp_template_shift_close_vape` | 12 (adds credit and debit lines; drops lotto) |
| Fallback for either till | `whatsapp_template_shift_close` | 13 |
| Shopping list generated (Apps Script only: the list is not moved) | `whatsapp_template_shopping_list` | date·by, item lines, summary |

Every message goes to each number in `whatsapp_target_number`, so one field can
hold several recipients. The close templates carry a fixed **View sales dashboard**
button (a static URL baked into the approved template, so it costs no
parameter; it points at the sales [public report](public-reports.md), not the
7-day one). The plain-text fallback ends with a *Sales dashboard* line instead,
sent only while `public_report_url` is set (in the Operations app, only while it
carries the current report secret).

**One open message a day (Operations app, the owner, Dec 13).** Opening a till
no longer sends a message by itself. When a till opens and the other one is
already open today (Toronto), one message goes out with the same template and
its same three fields: the names (*Cleo Marsh and Dara Vance*, or one name when
one person opened both), *Cstore and Vape*, and the time of the second open.
A successful send leaves a `notify.tills_opened` audit row for the day, and
nothing more is sent that day (a reopen, a second till). A failed send is
audited as before (`notify.shift_open_failed`) and is tried again at the next
open. A till left open from yesterday does not count. A day when only one till
opens sends no open message. The page treats *waiting* and *already sent* as
quiet, not as failures.

The exact template bodies to submit to Meta, with sample values, are in the
[WhatsApp templates guide](../guides/whatsapp-templates.md).

## Did it arrive? Meta's delivery reports (Operations app)

Meta's answer to a send means *accepted*, not *delivered*: on Dec 13 both close
messages were accepted and neither arrived. Since Dec 14 the app keeps each
accepted message with Meta's id (`ops.whatsapp_messages`: when, which
template, the recipient's **last four digits** only) and Meta's delivery
reports move it on: sent, delivered, read, or **failed** with Meta's code and
words (e.g. *131042 Business eligibility payment issue*)
([ADR-0055](../adr/0055-whatsapp-delivery-is-reported-by-meta.md)).

- **Where you see it:** *Check WhatsApp setup* on Reconcile lists the last 7
  days' messages and what became of each. The Reconcile screen shows a red line
  when one of the week failed.
- **The webhook:** `GET /webhooks/whatsapp` answers Meta's check when its word
  matches the Worker secret `WHATSAPP_WEBHOOK_VERIFY_TOKEN`; `POST` takes a
  report only when it is signed with the Meta app's secret
  (`WHATSAPP_APP_SECRET`); anything else is refused and nothing is read.
- **Setting it up** (free, once):
  1. Cloudflare → Workers & Pages → `storeops-ops` → Settings → Variables and
     Secrets: add two **Secrets**, `WHATSAPP_APP_SECRET` (Meta app → App
     settings → Basic → App secret) and `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (a word
     you make up). Deploy.
  2. Meta app → WhatsApp → Configuration → Webhook → Edit: callback URL
     `https://<the app's address>/webhooks/whatsapp`, verify token the same
     word. Verify and save.
  3. Under Webhook fields, subscribe to **messages**.
  4. Subscribe the WhatsApp Business Account to the app (Graph API Explorer,
     this app, a token with `whatsapp_business_management`): `GET
     <account id>/subscribed_apps` should list the app; if the list is empty,
     `POST` the same path. Use the account ID shown in WhatsApp → API Setup.
     Without this, Meta's **Test** button reaches the app (200) but real
     messages never report (found Dec 19, 2026: the list was empty).
  Until then every message shows as *accepted by Meta (no report yet)*, and the
  screen says the reports are not set up.

## Sending a day's message again (Operations app)

A re-run of a past day still sends nothing. To send a day's close message
again, Reconcile → **Send a day's message again** (or **Send message again**
beside a past day), with a reason. It is built the way the day's own reconcile
builds it, from the figures as they stand now (so cash still held a week later
is flagged as held over the limit), and sent by the same sender. Nothing else is
written: one `reconcile.resend` audit row with the reason and Meta's answer.
Whoever may run a past day again may send it (the `reconcile` tick: admin,
manager, payroll admin today). Calls: `rpcResendDayMessage`,
`rpcGetWhatsAppMessages`.

## How it works

```mermaid
sequenceDiagram
    participant R as Reconcile / ShoppingList / WebApp
    participant N as Notifier
    participant C as config
    participant M as WhatsApp Cloud API

    R->>N: sendOp('shift_close_cstore', params, plainText)
    N->>C: whatsapp_template_shift_close_cstore set?
    alt template configured
        N->>N: flatten params (no newlines, tabs or 4+ spaces)
        loop each recipient
            N->>M: POST template message
            M-->>N: 200, or error body
        end
    else no template for this op
        N->>M: generic template (whatsapp_template_name) with the text as {{1}},<br/>or plain text, which Meta delivers only inside a 24h window
    end
    N-->>R: { sent, reason } with Meta's own error sentence
    R-->>R: status line in the UI toast and audit_log
```

`Notifier.notify(event, payload)` is a separate path. It writes an audit entry
for internal events (`shift.opened`, `payment.recorded`,
`commission.computed`) and sends nothing outside.

## When messages stop arriving

Managers and admins tap **💬 Check WhatsApp setup** on the
[Reconcile](reconcile.md) tab (or use **🏪 StoreOps → 💬 Check WhatsApp setup**
in the Sheet). It checks each setting in order, then asks Meta whether the
token and phone number are still valid. It sends no message and never shows
the token.

![The check naming an expired token, with the fix](../images/whatsapp-check.png)

Then, in order of likelihood:

| Symptom | Where to look | Usual cause |
|---|---|---|
| Toast after a close: *WhatsApp NOT sent — …* (Apps Script) or *The close message could not be sent. The close itself is saved. Tell a manager.* (Operations app; an admin also gets the cause) | the toast; `audit_log` rows `reconcile.day` (`whatsapp=…`) | Meta's reason is in the audit row: an expired token (`Session has expired`), a template not approved, or a parameter count mismatch; an admin's toast names the first thing the setup check finds |
| Toast after opening a till: *WhatsApp NOT sent — …* (Apps Script) or *The open message could not be sent. The shift is open. Tell a manager.* (Operations app) | `audit_log` rows `notify.shift_open_failed` | same as above |
| No toast at all after the last close of the day | Is another till still open? | The close message waits until **every** till for the day is closed, then sends once |
| The check says *Meta accepts the token: HTTP 401* | Meta Business Settings → System Users | A temporary or 60-day token expired. Generate a permanent System User token and paste it into `whatsapp_api_token`. |
| Messages arrive for some numbers only | the per-number results in the toast or audit row | A recipient that hasn't messaged the business number, on a test number, or an invalid E.164 number |

## Rules it must not break

- **The parameter shape follows the template, not the till's state**
  ([ADR-0007](../adr/0007-message-shape-follows-the-template.md)). A wrong
  parameter count gets an `http_400` from Meta, and before this rule the day
  reconciled with no sign that the message never arrived.
- **A failed send says why, in words for the person (card S5).** The result carries
  Meta's error message and the audit row keeps the whole technical line. In the
  Operations app a cashier or manager is told *The close message could not be
  sent. The close itself is saved. Tell a manager.* (no template, code or
  number), and an admin the same, then the cause from the setup check
  (*WhatsApp is switched on but its access token is not set.*, no phone number,
  Meta not accepting the token, or Meta's own sentence when the setup is fine).
  Apps Script shows the developer's line, "Reconciled · WhatsApp NOT sent — <reason>".
- **Parameters are flattened.** Meta rejects template parameters that contain
  newlines, tabs or long runs of spaces, and shows `*bold*` literally. An empty
  parameter is sent as `—` so the call isn't rejected.
- **Notifications never block the work.** A failed send never undoes a close
  or a reconcile.
- **Every failed send leaves a trace.** The close message writes its outcome to
  `audit_log` (`reconcile.day`); a failed shift-open notice writes
  `notify.shift_open_failed` and shows a warning toast. A notifier switched off
  on purpose stays quiet at the open (and writes no row); at the close it is
  reported like any other message that did not go (*disabled*).
- **Clover doesn't gate messages.** `clover_enabled` decides whether cards are
  checked; `notifier_enabled` decides whether messages go out. Before Oct 2026,
  switching Clover off silently stopped every close message.

## Code map

| What | Where |
|---|---|
| Server | `src/Notifier.gs`: `sendOp`, `sendTemplate`, `notify`, `diagnose`, `dispatch_`, `apiError_` |
| Callers | `src/Reconcile.gs` (close), `src/ShoppingList.gs` (list), `src/WebApp.gs`: `rpcNotifyShiftOpen` |
| Diagnostic | `src/WebApp.gs`: `rpcCheckWhatsApp` · `src/Setup.gs`: `menu_checkWhatsApp` · `src/Index.html`: `renderWhatsAppCheck_` |

## Tests

| Suite | Holds down |
|---|---|
| `notifier` | the wire payload, flattening, recipients, what a Meta rejection reports back; `diagnose` asks Meta with a GET, names an expired token in Meta's words, flags missing settings without calling Meta, never returns the token |
| `rpc-guards` | the check is for managers and admins; a failed shift-open notice writes an audit row, a successful or deliberately disabled one doesn't |
| `ui-recon` | the check button is on the panel; the result marks pass and fail, shows the fix only on a failure, escapes Meta's text |
| `reconcile` | parameter count per template, shape follows the template, fallback key and shape |
| `link` | the plain-text report link: right view appended, or no link at all |
| `ops/test/send-failure-words.test.ts` | card S5, through the real router: for the token missing, the number missing, Meta refusing the send and Meta refusing the token, the words an employee, a manager and an admin are told (the page's own functions, lifted from the built page), nothing technical for the first two, the audit row's whole line unchanged |
| `ui-settings-s5` | card S5: the close, the open and *Reconcile today* toasts for each role in the Operations app; the old line, with its two arguments and no setup check, inside Apps Script |
| `template-guard` | the Apps Script templating contract the pages rely on |

## History

- **Dec 14, 2026:** Meta's delivery reports kept per message (webhook, signed;
  migration 0033), shown in *Check WhatsApp setup* and as a warning on
  Reconcile; a day's close message can be sent again with a reason (not live).
  [ADR-0055](../adr/0055-whatsapp-delivery-is-reported-by-meta.md).

- **Dec 13, 2026:** one open message a day, once both tills are open, with both
  names (Operations app; not live). The old app's one-per-till cases were
  retired from the comparison on purpose; the rule is pinned in
  `ops/test/till-sessions.test.ts`.

- **Dec 2026 (card K1):** while the old app is frozen (`app_read_only`) no message leaves it from any path (`reason: 'read_only'`), and *Check WhatsApp setup* names the freeze first without asking Meta ([read-only mode](read-only-mode.md), [ADR-0044](../adr/0044-the-old-app-is-frozen-by-one-setting.md)).

- **Dec 6, 2026 (card S5, review functional 5):** a message that was not sent is
  told in plain words in the Operations app (the close, the open, *Reconcile
  today*); the server's answers and the audit rows are unchanged.

- **Dec 2026 (card S1, review B1):** Operations app: the close message names each
  cashier of a till worked by two or more, inside the cash parameter (the count
  is unchanged), and says *(minor)* where the close does; cards nothing measured
  are described as entered
  ([ADR-0041](../adr/0041-reconcile-reports-each-cashier-and-uses-the-closes-thresholds.md),
  [templates](../guides/whatsapp-templates.md)).
- **Oct 2026:** the close message no longer depends on `clover_enabled`; a
  failed shift-open notice shows a toast and writes an audit row; **💬 Check
  WhatsApp setup** diagnoses the setup from the app or the Sheet.
- **#14–#16:** send the parameter count the template expects; bind the shape to
  the template; keep Meta's sentence that identifies the fault.
- **#12 (Batch 13):** one close template per till.
- **Batch 8:** the close message rebuilt on 13 parameters.
