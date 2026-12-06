-- Metadata and disabled-policy checks only. No user or business data changes.
WITH expected(sig,definer,volatility,service_execute) AS (VALUES
 ('public.shadow_seller_story_eligible_v1(uuid,uuid)',false,'s',false),
 ('public.shadow_seller_story_catalog_server_v1(text,uuid,uuid,jsonb)',true,'v',true)
), funcs AS (SELECT e.*,to_regprocedure(e.sig) oid FROM expected e),
 required_columns(tbl,col) AS (VALUES
 ('users','id'),('users','is_active'),('users','date_of_birth'),
 ('author_pages','id'),('author_pages','user_id'),('author_pages','status'),
 ('stories','id'),('stories','author_id'),('stories','user_id'),('stories','status'),('stories','deleted_at'),('stories','is_adult'),('stories','title'),('stories','cover_url'),('stories','story_type'),('stories','story_language'),('stories','story_status'),('stories','total_episodes'),('stories','total_views'),
 ('episodes','id'),('episodes','story_id'),('episodes','episode_number'),('episodes','status'),('episodes','deleted_at'),('episodes','is_adult'),('episodes','first_published_at'),('episodes','scheduled_at')
), checks AS (
 SELECT 'FUNCTION' category,f.sig item,coalesce(p.prosecdef=f.definer AND p.provolatile::text=f.volatility AND p.proconfig @> ARRAY['search_path=pg_catalog'],false) ok FROM funcs f LEFT JOIN pg_proc p ON p.oid=f.oid
 UNION ALL SELECT 'PERMISSION',f.sig,coalesce(has_function_privilege('service_role',f.oid,'EXECUTE')=f.service_execute AND NOT has_function_privilege('anon',f.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',f.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),false) FROM funcs f LEFT JOIN pg_proc p ON p.oid=f.oid
 UNION ALL SELECT 'COLUMN',r.tbl||'.'||r.col,EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('public.'||r.tbl) AND a.attname=r.col AND a.attnum>0 AND NOT a.attisdropped) FROM required_columns r
 UNION ALL SELECT 'DEPENDENCY',d.sig,to_regprocedure(d.sig) IS NOT NULL FROM (VALUES ('public.shadow_seller_require_enabled_v1()'),('public.shadow_seller_lock_owned_store_v1(uuid,uuid)'),('public.shadow_seller_save_book_v1(uuid,uuid,uuid,text,text,integer,uuid[],boolean)'),('public.shadow_seller_catalog_server_v1(text,uuid,uuid,jsonb)'),('public.shadow_seller_read_server_v1(text,uuid,integer)')) d(sig)
 UNION ALL SELECT 'POLICY','seller remains disabled',EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 UNION ALL SELECT 'POLICY','disabled eligibility is false',public.shadow_seller_story_eligible_v1(NULL,NULL) IS FALSE
)
SELECT category,item,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END result FROM checks
UNION ALL SELECT 'SUMMARY','metadata only',CASE WHEN bool_and(ok) THEN 'PASS' ELSE 'FAIL' END FROM checks ORDER BY category,item;
