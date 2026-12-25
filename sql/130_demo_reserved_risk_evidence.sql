BEGIN;
CREATE FUNCTION public.binance_bot_demo_reserved_risk_evidence(p_account uuid,p_reservation text,p_symbol text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('accountId',r.account_id,'reservationId',r.id,'symbol',r.symbol,'mode','SPOT_DEMO','complete',false,'enabled',false,'pending',true,'at',floor(extract(epoch FROM now())*1000)::bigint)
 FROM public.binance_bot_order_reservations r WHERE r.account_id=p_account AND r.id=p_reservation AND r.symbol=p_symbol AND r.state='RESERVED';
$$;
-- No verified executable price bound or reservation notional exists yet.
REVOKE ALL ON FUNCTION public.binance_bot_demo_reserved_risk_evidence(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_reserved_risk_evidence(uuid,text,text) TO service_role;
COMMIT;
