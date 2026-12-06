-- Metadata only; no live readers, payments or policy changes.
WITH signatures(sig,server_only) AS (VALUES
 ('public.shadow_seller_reader_tracking_server_v1(text,uuid,uuid,text,uuid,timestamptz)',true),
 ('public.shadow_seller_guest_click_server_v1(text,uuid,text,timestamptz)',true),
 ('public.shadow_seller_guest_claim_server_v1(uuid,uuid,text)',true),
 ('public.shadow_seller_public_server_v1(text,uuid,uuid)',true),
 ('public.shadow_seller_record_interest_v1(uuid,uuid,uuid,boolean)',false),
 ('public.shadow_seller_lock_buyer_v1(uuid)',false),
 ('public.shadow_seller_story_eligible_v1(uuid,uuid)',false)
), checks AS (
 SELECT 'FUNCTION_SECURITY' category,sig item,coalesce(p.oid IS NOT NULL AND p.prosecdef=server_only
 AND p.proconfig @> ARRAY['search_path=pg_catalog']
 AND has_function_privilege('service_role',p.oid,'EXECUTE')=server_only
 AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
 AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),false) ok
 FROM signatures s LEFT JOIN pg_proc p ON p.oid=to_regprocedure(s.sig)
 UNION ALL SELECT 'POLICY','seller remains disabled',EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 UNION ALL SELECT 'DEPENDENCY','record_episode_view_v2 exists',EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='record_episode_view_v2')
 UNION ALL SELECT 'DEPENDENCY','episode access context exists',EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='get_public_episode_access_context_v1')
 UNION ALL SELECT 'COLUMN',r.tbl||'.'||r.col,EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('public.'||r.tbl) AND a.attname=r.col AND a.attnum>0 AND NOT a.attisdropped)
 FROM (VALUES ('users','date_of_birth'),('users','is_active'),('stories','is_shadow_exclusive'),('stories','exclusive_status'),('episodes','is_adult'),('episodes','first_published_at'),('episodes','scheduled_at'),('episodes','deleted_at'),('episodes','status')) r(tbl,col)
)
SELECT category,item,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END status FROM checks
UNION ALL SELECT 'SUMMARY','batch_28_metadata_only',CASE WHEN bool_and(ok) THEN 'PASS' ELSE 'FAIL' END FROM checks ORDER BY category,item;
