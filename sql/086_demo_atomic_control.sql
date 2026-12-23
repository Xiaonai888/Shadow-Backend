BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_set_demo_control(p_account uuid,p_enabled boolean,p_max_loss numeric)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 IF p_account IS NULL OR p_enabled IS NULL OR p_max_loss IS NULL OR NOT (p_max_loss > 0 AND p_max_loss <= 1000000) THEN RETURN false; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.binance_bot_accounts WHERE id=p_account AND connected) THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_demo_control(account_id,enabled,max_daily_loss) VALUES(p_account,p_enabled,p_max_loss)
 ON CONFLICT(account_id) DO UPDATE SET enabled=excluded.enabled,max_daily_loss=excluded.max_daily_loss,updated_at=now();
 RETURN true;
END; $$;
CREATE OR REPLACE FUNCTION public.binance_bot_reserve_demo_guarded(p_account uuid,p_id text,p_symbol text,p_side text,p_quantity numeric)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE s jsonb;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 IF p_account IS NULL OR p_id IS NULL OR p_id !~ '^shd_[0-9a-f]{32}$' OR p_symbol IS NULL OR p_symbol !~ '^[A-Z0-9]{2,16}USDT$' OR p_side IS NULL OR p_side NOT IN ('BUY','SELL') OR p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity < 1e16) THEN RETURN false; END IF;
 s:=public.binance_bot_demo_risk_state(p_account,p_symbol);
 IF s IS NULL OR (s->>'enabled')::boolean IS DISTINCT FROM true OR (s->>'pending')::boolean IS DISTINCT FROM false OR (s->>'maxDailyLoss')::numeric IS NULL OR (s->>'dailyPnl')::numeric IS NULL OR (s->>'dailyPnl')::numeric <= -(s->>'maxDailyLoss')::numeric THEN RETURN false; END IF;
 IF p_side='SELL' AND (s->>'ownedBase')::numeric < p_quantity THEN RETURN false; END IF;
 RETURN public.binance_bot_reserve_order(p_account,p_id,p_symbol,p_side,p_quantity);
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_set_demo_control(uuid,boolean,numeric),public.binance_bot_reserve_demo_guarded(uuid,text,text,text,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_set_demo_control(uuid,boolean,numeric),public.binance_bot_reserve_demo_guarded(uuid,text,text,text,numeric) TO service_role;
COMMIT;
