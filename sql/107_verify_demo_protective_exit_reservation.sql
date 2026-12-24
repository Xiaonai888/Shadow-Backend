-- READ ONLY: execute after migration in isolated staging. True is required on all rows.
WITH checks AS (
 SELECT
  pg_catalog.to_regclass('public.binance_bot_protective_exit_claims') IS NOT NULL AS table_exists,
  pg_catalog.to_regprocedure('public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)') IS NOT NULL AS rpc_exists
), fn AS (
 SELECT p.prosecdef AS definer,
        p.provolatile = 'v' AS volatile,
        EXISTS (SELECT 1 FROM unnest(COALESCE(p.proconfig,ARRAY[]::text[])) AS v(v)
          WHERE v.v IN ('search_path=','search_path=""')) AS empty_search_path,
        NOT has_function_privilege('anon',p.oid,'EXECUTE') AS anon_blocked,
        NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_blocked,
        has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute
 FROM pg_catalog.pg_proc p
 WHERE p.oid = pg_catalog.to_regprocedure('public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)')
), tbl AS (
 SELECT c.relrowsecurity AS rls_enabled,
        NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') AS anon_table_blocked,
        NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') AS authenticated_table_blocked,
        NOT has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE') AS service_write_blocked,
        has_table_privilege('service_role',c.oid,'SELECT') AS service_select
 FROM pg_catalog.pg_class c
 WHERE c.oid = pg_catalog.to_regclass('public.binance_bot_protective_exit_claims')
)
SELECT 'objects_exist' AS check_name, table_exists AND rpc_exists AS passed FROM checks
UNION ALL SELECT 'security_definer',COALESCE((SELECT definer FROM fn),false)
UNION ALL SELECT 'volatile_function',COALESCE((SELECT volatile FROM fn),false)
UNION ALL SELECT 'empty_search_path',COALESCE((SELECT empty_search_path FROM fn),false)
UNION ALL SELECT 'anon_rpc_blocked',COALESCE((SELECT anon_blocked FROM fn),false)
UNION ALL SELECT 'authenticated_rpc_blocked',COALESCE((SELECT authenticated_blocked FROM fn),false)
UNION ALL SELECT 'service_rpc_allowed',COALESCE((SELECT service_execute FROM fn),false)
UNION ALL SELECT 'rls_enabled',COALESCE((SELECT rls_enabled FROM tbl),false)
UNION ALL SELECT 'anon_table_blocked',COALESCE((SELECT anon_table_blocked FROM tbl),false)
UNION ALL SELECT 'authenticated_table_blocked',COALESCE((SELECT authenticated_table_blocked FROM tbl),false)
UNION ALL SELECT 'service_write_blocked',COALESCE((SELECT service_write_blocked FROM tbl),false)
UNION ALL SELECT 'service_select',COALESCE((SELECT service_select FROM tbl),false);
