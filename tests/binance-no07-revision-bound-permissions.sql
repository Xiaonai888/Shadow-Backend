-- SQL 204 remains a closed maintenance operation: no external execution grant.
BEGIN;
DO $test$
DECLARE fn oid := to_regprocedure(
 'public.binance_bot_arm_protective_revision_bound(uuid,text,text,text,numeric,numeric,timestamptz,numeric,timestamptz)');
       d record;
BEGIN
 IF fn IS NULL THEN RAISE EXCEPTION 'NO07_BOUND_FUNCTION_MISSING'; END IF;
 SELECT p.prosecdef,p.provolatile,p.pronargs,p.proacl INTO d
 FROM pg_catalog.pg_proc p WHERE p.oid=fn;
 IF d.prosecdef IS DISTINCT FROM false OR d.provolatile <> 'v' OR d.pronargs<>9
 THEN RAISE EXCEPTION 'NO07_BOUND_FUNCTION_SIGNATURE_CHANGED'; END IF;
 IF has_function_privilege('service_role',fn,'EXECUTE')
  OR has_function_privilege('anon',fn,'EXECUTE')
  OR has_function_privilege('authenticated',fn,'EXECUTE')
 THEN RAISE EXCEPTION 'NO07_BOUND_PERMISSION_OPEN'; END IF;
 IF has_table_privilege('anon','public.binance_bot_protective_state','UPDATE')
  OR has_table_privilege('authenticated','public.binance_bot_protective_state','UPDATE')
  OR has_table_privilege('service_role','public.binance_bot_protective_state','UPDATE')
 THEN RAISE EXCEPTION 'NO07_PROTECTIVE_STATE_WRITE_OPEN'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_history
   WHERE exit_reservation_id='shd_88888888888888888888888888888888')
 THEN RAISE EXCEPTION 'NO07_HISTORY_MISSING_PRE_REARM'; END IF;
END $test$;
COMMIT;
\echo 'PASS SQL 204 remains SECURITY INVOKER, service/anon/auth denied, ledger write grants closed'
