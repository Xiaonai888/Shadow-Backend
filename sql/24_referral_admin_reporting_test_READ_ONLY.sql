-- Run as SQL Editor owner after 20–23. Read-only installation and request integrity checks.
-- Does not create requests, grant rewards, change policy or call money operations.
WITH expected(signature) AS (VALUES
 ('public.shadow_referral_admin_readers_v1(integer,text,text)'),
 ('public.shadow_referral_admin_income_v1(text,integer)'),
 ('public.shadow_referral_admin_settings_v1()'),
 ('public.shadow_referral_admin_overview_v1()'),
 ('public.shadow_referral_admin_risk_review_v1(uuid)')
), installed AS (
 SELECT e.signature,p.oid,p.prosecdef,p.provolatile,p.proconfig FROM expected e LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(e.signature)
), checks AS (
 SELECT 'function: '||signature AS test,oid IS NOT NULL AS passed FROM installed
 UNION ALL SELECT 'internal stable: '||signature,coalesce(NOT prosecdef AND provolatile='s' AND 'search_path=pg_catalog'=ANY(proconfig)
 AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE'),false) FROM installed
 UNION ALL SELECT 'index: admin reader order',to_regclass('public.shadow_referral_links_admin_page_v1') IS NOT NULL
 UNION ALL SELECT 'index: admin expiry',to_regclass('public.shadow_referral_links_admin_expiry_v1') IS NOT NULL
 UNION ALL SELECT 'index: admin income month',to_regclass('public.shadow_referral_commission_admin_month_v1') IS NOT NULL
 UNION ALL SELECT 'policy remains disabled',EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled AND min_withdrawal_usd=10 AND page_size=10)
 UNION ALL SELECT 'rewards remain disabled',EXISTS(SELECT 1 FROM public.shadow_referral_reward_policy_v1 WHERE id=1 AND NOT enabled)
 UNION ALL SELECT 'no subminimum or missing request-key rows',NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_requests_v1 WHERE amount_usd<10 OR diamonds*usd_per_diamond<10 OR request_key IS NULL)
)
SELECT test,CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END status FROM checks ORDER BY test;
-- Run separately for functional query checks once all five functions are installed:
-- SELECT public.shadow_referral_admin_readers_v1(1,'','all');
-- SELECT public.shadow_referral_admin_income_v1(to_char(statement_timestamp() AT TIME ZONE 'Asia/Phnom_Penh','YYYY-MM'),1);
-- SELECT public.shadow_referral_admin_settings_v1();
-- SELECT public.shadow_referral_admin_overview_v1();
-- SELECT public.shadow_referral_admin_risk_review_v1('00000000-0000-0000-0000-000000000000'::uuid);
