-- READ ONLY. Run after 03-06. Export result as CSV. Do not invoke issue/claim.
WITH counts AS (
  SELECT count(*) AS historical_links,
    count(*) FILTER (WHERE u.id IS NOT NULL) AS eligible_existing_accounts,
    count(*) FILTER (WHERE u.id IS NOT NULL AND g.user_id IS NULL) AS missing_entitlements
  FROM public.shadow_referral_links_v1 l LEFT JOIN public.users u ON u.id=l.reader_id
  LEFT JOIN public.shadow_referral_welcome_gifts_v1 g ON g.user_id=l.reader_id
), ledger AS (
  SELECT count(*) AS entitlements, count(*) FILTER (WHERE g.claimed_at IS NOT NULL) AS claimed,
    count(*) FILTER (WHERE m.id IS NULL OR m.user_id<>g.user_id OR m.reference_id IS DISTINCT FROM 'referral_welcome_gift_v1'
      OR m.claimed_at IS DISTINCT FROM g.claimed_at OR (g.claimed_at IS NULL AND m.deleted_at IS NOT NULL)) AS inconsistent
  FROM public.shadow_referral_welcome_gifts_v1 g LEFT JOIN public.reader_mails m ON m.id=g.mail_id
), routines AS (
  SELECT p.oid,p.proname,p.prosecdef FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname IN ('shadow_referral_welcome_gift_claim_v1','shadow_referral_welcome_gift_issue_v1','shadow_reader_mail_counts_v2')
)
SELECT '01_candidates' AS section,to_jsonb(c) AS result FROM counts c
UNION ALL SELECT '02_ledger',to_jsonb(l) FROM ledger l
UNION ALL SELECT '03_mail',jsonb_build_object('welcome_mail_count',count(*)) FROM public.reader_mails WHERE reference_id='referral_welcome_gift_v1'
UNION ALL SELECT '04_permissions:'||proname,jsonb_build_object('security_definer',prosecdef,
  'service_role_execute',has_function_privilege('service_role',oid,'EXECUTE'),
  'anon_execute',has_function_privilege('anon',oid,'EXECUTE'),
  'authenticated_execute',has_function_privilege('authenticated',oid,'EXECUTE')) FROM routines
UNION ALL SELECT '05_ledger_access',jsonb_build_object('rls',c.relrowsecurity,
  'anon_select',has_table_privilege('anon',c.oid,'SELECT'),'authenticated_select',has_table_privilege('authenticated',c.oid,'SELECT'),
  'service_role_insert',has_table_privilege('service_role',c.oid,'INSERT')) FROM pg_catalog.pg_class c
  WHERE c.oid='public.shadow_referral_welcome_gifts_v1'::regclass
UNION ALL SELECT '06_reward_history_schema',COALESCE(jsonb_agg(jsonb_build_object('column',column_name,'type',data_type,'default',column_default,'nullable',is_nullable) ORDER BY ordinal_position),'[]'::jsonb)
  FROM information_schema.columns WHERE table_schema='public' AND table_name='reader_reward_history'
UNION ALL SELECT '07_wallet_triggers',COALESCE(jsonb_agg(pg_catalog.pg_get_triggerdef(t.oid)),'[]'::jsonb)
  FROM pg_catalog.pg_trigger t WHERE t.tgrelid='public.user_wallets'::regclass AND NOT t.tgisinternal
ORDER BY section;
