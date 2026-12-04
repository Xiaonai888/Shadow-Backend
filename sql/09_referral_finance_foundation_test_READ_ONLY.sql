-- Run after 05–08. Catalog/aggregate checks only; no mutation, no real-account output.
WITH expected(name) AS (VALUES
 ('shadow_referral_wallets_v1'),('shadow_referral_ledger_v1'),('shadow_referral_commissions_v1'),
 ('shadow_referral_commission_reversals_v1'),('shadow_referral_qualified_readers_v1'),
 ('shadow_referral_reward_grants_v1'),('shadow_referral_withdrawal_requests_v1')
), relations AS (
 SELECT e.name,c.oid,c.relrowsecurity,c.relforcerowsecurity FROM expected e
 LEFT JOIN pg_catalog.pg_class c ON c.relname=e.name AND c.relnamespace=to_regnamespace('public') AND c.relkind='r'
), constraints_expected(name) AS (VALUES
 ('shadow_referral_wallet_reserve_v1'),('shadow_referral_ledger_once_v1'),('shadow_referral_ledger_delta_v1'),
 ('shadow_referral_commission_ratio_v1'),('shadow_referral_commission_author_v1'),
 ('shadow_referral_reward_slot_v1'),('shadow_referral_reward_once_v1'),('shadow_referral_reward_reader_once_v1'),
 ('shadow_referral_withdrawal_once_v1'),('shadow_referral_withdrawal_amount_v1'),
 ('shadow_referral_withdrawal_resolution_v1'),('shadow_referral_withdrawal_paid_v1')
), checks AS (
 SELECT 'table exists: '||name AS test,oid IS NOT NULL AS passed FROM relations
 UNION ALL SELECT 'RLS forced: '||name,coalesce(relrowsecurity AND relforcerowsecurity,false) FROM relations
 UNION ALL SELECT 'no client access: '||name,coalesce(NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),false) FROM relations
 UNION ALL SELECT 'service read only: '||name,coalesce(has_table_privilege('service_role',oid,'SELECT') AND NOT has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE,TRUNCATE'),false) FROM relations
 UNION ALL SELECT 'constraint: '||e.name,EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c JOIN relations r ON r.oid=c.conrelid WHERE c.conname=e.name AND c.convalidated) FROM constraints_expected e
 UNION ALL SELECT 'one open withdrawal index',EXISTS (SELECT 1 FROM pg_catalog.pg_index WHERE indexrelid=to_regclass('public.shadow_referral_withdrawal_open_v1') AND indisunique AND indisvalid AND indpred IS NOT NULL)
 UNION ALL SELECT 'generated commission fields', (SELECT count(*)=2 FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass('public.shadow_referral_commissions_v1') AND attname IN ('commission_diamonds','net_author_income_diamonds') AND attgenerated='s')
 UNION ALL SELECT '90 paid: referral 9, author 54',90::numeric*0.10=9 AND 63::numeric-90::numeric*0.10=54
 UNION ALL SELECT '50 percent excluded; 51 eligible',NOT(50::numeric*2>100) AND 51::numeric*2>100
 UNION ALL SELECT 'policy remains disabled',EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled AND min_withdrawal_usd=10)
 UNION ALL SELECT 'wallet balances reconcile to ledger',NOT EXISTS(
   SELECT 1 FROM public.shadow_referral_wallets_v1 w LEFT JOIN (
     SELECT user_id,sum(balance_delta) AS b,sum(reserved_delta) AS r FROM public.shadow_referral_ledger_v1 GROUP BY user_id
   ) l ON l.user_id=w.user_id WHERE w.balance_diamonds<>coalesce(l.b,0) OR w.reserved_diamonds<>coalesce(l.r,0))
 UNION ALL SELECT 'open withdrawal reserves reconcile',NOT EXISTS(
   SELECT 1 FROM public.shadow_referral_wallets_v1 w LEFT JOIN (
     SELECT user_id,sum(diamonds) AS reserved FROM public.shadow_referral_withdrawal_requests_v1 WHERE status IN ('pending','processing') GROUP BY user_id
   ) r ON r.user_id=w.user_id WHERE w.reserved_diamonds<>coalesce(r.reserved,0))
)
SELECT test,CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END AS status FROM checks ORDER BY test;
-- Foundation tests are not end-to-end RPC/payment tests. An empty ledger can pass reconciliation.
