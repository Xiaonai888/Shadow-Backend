-- Security/metadata checks only; no account writes or activation.
WITH expected(sig,definer) AS (VALUES
 ('public.shadow_seller_admin_store_snapshot_v1(uuid)',false),
 ('public.shadow_seller_admin_read_server_v1(text,uuid,integer,text,text)',true),
 ('public.shadow_seller_admin_income_server_v1(uuid,text,integer)',true),
 ('public.shadow_seller_admin_status_v1(uuid,uuid,text,text,text)',false)
), f AS (SELECT e.*,p.oid,p.prosecdef,p.provolatile,p.proconfig,p.proacl,p.proowner FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)), checks AS (
 SELECT sig item,coalesce(oid IS NOT NULL AND prosecdef=definer AND proconfig @> ARRAY['search_path=pg_catalog'] AND provolatile::text=CASE WHEN sig LIKE '%admin_status_v1%' THEN 'v' ELSE 's' END AND has_function_privilege('service_role',oid,'EXECUTE')=definer AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),false) ok FROM f
 UNION ALL SELECT 'seller_policy_disabled',EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 UNION ALL SELECT 'admin_audit_rls_and_no_client_access',coalesce((SELECT relrowsecurity AND relforcerowsecurity AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE,TRUNCATE') FROM pg_class WHERE oid=to_regclass('public.shadow_seller_admin_actions_v1')),false)
 UNION ALL SELECT 'combined_episode_writer_present',to_regprocedure('public.shadow_seller_insert_author_earnings_v1(jsonb)') IS NOT NULL
 UNION ALL SELECT 'month_boundary_cambodia',('2026-12-01'::date::timestamp AT TIME ZONE 'Asia/Phnom_Penh')='2026-11-30 17:00:00+00'::timestamptz
 ) SELECT item,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END status FROM checks
 UNION ALL SELECT 'SUMMARY_batch_30',CASE WHEN bool_and(ok) THEN 'PASS' ELSE 'FAIL' END FROM checks ORDER BY item;
