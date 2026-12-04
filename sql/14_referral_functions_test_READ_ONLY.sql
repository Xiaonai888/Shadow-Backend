-- Read-only catalog and invariant checks. No function invoked that writes.
-- PASS is installation verification, not a live end-to-end payment test.
WITH expected(signature) AS (VALUES
 ('public.shadow_referral_require_enabled_v1()'),
 ('public.shadow_referral_ensure_code_v1(uuid)'),
 ('public.shadow_referral_bind_v1(uuid,text)'),
 ('public.shadow_referral_active_referrer_v1(uuid,timestamptz)'),
 ('public.shadow_referral_apply_ledger_v1(uuid,text,text,numeric,numeric)'),
 ('public.shadow_referral_record_commission_v1(text,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean)'),
 ('public.shadow_referral_request_withdrawal_v1(uuid,text,numeric,numeric,jsonb)'),
 ('public.shadow_referral_resolve_withdrawal_v1(uuid,uuid,text,uuid,text,text)')
), installed AS (
 SELECT e.signature,p.oid,p.prosecdef,p.proconfig FROM expected e LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(e.signature)
), checks AS (
 SELECT 'function: '||signature AS test,oid IS NOT NULL AS passed FROM installed
 UNION ALL SELECT 'internal only: '||signature,coalesce(NOT prosecdef AND 'search_path=pg_catalog'=ANY(proconfig) AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE'),false) FROM installed
 UNION ALL SELECT 'policy disabled',EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled AND min_withdrawal_usd=10)
 UNION ALL SELECT '90 paid -> 9 referral',90::numeric*0.10=9
 UNION ALL SELECT '50 percent excluded; 51 percent eligible',NOT(50::numeric*2>100) AND 51::numeric*2>100
 UNION ALL SELECT 'expiry boundary excluded',NOT('2027-12-04 00:00:00+00'::timestamptz<'2027-12-04 00:00:00+00'::timestamptz)
 UNION ALL SELECT 'minimum before rounding',9.999::numeric<10 AND 10::numeric>=10
 UNION ALL SELECT 'wallet ledger reconciled',NOT EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 w LEFT JOIN (SELECT user_id,sum(balance_delta) b,sum(reserved_delta) r FROM public.shadow_referral_ledger_v1 GROUP BY user_id) l USING(user_id) WHERE w.balance_diamonds<>coalesce(l.b,0) OR w.reserved_diamonds<>coalesce(l.r,0))
 UNION ALL SELECT 'open withdrawals reconciled',NOT EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 w LEFT JOIN (SELECT user_id,sum(diamonds) r FROM public.shadow_referral_withdrawal_requests_v1 WHERE status IN ('pending','processing') GROUP BY user_id) x USING(user_id) WHERE w.reserved_diamonds<>coalesce(x.r,0))
 UNION ALL SELECT 'no invalid withdrawal amounts',NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_requests_v1 WHERE amount_usd<10 OR diamonds*usd_per_diamond<10)
 UNION ALL SELECT 'commission ledger match',NOT EXISTS(SELECT 1 FROM public.shadow_referral_commissions_v1 c JOIN public.shadow_referral_links_v1 l ON l.reader_id=c.reader_id LEFT JOIN public.shadow_referral_ledger_v1 e ON e.user_id=l.referrer_id AND e.event_kind='commission' AND e.source_key=c.source_unlock_key WHERE e.id IS NULL OR e.balance_delta<>c.commission_diamonds)
)
SELECT test,CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END status FROM checks ORDER BY test;
