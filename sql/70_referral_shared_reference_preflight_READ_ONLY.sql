-- Run against the intended database BEFORE installing 71. No writes.
-- Author-to-author duplicates are reported but not changed by this migration.
WITH refs AS (
 SELECT 'author' AS program,id,lower(regexp_replace(btrim(transfer_reference),'[[:space:]]+','','g')) AS ref FROM public.author_payouts
 UNION ALL
 SELECT 'author',id,lower(regexp_replace(btrim(paid_transaction_id),'[[:space:]]+','','g')) FROM public.author_store_withdrawal_requests
 UNION ALL
 SELECT 'referral',request_id,lower(regexp_replace(btrim(payment_reference),'[[:space:]]+','','g')) FROM public.shadow_referral_withdrawal_payment_evidence_v1
), conflicts AS (
 SELECT ref FROM refs WHERE ref IS NOT NULL AND ref<>'' GROUP BY ref
 HAVING count(DISTINCT program)>1 OR count(DISTINCT id) FILTER(WHERE program='referral')>1
), missing AS (
 SELECT w.id FROM public.shadow_referral_withdrawal_requests_v1 w
 LEFT JOIN public.shadow_referral_withdrawal_payment_evidence_v1 e ON e.request_id=w.id
 WHERE w.status='completed' AND (e.request_id IS NULL OR e.payment_reference IS DISTINCT FROM w.payment_reference OR e.amount_usd IS DISTINCT FROM w.amount_usd OR e.profile_id::text IS DISTINCT FROM w.payment_profile_snapshot->>'profile_id' OR e.verified_by IS DISTINCT FROM w.handled_by)
), checks AS (
 SELECT 'POLICY_DISABLED' test,coalesce((SELECT NOT enabled FROM public.shadow_referral_policy_v1 WHERE id=1),false) ok
 UNION ALL SELECT 'NO_CROSS_PROGRAM_REFERENCE_CONFLICT',NOT EXISTS(SELECT 1 FROM conflicts)
 UNION ALL SELECT 'COMPLETED_REFERRAL_HAS_EVIDENCE',NOT EXISTS(SELECT 1 FROM missing)
 UNION ALL SELECT 'NO_ORPHAN_PAYMENT_EVIDENCE',NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_payment_evidence_v1 e LEFT JOIN public.shadow_referral_withdrawal_requests_v1 w ON w.id=e.request_id WHERE w.id IS NULL OR w.status<>'completed')
 UNION ALL SELECT 'INSTALLER_CAN_BYPASS_FORCED_RLS',coalesce((SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user),false)
)
SELECT test,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END status FROM checks
UNION ALL SELECT 'LEGACY_AUTHOR_DUPLICATE_REFERENCES',CASE WHEN EXISTS(SELECT 1 FROM refs WHERE program='author' AND ref<>'' GROUP BY ref HAVING count(*)>1) THEN 'MANUAL_REVIEW' ELSE 'PASS' END
UNION ALL SELECT 'BANK_REFERENCE_NAMESPACE_AND_PROVIDER_VERIFICATION','MANUAL_REQUIRED'
ORDER BY test;
