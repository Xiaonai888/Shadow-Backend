-- Read-only catalog verification, not a behavioral test.
WITH expected(rel,trg) AS (VALUES
 ('binance_bot_accounts','binance_guard_lock'),('binance_bot_accounts','binance_guard_change'),
 ('binance_bot_active_account','binance_guard_lock'),('binance_bot_active_account','binance_guard_change'),
 ('binance_bot_order_reservations','binance_guard_lock'),('binance_bot_order_reservations','binance_guard_release'))
SELECT rel||'.'||trg AS check_name, EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=rel AND t.tgname=trg AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal) AS passed FROM expected
UNION ALL SELECT 'legacy release blocked',position('IS DISTINCT FROM ''UNKNOWN''' in pg_get_functiondef('public.binance_bot_resolve_order(text,text)'::regprocedure))>0
UNION ALL SELECT 'anon cannot resolve',NOT has_function_privilege('anon','public.binance_bot_resolve_order(text,text)','EXECUTE')
UNION ALL SELECT 'authenticated cannot resolve',NOT has_function_privilege('authenticated','public.binance_bot_resolve_order(text,text)','EXECUTE');
