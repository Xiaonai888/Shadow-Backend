-- Metadata only. PASS/FAIL checks for Batch 25+26; INFO rows inventory the
-- canonical activity/payment proof needed before authenticated attribution.
-- No customer rows, secrets, guest digests, or balance changes.
WITH signatures(name,sig,server_only) AS (VALUES
 ('public_storefront','public.shadow_seller_public_server_v1(text,uuid,uuid)',true),
 ('guest_click','public.shadow_seller_guest_click_server_v1(text,uuid,text,timestamptz)',true),
 ('guest_remember_internal','public.shadow_seller_remember_guest_v1(text,timestamptz,uuid,uuid,boolean)',false),
 ('guest_claim_internal','public.shadow_seller_claim_guest_v1(text,uuid,uuid,text,boolean)',false),
 ('story_eligibility_internal','public.shadow_seller_story_eligible_v1(uuid,uuid)',false),
 ('reader_click_internal','public.shadow_seller_record_click_v1(uuid,uuid,uuid,text,boolean)',false),
 ('reader_interest_internal','public.shadow_seller_record_interest_v1(uuid,uuid,uuid,boolean)',false)
), f AS (
 SELECT s.*,p.oid,p.prosecdef,p.proconfig,p.proacl,p.proowner FROM signatures s LEFT JOIN pg_proc p ON p.oid=to_regprocedure(s.sig)
), checks AS (
 SELECT 'FUNCTION_SECURITY' category,name item,CASE WHEN oid IS NOT NULL AND prosecdef=server_only
 AND coalesce(proconfig @> ARRAY['search_path=pg_catalog'],false)
 AND has_function_privilege('service_role',oid,'EXECUTE')=server_only
 AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END status,sig detail FROM f
 UNION ALL SELECT 'POLICY','seller_disabled',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END,'No launch in this batch'
 UNION ALL SELECT 'COLUMN',r.col,CASE WHEN EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('public.stories') AND a.attname=r.col AND a.attnum>0 AND NOT a.attisdropped AND (r.type_name IS NULL OR a.atttypid=to_regtype(r.type_name))) THEN 'PASS' ELSE 'FAIL' END,'Exclusive visibility guard' FROM (VALUES ('is_shadow_exclusive','boolean'),('exclusive_status',NULL)) r(col,type_name)
), inventory AS (
 SELECT 'ACTIVITY_SCHEMA' category,c.relname||'.'||a.attname item,'INFO' status,format_type(a.atttypid,a.atttypmod) detail
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m') AND a.attnum>0 AND NOT a.attisdropped
 AND (c.relname IN ('reading_progress','episode_unlocks','episode_unlock_transactions','author_store_products') OR c.relname ~* '(episode.*view|view.*episode|reader.*story.*daily|reader.*episode.*daily|reading.*history|story.*(pdf|product)|(pdf|product).*story)')
 AND a.attname ~* '(id|date|time|_at$|mode|status|state|kind|type|price|amount|currency|count|percent|qualified)'
 UNION ALL SELECT 'ACTIVITY_FUNCTION',p.proname,'INFO',pg_get_function_identity_arguments(p.oid)
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('record_episode_view_v2','get_public_episode_access_context_v1')
 UNION ALL SELECT 'PDF_FOREIGN_KEY',c.relname||'.'||k.conname,'INFO',pg_get_constraintdef(k.oid)
 FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE k.contype='f' AND (k.conrelid=to_regclass('public.author_store_products') OR k.confrelid=to_regclass('public.author_store_products'))
)
SELECT * FROM checks UNION ALL SELECT 'SUMMARY','batch_26_metadata_only',CASE WHEN bool_and(status='PASS') THEN 'PASS' ELSE 'FAIL' END,'INFO rows are not tests' FROM checks
UNION ALL SELECT * FROM inventory ORDER BY category,item;
