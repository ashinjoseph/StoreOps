-- What became of each WhatsApp message (the owner, Dec 14: a close message Meta accepted never arrived, and
-- the app could not see it). Every message Meta accepts is written here with Meta's own id (the wamid), and
-- Meta's delivery reports (its webhook: sent, delivered, read, failed, with the reason) update its status.
-- The recipient is kept as its last four digits only: enough to tell two numbers apart, never the number.
-- Operations-only: no Sheet tab feeds it and the cutover tools neither load nor compare it. Never deleted.
--
-- Idempotent: create if not exists, revoke-then-grant. Valid on Postgres 16 and 17, needs no superuser.

create table if not exists ops.whatsapp_messages (
  message_id      text primary key check (message_id <> ''),  -- Meta's wamid
  sent_at         timestamptz not null,                        -- when Meta accepted it
  kind            text not null check (kind <> ''),            -- the template's name, or 'text'
  recipient_tail  text not null check (recipient_tail ~ '^[0-9]{1,4}$'),
  status          text not null default 'accepted' check (status in ('accepted', 'sent', 'delivered', 'read', 'failed')),
  status_at       timestamptz,                                 -- Meta's time for the latest status
  error_code      text,                                        -- Meta's code when it failed (e.g. 131042)
  error_text      text                                         -- Meta's words when it failed
);
create index if not exists whatsapp_messages_sent_at_idx on ops.whatsapp_messages (sent_at);

comment on table ops.whatsapp_messages is 'Each WhatsApp message Meta accepted, and what Meta later reported about it. Never deleted.';

revoke update, delete on ops.whatsapp_messages from ops_app;
grant select, insert on ops.whatsapp_messages to ops_app;
grant update (status, status_at, error_code, error_text) on ops.whatsapp_messages to ops_app;
