-- READ ONLY staging verification; run after the Batch 06 RPC is installed.
-- No user account data, orders, credentials, or table mutations.
BEGIN READ ONLY;
DO $verify$
DECLARE
  f oid := pg_catalog.to_regprocedure('public.binance_bot_research_account_ledger_snapshot(uuid)');
  p pg_catalog.pg_proc%ROWTYPE;
  probe jsonb;
BEGIN
  IF f IS NULL THEN RAISE EXCEPTION 'RESEARCH_LEDGER_RPC_MISSING'; END IF;
  SELECT * INTO STRICT p FROM pg_catalog.pg_proc WHERE oid=f;
  IF p.prosecdef OR p.provolatile<>'s' OR p.prorettype<>'jsonb'::pg_catalog.regtype
     OR NOT COALESCE(p.proconfig @> ARRAY['search_path=""']::text[],false)
  THEN RAISE EXCEPTION 'RESEARCH_LEDGER_RPC_CONTRACT_INVALID'; END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.aclexplode(
       COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
       WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
     OR pg_catalog.has_function_privilege('anon',f,'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated',f,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role',f,'EXECUTE')
  THEN RAISE EXCEPTION 'RESEARCH_LEDGER_RPC_ACL_INVALID'; END IF;
  SELECT public.binance_bot_research_account_ledger_snapshot(NULL::uuid) INTO probe;
  IF probe->>'status' IS DISTINCT FROM 'INVALID_SCOPE'
     OR probe->'researchOnly' IS DISTINCT FROM 'true'::jsonb
     OR probe->'executionAllowed' IS DISTINCT FROM 'false'::jsonb
     OR probe ? 'positions' OR probe ? 'credentials' OR probe ? 'dailyPnl'
  THEN RAISE EXCEPTION 'INVALID_SCOPE_PROBE_FAILED'; END IF;
END;
$verify$;
SELECT 'RESEARCH_LEDGER_RPC_STATIC_AND_NULL_SCOPE_VERIFIED' AS status;
ROLLBACK;
