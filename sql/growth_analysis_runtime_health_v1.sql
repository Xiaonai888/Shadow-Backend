-- Batch 26: one new service-role-only READ RPC for on-demand health inspection.
-- REVIEW before running. Does not modify reader data or existing rows.
-- Importantly: Batch 17 grants NO SELECT on the checkpoint table to service_role.
-- We preserve that restriction and expose only four safe status fields.
BEGIN;

CREATE OR REPLACE FUNCTION public.read_shadow_growth_runtime_health_v1()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
 SELECT jsonb_build_object(
   'job_day', (SELECT j.run_day FROM public.shadow_growth_job_checkpoint j
               ORDER BY j.run_day DESC LIMIT 1),
   'job_status', (SELECT j.status FROM public.shadow_growth_job_checkpoint j
                  ORDER BY j.run_day DESC LIMIT 1),
   'ai_day', (SELECT a.target_day FROM public.shadow_growth_ai_reports a
              ORDER BY a.target_day DESC LIMIT 1),
   'ai_status', (SELECT a.status FROM public.shadow_growth_ai_reports a
                 ORDER BY a.target_day DESC LIMIT 1)
 );
$fn$;

REVOKE ALL ON FUNCTION public.read_shadow_growth_runtime_health_v1()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_shadow_growth_runtime_health_v1()
TO service_role;
COMMIT;

-- Read-only verification: all returned columns should be TRUE.
SELECT
 to_regprocedure('public.read_shadow_growth_runtime_health_v1()') IS NOT NULL AS health_rpc_exists,
 COALESCE((SELECT prosecdef FROM pg_proc
           WHERE oid=to_regprocedure('public.read_shadow_growth_runtime_health_v1()')),false) AS security_definer,
 has_function_privilege('service_role','public.read_shadow_growth_runtime_health_v1()','EXECUTE') AS service_allowed,
 NOT has_function_privilege('anon','public.read_shadow_growth_runtime_health_v1()','EXECUTE') AS anon_blocked,
 NOT has_function_privilege('authenticated','public.read_shadow_growth_runtime_health_v1()','EXECUTE') AS authenticated_blocked;
