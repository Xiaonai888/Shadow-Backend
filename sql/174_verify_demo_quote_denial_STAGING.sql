BEGIN;
SELECT NOT public.binance_bot_demo_quote_owner_write(NULL,'BTCUSDT',100,0) AS null_denied, NOT public.binance_bot_demo_quote_owner_write('00000000-0000-0000-0000-000000000000','BTCUSDT',-1,0) AS negative_denied, NOT public.binance_bot_demo_quote_owner_write('00000000-0000-0000-0000-000000000000','BTCUSDT','NaN'::numeric,0) AS nan_denied, NOT public.binance_bot_demo_quote_owner_write('00000000-0000-0000-0000-000000000000','BTCUSDT',100,0) AS stale_denied;
ROLLBACK;
