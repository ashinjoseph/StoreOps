-- E-transfer on a close (card P5-03; the owner, Dec 12: "etransfer is also recorded in till").
-- The vape till reports e-transfer takings as their own payment method. A close made from the till's own
-- close records them here, so they count in the day's sales without being cash (they are never in the
-- drawer) or card (they are not in Clover's card batch). Blank (null) is "none recorded" (ADR-0004): every
-- row before this, and every typed close, has it blank. Not a Sheet column: the cutover never compared it.
--
-- Idempotent: add if not exists; the grant is repeated as given.
alter table ops.sales add column if not exists etransfer_sales numeric(12, 2);
comment on column ops.sales.etransfer_sales is 'E-transfer takings of the close (from the till); null when none recorded. Never cash, never card.';
grant update (etransfer_sales) on ops.sales to ops_app;
