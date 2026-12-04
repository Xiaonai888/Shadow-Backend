-- Run after 0901–0904, before enabling the Admin Auto Post runtime.
-- Adds a read-only readiness RPC. No production rows are changed, claimed or deleted.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_aap_readiness_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
WITH tables(name, oid) AS (
  VALUES
    ('posts', to_regclass('public.shadow_admin_auto_posts')),
    ('targets', to_regclass('public.shadow_admin_auto_post_targets')),
    ('history', to_regclass('public.shadow_admin_auto_post_history'))
), functions(name, oid, allow_service) AS (
  VALUES
    ('refresh', to_regprocedure('public.shadow_aap_refresh_v1(uuid)'), false),
    ('create', to_regprocedure('public.shadow_aap_create_v1(uuid,uuid,text,text,text,jsonb,jsonb,text,timestamptz)'), true),
    ('action', to_regprocedure('public.shadow_aap_action_v1(uuid,uuid,integer,text,timestamptz,text[])'), true),
    ('list', to_regprocedure('public.shadow_aap_list_v1(text,text,text,text,integer,integer,date)'), true),
    ('claim', to_regprocedure('public.shadow_aap_claim_v1()'), true),
    ('finish', to_regprocedure('public.shadow_aap_finish_v1(uuid,text,uuid,text,text,text)'), true),
    ('expire', to_regprocedure('public.shadow_aap_expire_claims_v1()'), true),
    ('unreferenced', to_regprocedure('public.shadow_aap_unreferenced_media_v1(text[])'), true)
), checks(name, passed) AS (
  SELECT 'table_' || t.name, coalesce(c.relkind = 'r' AND c.relrowsecurity
    AND has_table_privilege('service_role',t.oid,'SELECT')
    AND NOT has_table_privilege('service_role',t.oid,'INSERT,UPDATE,DELETE,TRUNCATE')
    AND NOT has_table_privilege('anon',t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT has_table_privilege('authenticated',t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),false)
  FROM tables t LEFT JOIN pg_class c ON c.oid=t.oid
  UNION ALL
  SELECT 'rpc_' || f.name, coalesce(p.prosecdef
    AND has_function_privilege('service_role',f.oid,'EXECUTE')=f.allow_service
    AND NOT has_function_privilege('anon',f.oid,'EXECUTE')
    AND NOT has_function_privilege('authenticated',f.oid,'EXECUTE'),false)
  FROM functions f LEFT JOIN pg_proc p ON p.oid=f.oid
  UNION ALL
  SELECT 'media_guard', EXISTS (
    SELECT 1 FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.shadow_admin_auto_posts')
    AND t.tgname='shadow_aap_media_attach_guard_v1' AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')
    AND t.tgfoid=to_regprocedure('public.shadow_aap_media_attach_guard_v1()')
  )
  UNION ALL
  SELECT 'media_index', EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('public.shadow_aap_media_reference_idx') AND i.indrelid=to_regclass('public.shadow_admin_auto_posts') AND i.indisvalid AND i.indisready)
  UNION ALL
  SELECT 'history_index', EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('public.shadow_aap_history_global_idx') AND i.indrelid=to_regclass('public.shadow_admin_auto_post_history') AND i.indisvalid AND i.indisready)
  UNION ALL
  SELECT 'due_index', EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('public.shadow_aap_due_idx') AND i.indrelid=to_regclass('public.shadow_admin_auto_posts') AND i.indisvalid AND i.indisready)
)
SELECT jsonb_agg(jsonb_build_object('name',name,'passed',passed) ORDER BY name) FROM checks;
$$;
REVOKE ALL ON FUNCTION public.shadow_aap_readiness_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_aap_readiness_v1() TO service_role;
COMMIT;

-- SQL Editor result: one PASS or FAIL per check. Does not send posts.
SELECT item->>'name' AS check_name,
       CASE WHEN item->'passed'='true'::jsonb THEN 'PASS' ELSE 'FAIL' END AS result
FROM jsonb_array_elements(public.shadow_aap_readiness_v1()) AS rows(item)
ORDER BY check_name;
