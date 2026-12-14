# 0055. What became of a WhatsApp message is Meta's report, kept by message; a day's message can be sent again

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [notifications](../components/notifications.md), [reconcile](../components/reconcile.md)

## Context

On Dec 13 the day's close messages did not arrive. The app had recorded both as
"sent": Meta had answered 200 for each number. Meta's 200 means *accepted*;
whether the message was then delivered, or failed (a payment problem, a paused
template, a number not on WhatsApp), Meta says later, in a delivery report it
POSTs to a webhook. The app had no webhook, so it could not know. And the
manager's attempt to send it again could not work: a re-run of a past day sends
no message, on purpose (card P4-12c), and there was no other way to send one.

## Decision

1. **Every message Meta accepts is kept with Meta's id** (`ops.whatsapp_messages`,
   migration 0033): when, which template, and the recipient's last four digits,
   never the number.
2. **Meta's delivery reports are received** at `/webhooks/whatsapp`: the GET
   check answers Meta's challenge when the word matches the Worker secret
   `WHATSAPP_WEBHOOK_VERIFY_TOKEN`; each POST must be signed with the Meta app's
   secret (`WHATSAPP_APP_SECRET`, HMAC-SHA256 of the raw body), else it is
   refused before anything is read. A status only moves forward (accepted, sent,
   delivered, read); failed keeps Meta's code and words. A report about a
   message this app did not send is ignored.
3. **The app shows it:** *Check WhatsApp setup* lists the week's messages and
   what became of each; the Reconcile screen warns when one of the week failed.
4. **A day's close message can be sent again** (`rpcResendDayMessage`), with a
   reason, by whoever may run a past day again. It is built the way the day's
   own reconcile builds it, from the figures as they stand now, and sent by the
   same sender. Nothing else is written but one `reconcile.resend` audit row. The
   past-day re-run itself still sends nothing.

## Alternatives rejected

- **Poll Meta for each message's status.** Meta's Cloud API has no call that
  answers "what became of message X"; the webhook is the way.
- **Keep the whole number.** The last four digits tell two numbers apart, which
  is all the screen needs; the full number stays in Settings only.
- **Let the past-day re-run send.** A re-run is for figures after a correction;
  sending is a separate, deliberate act with its own reason.

## Consequences

- One table, one public path, two Worker secrets, and a webhook to set up in the
  Meta app (free). Until it is set up every message shows as *accepted by Meta*,
  and the screen says so.
- A resend a week later says what is true now: cash still held is flagged as
  held over the limit, where the day's own message did not.
