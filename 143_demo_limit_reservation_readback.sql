BEGIN;
CREATE FUNCTION public.binance_bot_demo_limit_readback(p_account uuid,p_id text) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('account_id',account_id,'id',id,'symbol',symbol,'side',side,'state',state,'quantity',quantity::text,'order_type',order_type,'limit_price',limit_price::text,'reserved_quote',reserved_quote::text,'executionAllowed',false) FROM public.binance_bot_order_reservations WHERE account_id=p_account AND id=p_id AND order_type='LIMIT';
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_limit_readback(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_limit_readback(uuid,text) TO service_role;
COMMIT;
