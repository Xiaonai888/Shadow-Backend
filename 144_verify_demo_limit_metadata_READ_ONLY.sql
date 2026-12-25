SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='binance_bot_order_reservations' AND column_name IN ('order_type','limit_price','reserved_quote'))=3 AS columns_ready,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.binance_bot_order_reservations'::regclass AND conname='binance_demo_limit_metadata_check' AND convalidated) AS constraint_ready,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.binance_bot_order_reservations'::regclass AND tgname='binance_demo_limit_metadata_immutable' AND tgenabled='O') AS trigger_ready,
 NOT has_function_privilege('anon','public.binance_bot_demo_limit_readback(uuid,text)','EXECUTE') AS anon_blocked,
 NOT has_function_privilege('authenticated','public.binance_bot_demo_limit_readback(uuid,text)','EXECUTE') AS authenticated_blocked,
 has_function_privilege('service_role','public.binance_bot_demo_limit_readback(uuid,text)','EXECUTE') AS service_allowed;
