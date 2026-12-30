BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_aic_readiness_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
 SELECT NOT EXISTS (SELECT 1 FROM unnest(ARRAY['shadow_ai_content_categories','shadow_ai_content_library','shadow_ai_content_settings','shadow_ai_content_budget','shadow_ai_content_usage','shadow_ai_content_media']) AS t(name) WHERE NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=t.name AND c.relrowsecurity))
 AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['shadow_aic_mutate_v1','shadow_aic_budget_reserve_v1','shadow_aic_budget_finish_v1','shadow_aic_attach_media_v1','shadow_aic_archive_expired_v1']) AS f(name) WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f.name AND has_function_privilege('service_role',p.oid,'EXECUTE') AND NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')));
$$;
REVOKE ALL ON FUNCTION public.shadow_aic_readiness_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_readiness_v1() TO service_role;
COMMIT;
