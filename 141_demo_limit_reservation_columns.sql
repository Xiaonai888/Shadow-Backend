-- Additive staging migration; does not enable any order path.
BEGIN;
ALTER TABLE public.binance_bot_order_reservations
 ADD COLUMN order_type text,
 ADD COLUMN limit_price numeric(32,16),
 ADD COLUMN reserved_quote numeric(32,16);
ALTER TABLE public.binance_bot_order_reservations ADD CONSTRAINT binance_demo_limit_metadata_check CHECK (
 (order_type IS NULL AND limit_price IS NULL AND reserved_quote IS NULL) OR
 (order_type IS NOT DISTINCT FROM 'LIMIT' AND side='BUY' AND limit_price IS NOT NULL AND reserved_quote IS NOT NULL AND limit_price>0 AND limit_price<1e16 AND reserved_quote>0 AND reserved_quote<1e16 AND reserved_quote>=quantity*limit_price));
COMMIT;
