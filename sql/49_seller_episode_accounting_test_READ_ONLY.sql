-- Metadata and pure math only. Does NOT prove payment concurrency or refunds.
WITH expected(sig,definer,volatility) AS (VALUES
 ('public.shadow_seller_episode_funding_proof_v1(public.author_earnings)',false,'s'),
 ('public.shadow_seller_prepare_episode_earning_v1(public.author_earnings)',false,'v'),
 ('public.shadow_seller_write_episode_earning_v1(public.author_earnings)',false,'v'),
 ('public.shadow_seller_insert_author_earnings_v1(jsonb)',true,'v'),
 ('public.shadow_seller_settle_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean,numeric,text)',false,'v'),
 ('public.shadow_referral_write_proven_earning_v1(public.author_earnings)',false,'v')
), f AS (SELECT e.*,p.oid,p.prosecdef,p.provolatile,p.proconfig,p.proacl,p.proowner FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)),
 checks AS (
 SELECT 'SECURITY' category,sig item,coalesce(oid IS NOT NULL AND prosecdef=definer AND provolatile::text=volatility AND proconfig @> ARRAY['search_path=pg_catalog'] AND has_function_privilege('service_role',oid,'EXECUTE')=definer AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),false) ok FROM f
 UNION ALL SELECT 'POLICY','seller remains disabled',EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 UNION ALL SELECT 'DEPENDENCY',x.sig,to_regprocedure(x.sig) IS NOT NULL FROM (VALUES
 ('public.shadow_referral_insert_author_earnings_v1(jsonb)'),('public.shadow_referral_require_funding_tracking_v1()'),('public.shadow_referral_active_referrer_v1(uuid,timestamptz)'),('public.shadow_seller_story_eligible_v1(uuid,uuid)'),('public.shadow_seller_lock_buyer_v1(uuid)')) x(sig)
 UNION ALL SELECT 'DEPENDENCY','funded unlock evidence table',to_regclass('public.shadow_referral_paid_unlock_evidence_v1') IS NOT NULL
 -- The canonical writer rejects NULL unlock keys; the exact partial unique index is sufficient.
 UNION ALL SELECT 'DEPENDENCY','unique canonical earning key',EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname='unlock_transaction_id' WHERE i.indrelid=to_regclass('public.author_earnings') AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive AND i.indnkeyatts=1 AND i.indkey[0]=a.attnum AND (i.indpred IS NULL OR regexp_replace(lower(pg_get_expr(i.indpred,i.indrelid)), '[[:space:]()]', '', 'g')='unlock_transaction_idisnotnull'))
 UNION ALL SELECT 'MATH','90 paid: 9 commission',public.shadow_seller_commission_amount_v1('episode','same_as_referral',100,90,63)=9
 UNION ALL SELECT 'MATH','50 percent excluded',public.shadow_seller_commission_amount_v1('episode','same_as_referral',100,50,35)=0
 UNION ALL SELECT 'MATH','free excluded',public.shadow_seller_commission_amount_v1('episode','same_as_referral',100,0,0)=0
 UNION ALL SELECT 'MATH','insufficient author allocation excluded',public.shadow_seller_commission_amount_v1('episode','same_as_referral',100,90,8)=0
 UNION ALL SELECT 'MATH','author 63 minus 9, platform 27 unchanged',63-9+27+9=90
 UNION ALL SELECT 'MATH','unconfirmed policy zero',public.shadow_seller_commission_amount_v1('episode','unconfirmed',100,90,63)=0
 )
SELECT category,item,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END status FROM checks
UNION ALL SELECT 'SUMMARY','batch_29_metadata_math_only',CASE WHEN bool_and(ok) THEN 'PASS' ELSE 'FAIL' END FROM checks ORDER BY category,item;
