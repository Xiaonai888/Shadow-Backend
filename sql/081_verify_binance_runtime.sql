-- Read-only catalog checks. No credentials, balances or writes.
WITH expected(signature) AS (VALUES
 ('public.binance_bot_reserve_order(uuid,text,text,text,numeric)'),
 ('public.binance_bot_resolve_order(text,text)'),
 ('public.binance_bot_pending_order()'),
 ('public.binance_bot_record_fill_summary(text,uuid,jsonb)'),
 ('public.binance_bot_apply_position_trade(text,text,timestamptz,text,text,numeric,numeric,text,numeric)'),
 ('public.binance_bot_verify_position_order(uuid,text)'),
 ('public.binance_bot_release_verified_order(uuid,text)'),
 ('public.binance_bot_select_account(uuid)'),
 ('public.binance_bot_daily_position_pnl(uuid,integer,date)'),
 ('public.binance_bot_position_snapshot(uuid,integer)')
), resolved AS (SELECT signature,to_regprocedure(signature) AS oid FROM expected)
SELECT signature AS check_name, COALESCE(oid IS NOT NULL AND has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE'),false) AS passed FROM resolved
UNION ALL
SELECT 'RLS: '||name, COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.'||name)),false) FROM (VALUES ('binance_bot_accounts'),('binance_bot_active_account'),('binance_bot_order_reservations'),('binance_bot_fill_summaries'),('binance_bot_positions'),('binance_bot_position_events')) AS tables(name)
ORDER BY check_name;
