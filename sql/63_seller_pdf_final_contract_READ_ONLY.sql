-- One row only, avoids the Supabase SQL Editor 100-row export limit.
-- No payment rows, buyer identities, tokens, function bodies or writes.
WITH rels AS (
 SELECT c.oid,c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m') AND
 (c.relname IN ('author_store_orders','author_store_order_items','author_store_products','author_revenue_settings','shadow_binance_purchase_orders','shadow_referral_policy_v1','shadow_referral_wallets_v1','shadow_referral_ledger_v1','shadow_seller_pdf_story_links_v1') OR
 c.relname ~* '(author_store.*(income|withdraw|grant|access|refund|settle|payment|pdf)|pdf.*(grant|entitlement|purchase|refund)|diamond.*(rate|config))')
), details AS (
 SELECT r.relname,jsonb_build_object(
 'kind',r.relkind,
 'columns',(SELECT jsonb_object_agg(a.attname,format_type(a.atttypid,a.atttypmod)||CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END) FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped),
 'constraints',(SELECT jsonb_object_agg(k.conname,pg_get_constraintdef(k.oid)) FROM pg_constraint k WHERE k.conrelid=r.oid AND k.contype IN ('p','u','f','c')),
 'triggers',(SELECT jsonb_object_agg(t.tgname,pg_get_triggerdef(t.oid)) FROM pg_trigger t WHERE t.tgrelid=r.oid AND NOT t.tgisinternal),
 'unique_indexes',(SELECT jsonb_object_agg(i.relname,pg_get_indexdef(x.indexrelid)) FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid WHERE x.indrelid=r.oid AND x.indisunique)
 ) AS contract FROM rels r
), f AS (
 SELECT p.oid,p.proname,pg_get_function_identity_arguments(p.oid) AS args,pg_get_function_result(p.oid) AS result
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND
 p.proname ~* '(author_store.*(pay|income|refund|withdraw|settle)|pdf.*(purchase|grant|refund|settle)|diamond.*rate|seller_settle_commission|seller_reverse_settlement)'
), pdf_rpc AS (
 SELECT to_regprocedure('public.shadow_seller_public_pdf_server_v1(text,uuid,uuid)') AS oid
)
SELECT
 (SELECT jsonb_object_agg(relname,contract) FROM details) AS payment_schema,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('name',proname,'args',args,'result',result) ORDER BY proname,args),'[]'::jsonb) FROM f) AS payment_rpcs,
 (SELECT jsonb_build_object('enabled',enabled,'author_mode',author_eligibility_mode,'discount_mode',seller_discount_eligibility_mode,'pdf_bps',pdf_commission_bps) FROM public.shadow_seller_policy_v1 WHERE id=1) AS seller_policy,
 (SELECT count(*) FROM public.shadow_seller_pdf_story_links_v1 WHERE enabled) AS enabled_mapping_count,
 (SELECT count(*) FROM public.shadow_seller_pdf_story_links_v1 l WHERE l.enabled AND NOT EXISTS(SELECT 1 FROM public.stories s JOIN public.author_pages ap ON ap.id=s.author_id AND ap.user_id=s.user_id AND ap.status='active' JOIN public.users u ON u.id=s.user_id AND u.is_active IS TRUE JOIN public.author_store_products p ON p.id=l.product_id AND p.author_page_id=ap.id AND p.user_id=u.id AND p.product_type='pdf' AND p.status='active' WHERE s.id=l.story_id AND s.author_id=l.author_page_id AND s.user_id=l.author_user_id AND s.status='published' AND s.deleted_at IS NULL)) AS stale_mapping_count,
 (SELECT diamond_to_usd_rate FROM public.author_revenue_settings WHERE id=1) AS current_author_rate_reference_only,
 (SELECT CASE WHEN p.oid IS NULL THEN 'MISSING' WHEN p.prosecdef AND p.provolatile='s' AND p.proconfig @> ARRAY['search_path=pg_catalog'] AND has_function_privilege('service_role',p.oid,'EXECUTE') AND NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END FROM pdf_rpc x LEFT JOIN pg_proc p ON p.oid=x.oid) AS pdf_public_rpc_security,
 'PENDING: atomic PDF settlement/refund and staging purchase not proven' AS release_status;
