BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_pending_order() RETURNS TABLE(id text,account_id uuid,symbol text,side text) LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT r.id,r.account_id,r.symbol,r.side FROM public.binance_bot_order_reservations r WHERE r.state IN ('RESERVED','UNKNOWN') ORDER BY r.created_at LIMIT 2;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_pending_order() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_pending_order() TO service_role;
COMMIT;
