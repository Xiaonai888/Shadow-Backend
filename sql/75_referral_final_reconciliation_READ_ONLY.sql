-- Run only after 74 confirms the required tables exist. Prefer staging.
-- Read-only reconciliation; scans referral records, not the entire legacy wallet.
-- Returns counts only, never reader IDs, bank data or receipts.
WITH ledger AS (
 SELECT user_id,sum(balance_delta) balance,sum(reserved_delta) reserved
 FROM public.shadow_referral_ledger_v1 GROUP BY user_id
), open_requests AS (
 SELECT user_id,sum(diamonds) reserved FROM public.shadow_referral_withdrawal_requests_v1
 WHERE status IN ('pending','processing') GROUP BY user_id
), reversals AS (
 SELECT commission_id,sum(reversed_diamonds) reversed FROM public.shadow_referral_commission_reversals_v1 GROUP BY commission_id
), checks AS (
 SELECT 'POLICY_DISABLED' test, CASE WHEN count(*)=1 AND bool_and(NOT enabled) THEN 0 ELSE 1 END::bigint problems FROM public.shadow_referral_policy_v1 WHERE id=1
 UNION ALL SELECT 'WALLET_LEDGER_MISMATCH',count(*) FROM public.shadow_referral_wallets_v1 w FULL JOIN ledger l USING(user_id) WHERE w.user_id IS NULL OR w.balance_diamonds IS DISTINCT FROM coalesce(l.balance,0) OR w.reserved_diamonds IS DISTINCT FROM coalesce(l.reserved,0)
 UNION ALL SELECT 'RESERVATION_MISMATCH',count(*) FROM public.shadow_referral_wallets_v1 w FULL JOIN open_requests r USING(user_id) WHERE w.user_id IS NULL OR w.reserved_diamonds IS DISTINCT FROM coalesce(r.reserved,0) OR w.reserved_diamonds>w.balance_diamonds OR w.balance_diamonds<0 OR w.reserved_diamonds<0
 UNION ALL SELECT 'BINDING_INVALID',count(*) FROM public.shadow_referral_links_v1 WHERE reader_id=referrer_id OR expires_at IS DISTINCT FROM (((linked_at AT TIME ZONE 'UTC')+interval '1 year') AT TIME ZONE 'UTC')
 UNION ALL SELECT 'COMMISSION_SOURCE_MISMATCH',count(*) FROM public.shadow_referral_commissions_v1 c LEFT JOIN public.shadow_referral_paid_unlock_evidence_v1 f ON f.unlock_transaction_id::text=c.source_unlock_key LEFT JOIN public.shadow_referral_links_v1 l ON l.reader_id=c.reader_id WHERE f.unlock_transaction_id IS NULL OR f.user_id IS DISTINCT FROM c.reader_id OR f.paid_diamonds IS DISTINCT FROM c.actual_paid_diamonds OR f.original_diamonds IS DISTINCT FROM c.original_price_diamonds OR l.reader_id IS NULL OR c.unlocked_at<l.linked_at OR c.unlocked_at>=l.expires_at OR c.actual_paid_diamonds*2<=c.original_price_diamonds OR c.commission_diamonds IS DISTINCT FROM c.actual_paid_diamonds*0.10
 UNION ALL SELECT 'COMMISSION_AUTHOR_EARNING_MISMATCH',count(*) FROM public.shadow_referral_commissions_v1 c LEFT JOIN public.author_earnings e ON e.unlock_transaction_id=CASE WHEN c.source_unlock_key ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN c.source_unlock_key::uuid ELSE NULL END WHERE e.id IS NULL OR e.reader_id IS DISTINCT FROM c.reader_id OR e.author_id IS DISTINCT FROM c.author_id OR e.paid_diamonds IS DISTINCT FROM c.actual_paid_diamonds OR e.author_earned_diamonds IS DISTINCT FROM c.net_author_income_diamonds OR e.metadata->'shadow_referral_v1'->'commission_diamonds' IS DISTINCT FROM to_jsonb(c.commission_diamonds) OR abs(e.net_paid_diamonds-e.author_earned_diamonds-e.platform_earned_diamonds-c.commission_diamonds)>0.000001
 UNION ALL SELECT 'COMMISSION_LEDGER_MISMATCH',count(*) FROM public.shadow_referral_commissions_v1 c JOIN public.shadow_referral_links_v1 l ON l.reader_id=c.reader_id LEFT JOIN public.shadow_referral_ledger_v1 g ON g.user_id=l.referrer_id AND g.event_kind='commission' AND g.source_key=c.source_unlock_key WHERE g.id IS NULL OR g.balance_delta IS DISTINCT FROM c.commission_diamonds OR g.reserved_delta<>0
 UNION ALL SELECT 'REFUND_EXCEEDS_COMMISSION',count(*) FROM reversals r JOIN public.shadow_referral_commissions_v1 c ON c.id=r.commission_id WHERE r.reversed>c.commission_diamonds
 UNION ALL SELECT 'TRANSFER_RECEIPT_MISMATCH',count(*) FROM public.shadow_referral_ledger_v1 l LEFT JOIN public.shadow_referral_legacy_credit_receipts_v1 r ON r.user_id=l.user_id AND r.credit_kind='transfer' AND r.source_key=l.source_key WHERE l.event_kind='transfer' AND (r.source_key IS NULL OR r.diamonds IS DISTINCT FROM -l.balance_delta)
 UNION ALL SELECT 'FUNDING_EXCEEDS_WALLET',count(*) FROM public.shadow_referral_paid_funding_v1 f LEFT JOIN public.user_wallets w ON w.user_id=f.user_id WHERE w.user_id IS NULL OR f.verified_remaining<0 OR f.verified_remaining>w.diamond_balance
 UNION ALL SELECT 'COMPLETED_PAYMENT_EVIDENCE_MISMATCH',count(*) FROM public.shadow_referral_withdrawal_requests_v1 w LEFT JOIN public.shadow_referral_withdrawal_payment_evidence_v1 e ON e.request_id=w.id WHERE w.status='completed' AND (e.request_id IS NULL OR e.payment_reference IS DISTINCT FROM w.payment_reference OR e.amount_usd IS DISTINCT FROM w.amount_usd OR e.profile_id::text IS DISTINCT FROM w.payment_profile_snapshot->>'profile_id' OR e.verified_by IS DISTINCT FROM w.handled_by)
 UNION ALL SELECT 'ORPHAN_PAYMENT_EVIDENCE',count(*) FROM public.shadow_referral_withdrawal_payment_evidence_v1 e LEFT JOIN public.shadow_referral_withdrawal_requests_v1 w ON w.id=e.request_id WHERE w.id IS NULL OR w.status<>'completed'
)
SELECT test,CASE WHEN problems=0 THEN 'PASS' ELSE 'FAIL' END status,problems FROM checks
UNION ALL SELECT 'NO_LIVE_COMMISSION_FIXTURE',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_commissions_v1) THEN 'REVIEW_EXISTING_DATA' ELSE 'MANUAL_REQUIRED' END,NULL::bigint
ORDER BY test;
