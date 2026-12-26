-- Shadow Binance section 8 Batch 03 — inspection only (no writes, no locks).
-- Run on the target DB to verify that the EXISTING SQL 069/079 gate is installed.
-- These are catalog checks, not a behavioral two-session concurrency test.
WITH checks AS (
 SELECT 'reservation_table_exists' AS check_name,
   to_regclass('public.binance_bot_order_reservations') IS NOT NULL AS passed
 UNION ALL SELECT 'unique_unresolved_global_index',
   EXISTS (
     SELECT 1 FROM pg_catalog.pg_index i
     JOIN pg_catalog.pg_class idx ON idx.oid=i.indexrelid
     WHERE i.indrelid=to_regclass('public.binance_bot_order_reservations')
       AND idx.relname='binance_bot_one_unresolved_order'
       AND i.indisunique AND i.indisvalid AND i.indisready
       AND pg_catalog.pg_get_expr(i.indpred,i.indrelid) IS NOT NULL
       AND pg_catalog.pg_get_expr(i.indexprs,i.indrelid) IS NOT NULL
       AND pg_catalog.pg_get_indexdef(i.indexrelid) LIKE '%RESERVED%'
       AND pg_catalog.pg_get_indexdef(i.indexrelid) LIKE '%UNKNOWN%'
   )
 UNION ALL SELECT 'reservation_rpc_exists',
   to_regprocedure('public.binance_bot_reserve_order(uuid,text,text,text,numeric)') IS NOT NULL
 UNION ALL SELECT 'reservation_rpc_invoker',
   EXISTS(SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure('public.binance_bot_reserve_order(uuid,text,text,text,numeric)')
        AND NOT prosecdef AND provolatile='v')
 UNION ALL SELECT 'reservation_table_rls_enabled',
   EXISTS(SELECT 1 FROM pg_catalog.pg_class
      WHERE oid=to_regclass('public.binance_bot_order_reservations') AND relrowsecurity)
 UNION ALL SELECT 'anon_cannot_reserve',
   NOT COALESCE(has_function_privilege('anon',
      to_regprocedure('public.binance_bot_reserve_order(uuid,text,text,text,numeric)'), 'EXECUTE'), false)
 UNION ALL SELECT 'authenticated_cannot_reserve',
   NOT COALESCE(has_function_privilege('authenticated',
      to_regprocedure('public.binance_bot_reserve_order(uuid,text,text,text,numeric)'), 'EXECUTE'), false)
 UNION ALL SELECT 'service_role_can_reserve',
   COALESCE(has_function_privilege('service_role',
      to_regprocedure('public.binance_bot_reserve_order(uuid,text,text,text,numeric)'), 'EXECUTE'), false)
 UNION ALL SELECT 'anon_cannot_write_reservation',
   NOT COALESCE(has_table_privilege('anon',
      to_regclass('public.binance_bot_order_reservations'),'INSERT,UPDATE,DELETE'), false)
 UNION ALL SELECT 'authenticated_cannot_write_reservation',
   NOT COALESCE(has_table_privilege('authenticated',
      to_regclass('public.binance_bot_order_reservations'),'INSERT,UPDATE,DELETE'), false)
 UNION ALL SELECT 'account_change_guard_present',
   EXISTS(SELECT 1 FROM pg_catalog.pg_trigger
      WHERE tgrelid=to_regclass('public.binance_bot_accounts')
        AND tgname='binance_guard_change' AND NOT tgisinternal AND tgenabled<>'D')
 UNION ALL SELECT 'release_guard_present',
   EXISTS(SELECT 1 FROM pg_catalog.pg_trigger
      WHERE tgrelid=to_regclass('public.binance_bot_order_reservations')
        AND tgname='binance_guard_release' AND NOT tgisinternal AND tgenabled<>'D')
)
SELECT check_name,passed FROM checks ORDER BY check_name;
