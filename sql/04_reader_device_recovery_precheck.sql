-- Read-only; run before 05. No account data or credentials returned.
WITH base AS (
  SELECT to_regprocedure('public.reader_register_device_session_v2(uuid,text,text,text,text,text,text,uuid)') AS oid
), policy AS (
  SELECT coalesce(pg_get_functiondef(oid), '') AS definition FROM base
), required_columns(name) AS (
  VALUES ('id'), ('user_id'), ('purpose'), ('device_key_hash'), ('email_code_hash'),
         ('email_verified_at'), ('email_code_expires_at'), ('expires_at'), ('consumed_at')
)
SELECT
  (SELECT oid IS NOT NULL FROM base) AS base_rpc_exists,
  (SELECT position('pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0))' IN definition) > 0
       AND position('count(distinct s.device_id)' IN lower(definition)) > 0
       AND position('30 days' IN definition) > 0
       AND position('60 days' IN definition) > 0 FROM policy) AS phase1_policy_ready,
  NOT EXISTS (
    SELECT 1 FROM required_columns r WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema='public' AND c.table_name='reader_security_challenges' AND c.column_name=r.name
    )
  ) AS existing_otp_columns_ready,
  EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.reader_sessions')
      AND t.tgname='reader_session_cap_expiry_v1' AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal) AS expiry_trigger_ready,
  (SELECT has_function_privilege('service_role', oid, 'EXECUTE') FROM base) AS backend_can_execute_base_rpc,
  (SELECT has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE') FROM base) AS base_rpc_client_execute_granted;
