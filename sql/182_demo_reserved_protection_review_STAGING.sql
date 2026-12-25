BEGIN;
CREATE FUNCTION public.binance_bot_demo_reserved_protection_review(p_account uuid,p_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH m AS (SELECT public.binance_bot_demo_reserved_metadata_review(p_account,p_id) v),
s AS (SELECT CASE WHEN (SELECT v->>'status' FROM m) IS DISTINCT FROM 'METADATA_REVIEW_ONLY' THEN 'METADATA_BLOCKED' WHEN EXISTS(SELECT 1 FROM public.binance_bot_order_reservations r JOIN public.binance_bot_protective_drafts d ON d.reservation_id=r.id AND d.account_id=r.account_id AND d.symbol=r.symbol WHERE r.id=p_id AND r.account_id=p_account AND d.entry_price=r.limit_price AND d.stop_price>0 AND d.stop_price<d.entry_price AND d.target_price>d.entry_price AND d.target_price<1e16) THEN 'PROTECTION_REVIEW_ONLY' ELSE 'PROTECTION_BLOCKED' END status)
SELECT jsonb_build_object('status',status,'accountId',p_account,'reservationId',p_id,'complete',false,'executionAllowed',false) FROM s;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_reserved_protection_review(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
