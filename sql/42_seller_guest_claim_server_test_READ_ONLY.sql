-- Metadata-only installation and dependency check. No reader/payment writes.
WITH signatures(name,sig,server_only) AS (VALUES
 ('guest_claim_server','public.shadow_seller_guest_claim_server_v1(uuid,uuid,text)',true),
 ('guest_click_server','public.shadow_seller_guest_click_server_v1(text,uuid,text,timestamptz)',true),
 ('guest_claim_internal','public.shadow_seller_claim_guest_v1(text,uuid,uuid,text,boolean)',false),
 ('story_eligibility','public.shadow_seller_story_eligible_v1(uuid,uuid)',false),
 ('buyer_lock','public.shadow_seller_lock_buyer_v1(uuid)',false),
 ('reader_click_internal','public.shadow_seller_record_click_v1(uuid,uuid,uuid,text,boolean)',false)
), f AS (SELECT s.*,p.oid,p.prosecdef,p.proconfig,p.proowner,p.proacl FROM signatures s LEFT JOIN pg_proc p ON p.oid=to_regprocedure(s.sig)),
 required_columns(tbl,col,types) AS (VALUES
 ('users','created_at',ARRAY['timestamp with time zone']),('users','id',ARRAY['uuid']),('users','is_active',ARRAY['boolean']),
 ('episode_unlock_transactions','user_id',ARRAY['uuid']),('episode_unlock_transactions','story_id',ARRAY['uuid']),
 ('episode_unlocks','user_id',ARRAY['uuid']),('episode_unlocks','episode_id',ARRAY['uuid']),
 ('episodes','id',ARRAY['uuid']),('episodes','story_id',ARRAY['uuid']),
 ('stories','user_id',ARRAY['uuid']),('stories','is_shadow_exclusive',ARRAY['boolean']),
 ('stories','exclusive_status',ARRAY['text','character varying'])), checks AS (
 SELECT 'FUNCTION' category,name item,CASE WHEN oid IS NOT NULL AND prosecdef=server_only
 AND coalesce(proconfig @> ARRAY['search_path=pg_catalog'],false)
 AND has_function_privilege('service_role',oid,'EXECUTE')=server_only
 AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END status FROM f
 UNION ALL SELECT 'COLUMN',tbl||'.'||col,CASE WHEN EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('public.'||tbl) AND a.attname=col AND a.attnum>0 AND NOT a.attisdropped AND format_type(a.atttypid,NULL)=ANY(types)) THEN 'PASS' ELSE 'FAIL' END FROM required_columns
 UNION ALL SELECT 'POLICY','seller_disabled',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
) SELECT * FROM checks UNION ALL SELECT 'SUMMARY','batch_27_metadata_only',CASE WHEN bool_and(status='PASS') THEN 'PASS' ELSE 'FAIL' END FROM checks ORDER BY category,item;
