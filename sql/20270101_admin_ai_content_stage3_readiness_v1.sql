-- Shadow AI Content Stage 3 readiness (read-only, service role only).
-- Run AFTER the reservation, destination, publish and recovery migrations.
-- Does not enable any worker, alter a content record, or publish to Facebook.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_aic_stage3_readiness_v1()
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog, public
AS $readiness$
  SELECT
    -- Both durable Stage 3 tables must be private and RLS-enabled.
    (SELECT count(*)=2 AND coalesce(bool_and(
      c.relrowsecurity
      AND has_table_privilege('service_role',c.oid,'SELECT')
      AND NOT has_table_privilege('anon',c.oid,'SELECT')
      AND NOT has_table_privilege('authenticated',c.oid,'SELECT')
    ),false)
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND c.relname IN ('shadow_ai_content_post_jobs','shadow_ai_content_destinations'))
    AND
    -- Provider submission, reservation and recovery functions remain service-role only.
    (SELECT count(DISTINCT p.proname)=4 AND coalesce(bool_and(
       has_function_privilege('service_role',p.oid,'EXECUTE')
       AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
       AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
     ),false)
     FROM pg_catalog.pg_proc p
     JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public'
       AND p.proname IN (
         'shadow_aic_reserve_slot_v1','shadow_aic_publish_claim_v1',
         'shadow_aic_publish_finish_v1','shadow_aic_recover_v1'
       ));
$readiness$;
REVOKE ALL ON FUNCTION public.shadow_aic_stage3_readiness_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_stage3_readiness_v1() TO service_role;
COMMIT;
