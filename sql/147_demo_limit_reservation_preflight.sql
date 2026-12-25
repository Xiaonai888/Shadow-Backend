BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_limit_preflight(p_account uuid,p_id text,p_symbol text,p_quantity numeric,p_price numeric,p_reserved numeric)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE ok boolean:=false;
BEGIN
 IF p_id ~ '^shd_[0-9a-f]{32}$' AND p_symbol ~ '^[A-Z0-9]{2,16}USDT$' THEN
 ok:=public.binance_bot_demo_limit_budget_check(p_account,p_quantity,p_price,p_reserved);
 END IF;
 RETURN jsonb_build_object('budgetPassed',ok,'executionAllowed',false,'reservationCreated',false);
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_limit_preflight(uuid,text,text,numeric,numeric,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_limit_preflight(uuid,text,text,numeric,numeric,numeric) TO service_role;
COMMIT;
