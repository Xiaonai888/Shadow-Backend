-- Read-only staging verification. Expected: all values true.
-- Do not invoke the mutating reservation RPC during a production verification.
SELECT to_regprocedure('public.binance_bot_reserve_demo_protected(uuid,text,text,numeric,numeric,numeric,numeric)') IS NOT NULL AS rpc_exists;
SELECT
  has_function_privilege('service_role','public.binance_bot_reserve_demo_protected(uuid,text,text,numeric,numeric,numeric,numeric)','EXECUTE') AS service_can_call,
  NOT has_function_privilege('authenticated','public.binance_bot_reserve_demo_protected(uuid,text,text,numeric,numeric,numeric,numeric)','EXECUTE') AS authenticated_blocked,
  NOT has_function_privilege('anon','public.binance_bot_reserve_demo_protected(uuid,text,text,numeric,numeric,numeric,numeric)','EXECUTE') AS anon_blocked,
  NOT has_table_privilege('service_role','public.binance_bot_protective_drafts','INSERT') AS direct_insert_still_blocked;
SELECT p.prosecdef AS security_definer_enabled,
  p.provolatile = 'v' AS volatile_function,
  p.proconfig @> ARRAY['search_path=']::text[] AS empty_search_path
FROM pg_proc p
WHERE p.oid = to_regprocedure('public.binance_bot_reserve_demo_protected(uuid,text,text,numeric,numeric,numeric,numeric)');
