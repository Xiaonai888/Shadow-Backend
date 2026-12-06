-- Run only on staging after 64 and 65. Metadata and pure math, not proof of live settlement.
WITH f(sig) AS (VALUES
 ('public.shadow_seller_pdf_snapshot_aba_v1(uuid)'),
 ('public.shadow_seller_pdf_settle_aba_v1(uuid,text,numeric,text,timestamptz)')),
tables(name) AS (VALUES ('shadow_seller_pdf_checkout_snapshot_v1'),('shadow_seller_pdf_order_allocations_v1')),
checks AS (
 SELECT 'SECURITY' category,sig item,CASE WHEN p.oid IS NULL THEN 'MISSING' WHEN NOT p.prosecdef AND coalesce(p.proconfig @> ARRAY['search_path=pg_catalog'],false)
 AND NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END status FROM f LEFT JOIN pg_proc p ON p.oid=to_regprocedure(sig)
 UNION ALL SELECT 'SECURITY',name,CASE WHEN c.oid IS NULL THEN 'MISSING' WHEN c.relrowsecurity AND c.relforcerowsecurity AND NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) x WHERE x.grantee=0) THEN 'PASS' ELSE 'FAIL' END FROM tables LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||name)
 UNION ALL SELECT 'DEPENDENCY','reader_downloads',CASE WHEN to_regclass('public.author_store_reader_downloads') IS NOT NULL THEN 'PASS' ELSE 'MISSING' END
 UNION ALL SELECT 'MATH','5 USD -> 0.50 USD -> 50 diamonds',CASE WHEN public.shadow_seller_wallet_quote_v1('USD',public.shadow_seller_commission_amount_v1('pdf','same_as_referral',5,5,4.50),0.01)=50 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','50 percent excluded',CASE WHEN public.shadow_seller_commission_amount_v1('pdf','same_as_referral',10,5,4.50)=0 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','3.99 USD requires fractional-cent handling',CASE WHEN 3.99::numeric*0.10<>round(3.99::numeric*0.10,2) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','full refund reverses original wallet credit',CASE WHEN public.shadow_seller_wallet_reversal_delta_v1(50,5,0,5,0)=50 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'POLICY','seller disabled',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'REVIEW' END
 UNION ALL SELECT 'RELEASE','staging flag absent',CASE WHEN current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on' THEN 'PASS' ELSE 'REVIEW' END
 UNION ALL SELECT 'RELEASE','canonical ABA integration','PENDING'
 UNION ALL SELECT 'RELEASE','canonical Binance/manual settlement and refund','PENDING'
 UNION ALL SELECT 'RELEASE','fractional-cent author payout handling','PENDING'
 UNION ALL SELECT 'RELEASE','refund debt recovery and payout concurrency','PENDING'
) SELECT * FROM checks ORDER BY category,item;
