BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_reserved_metadata_review(p_account uuid,p_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH r AS (SELECT r.* FROM public.binance_bot_order_reservations r JOIN public.binance_bot_active_account x ON x.account_id=r.account_id AND x.singleton=true JOIN public.binance_bot_accounts a ON a.id=r.account_id AND a.connected AND a.credentials IS NOT NULL WHERE r.account_id=p_account AND r.id=p_id),
s AS (SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM r) THEN 'SCOPE_BLOCKED' WHEN EXISTS(SELECT 1 FROM r WHERE state IS DISTINCT FROM 'RESERVED' OR side IS DISTINCT FROM 'BUY' OR order_type IS DISTINCT FROM 'LIMIT' OR NOT coalesce(quantity>0 AND quantity<1e16 AND limit_price>0 AND limit_price<1e16 AND reserved_quote>=quantity*limit_price AND reserved_quote<1e16,false)) THEN 'METADATA_BLOCKED' ELSE 'METADATA_REVIEW_ONLY' END status)
SELECT jsonb_build_object('status',s.status,'accountId',p_account,'reservationId',p_id,'complete',false,'executionAllowed',false) FROM s;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_reserved_metadata_review(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
