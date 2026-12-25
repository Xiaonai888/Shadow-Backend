-- Isolated staging only. No service-role execution grant until runtime is audited.
BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_reserve_demo_limit_staging(p_account uuid,p_id text,p_symbol text,p_quantity numeric,p_price numeric,p_reserved numeric,p_stop numeric,p_target numeric)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE s jsonb;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 IF NOT coalesce(p_id ~ '^shd_[0-9a-f]{32}$' AND p_symbol ~ '^[A-Z0-9]{2,16}USDT$' AND p_quantity>0 AND p_quantity<1e16 AND p_price>0 AND p_price<1e16 AND p_stop>0 AND p_stop<p_price AND p_target>p_price AND p_target<1e16 AND p_reserved>=p_quantity*p_price AND p_reserved<1e16 AND p_price=round(p_price,16) AND p_reserved=round(p_reserved,16),false) THEN RETURN false; END IF;
 IF public.binance_bot_demo_limit_budget_check(p_account,p_quantity,p_price,p_reserved) IS DISTINCT FROM true THEN RETURN false; END IF;
 IF public.binance_bot_demo_atomic_risk_check(p_account,p_symbol,p_quantity) IS DISTINCT FROM true THEN RETURN false; END IF;
 s:=public.binance_bot_demo_risk_state(p_account,p_symbol);
 IF s->>'enabled' IS DISTINCT FROM 'true' OR s->>'pending' IS DISTINCT FROM 'false' OR NOT coalesce((s->>'dailyPnl')::numeric > -(s->>'maxDailyLoss')::numeric,false) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_active_account a JOIN public.binance_bot_accounts b ON b.id=a.account_id WHERE a.singleton AND b.id=p_account AND b.connected AND b.credentials IS NOT NULL) THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_order_reservations(id,account_id,symbol,side,quantity,order_type,limit_price,reserved_quote) VALUES(p_id,p_account,p_symbol,'BUY',p_quantity,'LIMIT',p_price,p_reserved) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_protective_drafts(reservation_id,account_id,symbol,entry_price,stop_price,target_price) VALUES(p_id,p_account,p_symbol,p_price,p_stop,p_target);
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_reserve_demo_limit_staging(uuid,text,text,numeric,numeric,numeric,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
