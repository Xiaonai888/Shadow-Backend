-- No mutation. Existing reservations must not be silently classified as LIMIT.
SELECT count(*) FILTER (WHERE order_type IS NULL) AS legacy_rows,
 count(*) FILTER (WHERE order_type='LIMIT') AS limit_rows,
 count(*) FILTER (WHERE order_type='LIMIT' AND (limit_price IS NULL OR reserved_quote IS NULL OR reserved_quote<quantity*limit_price OR side<>'BUY')) AS invalid_limit_rows,
 count(*) FILTER (WHERE order_type='LIMIT' AND state IN ('RESERVED','UNKNOWN')) AS unresolved_limit_rows
FROM public.binance_bot_order_reservations;
