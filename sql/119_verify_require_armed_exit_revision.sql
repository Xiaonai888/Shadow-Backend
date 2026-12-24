-- Read-only staging checks. ALL columns must be true before any opt-in.
WITH fn AS (
 SELECT pg_catalog.pg_get_functiondef(
  to_regprocedure('public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)')
 ) AS definition
)
SELECT
 to_regprocedure('public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)') IS NOT NULL AS function_exists,
 EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
  AND table_name='binance_bot_protective_state' AND column_name='armed_trade_id') AS armed_trade_id_exists,
 EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
  AND table_name='binance_bot_protective_state' AND column_name='armed_executed_at') AS armed_executed_at_exists,
 (SELECT definition LIKE '%v.armed_trade_id IS DISTINCT FROM v.last_trade_id%' FROM fn) AS arm_trade_revision_enforced,
 (SELECT definition LIKE '%v.armed_executed_at IS DISTINCT FROM v.last_executed_at%' FROM fn) AS arm_time_revision_enforced,
 (SELECT definition LIKE '%binance_bot_reserve_demo_guarded%' FROM fn) AS existing_guard_preserved,
 (SELECT definition LIKE '%binance_bot_verify_position_order%' FROM fn) AS ledger_verifier_preserved,
 (SELECT definition LIKE '%pg_advisory_xact_lock(690063)%' FROM fn) AS reservation_lock_preserved,
 (SELECT definition LIKE '%pg_advisory_xact_lock(730071)%' FROM fn) AS position_lock_preserved,
 NOT has_function_privilege('anon','public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)','EXECUTE') AS anon_denied,
 NOT has_function_privilege('authenticated','public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)','EXECUTE') AS authenticated_denied,
 has_function_privilege('service_role','public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)','EXECUTE') AS service_role_allowed;
