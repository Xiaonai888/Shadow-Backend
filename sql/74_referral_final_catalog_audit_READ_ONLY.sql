-- Batch 31: production-safe catalog inspection only. No DDL, DML or RPC execution.
-- MISSING is not permission to install a migration in production.
WITH expected_tables(name,force_required) AS (VALUES
 ('shadow_referral_binance_credit_evidence_v1',false),
 ('shadow_referral_codes_v1',true),
 ('shadow_referral_commission_reversals_v1',true),
 ('shadow_referral_commissions_v1',true),
 ('shadow_referral_ledger_v1',true),
 ('shadow_referral_legacy_credit_receipts_v1',true),
 ('shadow_referral_links_v1',true),
 ('shadow_referral_paid_credit_evidence_v1',false),
 ('shadow_referral_paid_funding_v1',false),
 ('shadow_referral_paid_unlock_evidence_v1',false),
 ('shadow_referral_policy_v1',true),
 ('shadow_referral_qr_review_v1',true),
 ('shadow_referral_qualified_readers_v1',true),
 ('shadow_referral_reader_payment_profiles_v1',true),
 ('shadow_referral_recovery_v1',true),
 ('shadow_referral_reward_grants_v1',true),
 ('shadow_referral_reward_policy_v1',true),
 ('shadow_referral_shared_payment_refs_v1',true),
 ('shadow_referral_wallets_v1',true),
 ('shadow_referral_withdrawal_payment_evidence_v1',true),
 ('shadow_referral_withdrawal_requests_v1',true)
), expected_functions(name) AS (VALUES
 ('get_admin_episode_income_summary_referral_v2'),
 ('get_admin_episode_sales_page_referral_v2'),
 ('get_admin_income_summary_aggregates_referral_v2'),
 ('shadow_referral_active_referrer_v1'),
 ('shadow_referral_admin_income_v1'),
 ('shadow_referral_admin_overview_v1'),
 ('shadow_referral_admin_readers_v1'),
 ('shadow_referral_admin_risk_review_v1'),
 ('shadow_referral_admin_settings_v1'),
 ('shadow_referral_admin_withdrawal_detail_server_v1'),
 ('shadow_referral_admin_withdrawals_page_v1'),
 ('shadow_referral_apply_ledger_v1'),
 ('shadow_referral_author_reference_trigger_v1'),
 ('shadow_referral_auto_credit_binance_v1'),
 ('shadow_referral_bind_v1'),
 ('shadow_referral_claim_shared_reference_v1'),
 ('shadow_referral_collect_recovery_v1'),
 ('shadow_referral_commit_funded_unlock_v1'),
 ('shadow_referral_confirm_verified_payment_v1'),
 ('shadow_referral_credit_reader_wallet_bridge_v1'),
 ('shadow_referral_credit_reward_wallet_bridge_v1'),
 ('shadow_referral_ensure_code_v1'),
 ('shadow_referral_evidence_reference_trigger_v1'),
 ('shadow_referral_history_page_v1'),
 ('shadow_referral_identity_server_v1'),
 ('shadow_referral_insert_author_earnings_v1'),
 ('shadow_referral_overview_v1'),
 ('shadow_referral_owner_qr_decision_v1'),
 ('shadow_referral_owner_qr_inspect_v1'),
 ('shadow_referral_owner_reject_pending_v1'),
 ('shadow_referral_page_offset_v1'),
 ('shadow_referral_paid_funding_debit_v1'),
 ('shadow_referral_payment_reference_key_v1'),
 ('shadow_referral_prepare_author_earning_v1'),
 ('shadow_referral_qr_review_server_v1'),
 ('shadow_referral_qualify_atomic_v1'),
 ('shadow_referral_qualify_reader_v1'),
 ('shadow_referral_read_server_v1'),
 ('shadow_referral_reader_payment_profile_v1'),
 ('shadow_referral_reader_payment_server_v1'),
 ('shadow_referral_readers_page_v1'),
 ('shadow_referral_record_commission_v1'),
 ('shadow_referral_recovery_credit_trigger_v1'),
 ('shadow_referral_recovery_ledger_guard_v1'),
 ('shadow_referral_recovery_payment_guard_v1'),
 ('shadow_referral_recovery_summary_v1'),
 ('shadow_referral_release_aba_verified_v1'),
 ('shadow_referral_release_telegram_verified_v1'),
 ('shadow_referral_request_verified_withdrawal_v1'),
 ('shadow_referral_request_withdrawal_v1'),
 ('shadow_referral_require_enabled_v1'),
 ('shadow_referral_require_funding_tracking_v1'),
 ('shadow_referral_require_settlement_evidence_trigger_v1'),
 ('shadow_referral_resolve_withdrawal_v1'),
 ('shadow_referral_reverse_commission_v1'),
 ('shadow_referral_reverse_with_recovery_v1'),
 ('shadow_referral_reward_refund_review_v1'),
 ('shadow_referral_rewards_page_v1'),
 ('shadow_referral_save_verified_reader_profile_v1'),
 ('shadow_referral_transfer_atomic_v1'),
 ('shadow_referral_transfer_debit_v1'),
 ('shadow_referral_transfer_server_v1'),
 ('shadow_referral_withdrawals_page_v1'),
 ('shadow_referral_write_episode_earning_v1'),
 ('shadow_referral_write_proven_earning_v1')
), expected_rpcs(signature) AS (VALUES
 ('public.shadow_referral_admin_withdrawal_detail_server_v1(uuid)'),
 ('public.shadow_referral_auto_credit_binance_v1(integer)'),
 ('public.shadow_referral_commit_funded_unlock_v1(uuid,text,uuid,numeric,text,jsonb,jsonb)'),
 ('public.shadow_referral_identity_server_v1(uuid,text,text,boolean)'),
 ('public.shadow_referral_insert_author_earnings_v1(jsonb)'),
 ('public.shadow_referral_owner_qr_decision_v1(uuid,uuid,text,text,boolean)'),
 ('public.shadow_referral_owner_qr_inspect_v1(uuid)'),
 ('public.shadow_referral_owner_reject_pending_v1(uuid,uuid,uuid,text)'),
 ('public.shadow_referral_qr_review_server_v1(text,uuid,uuid,text,text,text,integer,text,integer)'),
 ('public.shadow_referral_read_server_v1(text,uuid,integer,text,text,text)'),
 ('public.shadow_referral_reader_payment_server_v1(uuid,text,uuid,numeric,uuid)'),
 ('public.shadow_referral_release_aba_verified_v1(text,text,jsonb)'),
 ('public.shadow_referral_release_telegram_verified_v1(uuid,uuid,text,text,text)'),
 ('public.shadow_referral_transfer_server_v1(uuid,uuid,numeric)')
), tables AS (
 SELECT e.*,c.oid,c.relrowsecurity,c.relforcerowsecurity FROM expected_tables e
 LEFT JOIN pg_namespace n ON n.nspname='public'
 LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=e.name AND c.relkind IN ('r','p')
), fns AS (
 SELECT e.name,p.oid,p.prosecdef,p.proconfig FROM expected_functions e
 LEFT JOIN pg_namespace n ON n.nspname='public'
 LEFT JOIN pg_proc p ON p.pronamespace=n.oid AND p.proname=e.name AND p.prokind='f'
), rpc AS (SELECT signature,to_regprocedure(signature)::oid oid FROM expected_rpcs),
triggers(name,table_name,expected_state) AS (VALUES
 ('trg_shadow_referral_paid_funding_debit_v1','user_wallets','D'),
 ('shadow_referral_recovery_ledger_guard_v1','shadow_referral_ledger_v1','O'),
 ('shadow_referral_recovery_credit_v1','shadow_referral_wallets_v1','O'),
 ('shadow_referral_recovery_payment_guard_v1','shadow_referral_withdrawal_requests_v1','O'),
 ('shadow_referral_author_story_reference_v1','author_payouts','O'),
 ('shadow_referral_author_store_reference_v1','author_store_withdrawal_requests','O'),
 ('shadow_referral_evidence_reference_v1','shadow_referral_withdrawal_payment_evidence_v1','O'),
 ('shadow_referral_require_settlement_evidence_v1','shadow_referral_withdrawal_requests_v1','O')
), checks AS (
 SELECT 'TABLE' section,name test,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT relrowsecurity OR (force_required AND NOT relforcerowsecurity) THEN 'FAIL' ELSE 'PASS' END status,'RLS and expected forced RLS' detail FROM tables
 UNION ALL SELECT 'TABLE_ACL',name,CASE WHEN oid IS NULL THEN 'MISSING' WHEN EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated']) r(role_name) CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(priv) WHERE has_table_privilege(r.role_name,oid,p.priv)) OR EXISTS(SELECT 1 FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER']) p(priv) WHERE has_table_privilege('service_role',oid,p.priv)) THEN 'FAIL' ELSE 'PASS' END,'No direct client access or service-role mutations' FROM tables
 UNION ALL SELECT 'FUNCTION',name,CASE WHEN count(oid)=0 THEN 'MISSING' WHEN bool_or(has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE')) THEN 'FAIL' ELSE 'PASS' END,'Existence and client EXECUTE denied (all overloads)' FROM fns GROUP BY name
 UNION ALL SELECT 'SERVER_RPC',signature,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT has_function_privilege('service_role',oid,'EXECUTE') OR has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE') OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=rpc.oid AND p.prosecdef AND EXISTS(SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) v WHERE v LIKE 'search_path=%')) THEN 'FAIL' ELSE 'PASS' END,'Service-role RPC; SECURITY DEFINER and explicit search_path' FROM rpc
 UNION ALL SELECT 'TRIGGER',e.name,CASE WHEN t.oid IS NULL THEN 'MISSING' WHEN e.expected_state='D' AND t.tgenabled='D' THEN 'PASS' WHEN e.expected_state='O' AND t.tgenabled IN ('O','A') THEN 'PASS' ELSE 'FAIL' END,'Expected pre-launch state='||e.expected_state||'; actual='||coalesce(t.tgenabled::text,'absent') FROM triggers e LEFT JOIN pg_trigger t ON t.tgrelid=to_regclass('public.'||e.table_name) AND t.tgname=e.name AND NOT t.tgisinternal
)
SELECT section,test,status,detail FROM checks
UNION ALL SELECT 'MANUAL','LIVE_BANK_VERIFICATION','MANUAL_REQUIRED','No independent bank verification integration confirmed'
UNION ALL SELECT 'MANUAL','REFUND_AND_REPORTING_CUTOVER','MANUAL_REQUIRED','Verify actual legacy caller integration'
UNION ALL SELECT 'MANUAL','HTTP_BROWSER_AND_R2','MANUAL_REQUIRED','Run staging tests; catalog PASS does not prove runtime'
ORDER BY section,test;
