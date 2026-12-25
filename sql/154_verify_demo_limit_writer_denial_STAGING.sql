-- Isolated staging only. Rollback even if the assertion fails.
BEGIN;
SELECT public.binance_bot_reserve_demo_limit_staging(NULL::uuid,'invalid','BTCUSDT',1,100,100,90,110) IS FALSE AS invalid_scope_denied;
ROLLBACK;
