-- Internal finance reads: same shared balance; seller and referral income separated.
-- Verified actor must supply p_user. No API grants. Page limit 10.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_finance_overview_v1(p_user uuid)
RETURNS TABLE(balance_diamonds numeric,reserved_diamonds numeric,available_diamonds numeric,seller_net_diamonds numeric,referral_net_diamonds numeric,episode_net_diamonds numeric,pdf_net_usd numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH seller AS (
 SELECT coalesce(sum(w.credited_diamonds-coalesce(r.diamonds,0)),0) net,
 coalesce(sum(c.commission_amount-coalesce(r.native,0)) FILTER(WHERE c.sale_kind='episode'),0) episode,
 coalesce(sum(c.commission_amount-coalesce(r.native,0)) FILTER(WHERE c.sale_kind='pdf'),0) pdf
 FROM public.shadow_seller_wallet_credits_v1 w JOIN public.shadow_seller_commissions_v1 c ON c.id=w.commission_id
 LEFT JOIN LATERAL (SELECT sum(m.reversed_diamonds) diamonds,sum(x.reversed_commission_amount) native FROM public.shadow_seller_wallet_reversals_v1 m JOIN public.shadow_seller_commission_reversals_v1 x ON x.id=m.reversal_id WHERE m.commission_id=w.commission_id) r ON true
 WHERE w.seller_user_id=p_user
 ), ref AS (
 SELECT coalesce(sum(l.balance_delta),0) net FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=p_user AND l.event_kind IN ('commission','commission_reversal')
 AND NOT EXISTS(SELECT 1 FROM public.shadow_seller_wallet_credits_v1 c WHERE c.ledger_source_key=l.source_key AND c.seller_user_id=l.user_id AND l.event_kind='commission')
 AND NOT EXISTS(SELECT 1 FROM public.shadow_seller_wallet_reversals_v1 r JOIN public.shadow_seller_wallet_credits_v1 c ON c.commission_id=r.commission_id WHERE r.ledger_source_key=l.source_key AND c.seller_user_id=l.user_id AND l.event_kind='commission_reversal')
 )
 SELECT coalesce(w.balance_diamonds,0),coalesce(w.reserved_diamonds,0),coalesce(w.balance_diamonds-w.reserved_diamonds,0),s.net,r.net,s.episode,s.pdf
 FROM seller s CROSS JOIN ref r LEFT JOIN public.shadow_referral_wallets_v1 w ON w.user_id=p_user;
$$;
CREATE OR REPLACE FUNCTION public.shadow_seller_finance_history_v1(p_user uuid,p_page integer DEFAULT 1)
RETURNS TABLE(commission_id uuid,sale_kind text,story_id uuid,currency text,paid_amount numeric,commission_amount numeric,credited_diamonds numeric,reversed_native numeric,reversed_diamonds numeric,purchased_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH page AS MATERIALIZED (
 SELECT c.id,c.sale_kind,c.story_id,c.currency,c.paid_amount,c.commission_amount,c.purchased_at,w.credited_diamonds
 FROM public.shadow_seller_commissions_v1 c JOIN public.shadow_seller_wallet_credits_v1 w ON w.commission_id=c.id
 WHERE c.seller_user_id=p_user AND w.seller_user_id=p_user ORDER BY c.purchased_at DESC,c.id DESC LIMIT 10 OFFSET public.shadow_referral_page_offset_v1(p_page)
 )
 SELECT p.id,p.sale_kind,p.story_id,p.currency,p.paid_amount,p.commission_amount,p.credited_diamonds,coalesce(r.native,0),coalesce(r.diamonds,0),p.purchased_at
 FROM page p LEFT JOIN LATERAL (SELECT sum(x.reversed_commission_amount) native,sum(m.reversed_diamonds) diamonds FROM public.shadow_seller_wallet_reversals_v1 m JOIN public.shadow_seller_commission_reversals_v1 x ON x.id=m.reversal_id WHERE m.commission_id=p.id) r ON true
 ORDER BY p.purchased_at DESC,p.id DESC;
$$;
REVOKE ALL ON FUNCTION public.shadow_seller_finance_overview_v1(uuid),public.shadow_seller_finance_history_v1(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
-- READ ONLY test: metadata and arithmetic only. No user records inserted.
WITH expected_tables(name) AS (VALUES ('shadow_seller_wallet_credits_v1'),('shadow_seller_wallet_reversals_v1')),
 expected_functions(sig) AS (VALUES
 ('public.shadow_seller_wallet_quote_v1(text,numeric,numeric)'),('public.shadow_seller_wallet_reversal_delta_v1(numeric,numeric,numeric,numeric,numeric)'),
 ('public.shadow_seller_settle_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean,numeric,text)'),
 ('public.shadow_seller_reverse_settlement_v1(text,text,text,numeric)'),('public.shadow_seller_finance_overview_v1(uuid)'),('public.shadow_seller_finance_history_v1(uuid,integer)')),
 dependencies(sig) AS (VALUES ('public.shadow_referral_apply_ledger_v1(uuid,text,text,numeric,numeric)'),('public.shadow_referral_record_commission_v1(text,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean)'),('public.shadow_referral_page_offset_v1(integer)'),('public.shadow_seller_resolve_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean)'),('public.shadow_seller_activate_attribution_v1(uuid,uuid,uuid,boolean)')),
 checks AS (
 SELECT 'TABLE_SECURITY'::text category,e.name item,CASE WHEN c.oid IS NULL THEN 'MISSING' WHEN c.relrowsecurity AND c.relforcerowsecurity AND NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND has_table_privilege('service_role',c.oid,'SELECT') AND NOT has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee=0) THEN 'PASS' ELSE 'FAIL' END status FROM expected_tables e LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||e.name)
 UNION ALL SELECT 'FUNCTION_SECURITY',e.sig,CASE WHEN p.oid IS NULL THEN 'MISSING' WHEN NOT p.prosecdef AND coalesce(p.proconfig @> ARRAY['search_path=pg_catalog'],false) AND NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT has_function_privilege('service_role',p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END FROM expected_functions e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 UNION ALL SELECT 'DEPENDENCY',sig,CASE WHEN to_regprocedure(sig) IS NOT NULL THEN 'PASS' ELSE 'MISSING' END FROM dependencies
 UNION ALL SELECT 'POLICY','seller_disabled',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','diamond_identity',CASE WHEN public.shadow_seller_wallet_quote_v1('DIAMOND',0.8,NULL)=0.8 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','usd_hypothetical_rate_only',CASE WHEN public.shadow_seller_wallet_quote_v1('USD',0.399,0.01)=39.9 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','usd_rounding',CASE WHEN public.shadow_seller_wallet_quote_v1('USD',0.1,0.03)=3.33333333 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','partial_refund_first',CASE WHEN public.shadow_seller_wallet_reversal_delta_v1(1,3,0,1,0)=0.33333333 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','partial_refund_second',CASE WHEN public.shadow_seller_wallet_reversal_delta_v1(1,3,1,1,0.33333333)=0.33333334 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH','partial_refund_final',CASE WHEN public.shadow_seller_wallet_reversal_delta_v1(1,3,2,1,0.66666667)=0.33333333 THEN 'PASS' ELSE 'FAIL' END
 )
SELECT category,item,status FROM checks UNION ALL SELECT 'SUMMARY','batch_05_metadata_and_math_only',CASE WHEN bool_and(status='PASS') THEN 'PASS' ELSE 'FAIL' END FROM checks ORDER BY category,item;
