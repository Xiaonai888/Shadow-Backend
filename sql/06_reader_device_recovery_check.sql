-- Read-only post-install checks. Does NOT simulate or execute recovery.
WITH rpc AS (
  SELECT to_regprocedure('public.reader_recover_device_session_v1(uuid,uuid,uuid,text,text,text,text,text,text,uuid)') AS oid
), spec AS (
  SELECT r.oid, p.prosecdef, pg_get_functiondef(p.oid) AS definition
  FROM rpc r LEFT JOIN pg_proc p ON p.oid=r.oid
)
SELECT
  oid IS NOT NULL AS recovery_rpc_exists,
  (SELECT count(*)=2 FROM information_schema.columns c
    WHERE c.table_schema='public' AND c.table_name='reader_security_challenges'
      AND c.column_name IN ('device_recovery_requested','device_recovery_used_at')) AS recovery_columns_ready,
  coalesce(NOT prosecdef, false) AS security_invoker,
  coalesce(has_function_privilege('service_role', oid, 'EXECUTE'), false) AS backend_execute_allowed,
  coalesce(NOT has_function_privilege('anon', oid, 'EXECUTE'), false) AS anon_execute_blocked,
  coalesce(NOT has_function_privilege('authenticated', oid, 'EXECUTE'), false) AS authenticated_execute_blocked,
  coalesce(position('pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0))' IN definition)>0, false) AS shared_lock_present,
  coalesce(position('reader_register_device_session_v2' IN definition)>0, false) AS existing_registration_reused,
  coalesce(position('device_recovery_used_at IS NULL' IN definition)>0, false) AS one_use_guard_present
FROM spec;
