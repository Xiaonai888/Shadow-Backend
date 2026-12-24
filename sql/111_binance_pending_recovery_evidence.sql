-- Batch 111 / STAGING ONLY. Run after existing 069-075 and Batch 110.
-- Keep the original pending-order RPC: add the persisted fields required by
-- the existing recovery evidence gate. No new queue, scheduler or retry.
-- DROP/CREATE is required because PostgreSQL cannot change RETURNS TABLE via
-- CREATE OR REPLACE. Transaction rollback preserves the old function on error.
BEGIN;

DO $$ BEGIN
 IF to_regclass('public.binance_bot_order_reservations') IS NULL THEN
  RAISE EXCEPTION 'BINANCE_RESERVATIONS_NOT_INSTALLED';
 END IF;
END $$;

DROP FUNCTION public.binance_bot_pending_order();
CREATE FUNCTION public.binance_bot_pending_order()
RETURNS TABLE(id text,account_id uuid,symbol text,side text,state text,quantity text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
 SELECT r.id,r.account_id,r.symbol,r.side,r.state,r.quantity::text
 FROM public.binance_bot_order_reservations r
 WHERE r.state IN ('RESERVED','UNKNOWN')
 ORDER BY r.created_at,r.id
 LIMIT 2;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_pending_order()
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_pending_order() TO service_role;
COMMIT;
