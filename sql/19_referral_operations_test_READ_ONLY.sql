-- Read-only installation and accounting checks. No money, grants or requests created.
-- PASS is not an end-to-end test; canonical adapters are not installed yet.
WITH expected(signature) AS (VALUES
 ('public.shadow_referral_qualify_reader_v1(uuid,timestamptz,boolean)'),
 ('public.shadow_referral_transfer_debit_v1(uuid,text,numeric)'),
 ('public.shadow_referral_reverse_commission_v1(text,text,numeric)'),
 ('public.shadow_referral_page_offset_v1(integer)'),
 ('public.shadow_referral_overview_v1(uuid)'),
 ('public.shadow_referral_readers_page_v1(uuid,integer)'),
 ('public.shadow_referral_history_page_v1(uuid,integer,text)'),
 ('public.shadow_referral_rewards_page_v1(uuid,integer)'),
 ('public.shadow_referral_withdrawals_page_v1(uuid,integer)'),
 ('public.shadow_referral_admin_withdrawals_page_v1(integer,text)')
), installed AS (
 SELECT e.signature,p.oid,p.prosecdef,p.proconfig FROM expected e LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(e.signature)
), checks AS (
 SELECT 'function: '||signature test,oid IS NOT NULL passed FROM installed
 UNION ALL SELECT 'internal only: '||signature,coalesce(NOT prosecdef AND 'search_path=pg_catalog'=ANY(proconfig) AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE'),false) FROM installed
 UNION ALL SELECT 'referral disabled',EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled AND min_withdrawal_usd=10 AND page_size=10)
 UNION ALL SELECT 'reward policy disabled',EXISTS(SELECT 1 FROM public.shadow_referral_reward_policy_v1 WHERE id=1 AND NOT enabled)
 UNION ALL SELECT 'reward policy protected',coalesce((SELECT relrowsecurity AND relforcerowsecurity FROM pg_catalog.pg_class WHERE oid=to_regclass('public.shadow_referral_reward_policy_v1')),false)
  AND NOT has_table_privilege('anon','public.shadow_referral_reward_policy_v1','INSERT,UPDATE,DELETE') AND NOT has_table_privilege('authenticated','public.shadow_referral_reward_policy_v1','INSERT,UPDATE,DELETE') AND NOT has_table_privilege('service_role','public.shadow_referral_reward_policy_v1','INSERT,UPDATE,DELETE')
 UNION ALL SELECT 'reward ownership matches binding',NOT EXISTS(SELECT 1 FROM public.shadow_referral_reward_grants_v1 g JOIN public.shadow_referral_links_v1 l ON l.reader_id=g.reader_id WHERE g.reward_kind='reader' AND g.referrer_id<>l.referrer_id)
 UNION ALL SELECT 'no more than ten reader rewards',NOT EXISTS(SELECT 1 FROM public.shadow_referral_reward_grants_v1 WHERE reward_kind='reader' GROUP BY referrer_id HAVING count(*)>10)
 UNION ALL SELECT 'milestone requires ten reader rewards',NOT EXISTS(SELECT 1 FROM public.shadow_referral_reward_grants_v1 g WHERE g.reward_kind='milestone' AND (SELECT count(*) FROM public.shadow_referral_reward_grants_v1 a WHERE a.referrer_id=g.referrer_id AND a.reward_kind='reader')<>10)
 UNION ALL SELECT 'refund cap',NOT EXISTS(SELECT 1 FROM public.shadow_referral_commissions_v1 c JOIN public.shadow_referral_commission_reversals_v1 r ON r.commission_id=c.id GROUP BY c.id,c.commission_diamonds HAVING sum(r.reversed_diamonds)>c.commission_diamonds)
 UNION ALL SELECT 'refund ledger reconciled',NOT EXISTS(SELECT 1 FROM public.shadow_referral_commission_reversals_v1 r JOIN public.shadow_referral_commissions_v1 c ON c.id=r.commission_id JOIN public.shadow_referral_links_v1 l ON l.reader_id=c.reader_id LEFT JOIN public.shadow_referral_ledger_v1 e ON e.user_id=l.referrer_id AND e.event_kind='commission_reversal' AND e.source_key=r.refund_source_key WHERE e.id IS NULL OR e.balance_delta<>-r.reversed_diamonds)
 UNION ALL SELECT 'wallet ledger reconciled',NOT EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 w LEFT JOIN (SELECT user_id,sum(balance_delta) b,sum(reserved_delta) r FROM public.shadow_referral_ledger_v1 GROUP BY user_id) e USING(user_id) WHERE w.balance_diamonds<>coalesce(e.b,0) OR w.reserved_diamonds<>coalesce(e.r,0))
 UNION ALL SELECT 'reserved withdrawal reconciled',NOT EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 w LEFT JOIN (SELECT user_id,sum(diamonds) r FROM public.shadow_referral_withdrawal_requests_v1 WHERE status IN ('pending','processing') GROUP BY user_id) e USING(user_id) WHERE w.reserved_diamonds<>coalesce(e.r,0))
 UNION ALL SELECT 'no subminimum requests',NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_requests_v1 WHERE amount_usd<10 OR diamonds*usd_per_diamond<10)
 UNION ALL SELECT '10/page: '||signature,coalesce(position('LIMIT 10 OFFSET' in upper(pg_get_functiondef(oid)))>0,false) FROM installed WHERE signature LIKE '%_page_v1(%' AND signature NOT LIKE '%page_offset%'
)
SELECT test,CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END status FROM checks ORDER BY test;
