-- S6: an assistant's key sees what its person sees (docs/adr/0042-an-assistants-key-sees-what-its-person-sees.md),
-- and a statement is filed in one step (docs/adr/0032-one-receipt-form-for-every-kind.md, "Changed (Dec 6)").
-- No grant changes: nothing here lets the app role update anything it could not before.

-- ── assistant_calls: two more reasons a call is refused ──
-- not_for_role  the tool answers what the app shows only to roles the key's person does not have now.
-- not_yours     a receipt original the key's person may not see in the app. The assistant is answered
--               exactly as for one that does not exist; only this record tells the two apart.
alter table ops.assistant_calls drop constraint assistant_calls_refusal_check;
alter table ops.assistant_calls add constraint assistant_calls_refusal_check check (
  refusal in ('bad_key', 'expired', 'withdrawn', 'person_inactive', 'no_right', 'rate_limited', 'unknown_tool', 'bad_input', 'failed',
              'bad_ticket', 'ticket_used', 'ticket_expired', 'not_for_role', 'not_yours')
);

-- ── purchase_receipts: a statement is filed without a kind of purchase ──
-- A statement is kept on file and never counted (ADR-0032), so it is not a purchase of any kind: confirmed,
-- it needs a business, a supplier and a date like every receipt, but not a kind. Every other document still
-- needs its kind to be confirmed. The rest of the confirm record is as migration 0014 wrote it.
alter table ops.purchase_receipts drop constraint purchase_receipts_confirm_record;
alter table ops.purchase_receipts add constraint purchase_receipts_confirm_record check (
  (confirmed_at is null) = (confirm_checks is null)
  and (confirmed_at is null) = (confirm_failed is null)
  and (confirmed_at is null) = (review_changes is null)
  and (confirmed_at is null) = (compared_with is null)
  and (confirmed_at is null or (business is not null and supplier_id is not null and receipt_date is not null
                                and (kind is not null or document_kind is not distinct from 'statement')))
  and (confirm_reason is null or cardinality(confirm_failed) > 0)
  and (confirm_failed is null or cardinality(confirm_failed) = 0 or confirm_reason is not null)
  and (review_changes is null or jsonb_typeof(review_changes) = 'object')
  and (confirm_checks is null or jsonb_typeof(confirm_checks) = 'array')
);
