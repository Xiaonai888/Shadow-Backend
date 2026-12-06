-- Read-only, restricted to existing referral commission records. No financial mutation.
-- Refunded/void markers are signals, NOT independently verified refund receipts.
WITH refunds AS (
 SELECT commission_id,sum(reversed_diamonds) AS reversed
 FROM public.shadow_referral_commission_reversals_v1 GROUP BY commission_id
), sale AS (
 SELECT c.id,c.commission_diamonds,coalesce(r.reversed,0) AS reversed,
        f.unlock_transaction_id,
        (u.unlock_status='refunded') IS TRUE AS unlock_refunded,
        (p.income_status='refunded' OR p.refunded_at IS NOT NULL) IS TRUE AS purchase_refunded,
        (p.income_status='void') IS TRUE AS purchase_void,
        EXISTS(SELECT 1 FROM public.author_earnings e WHERE e.unlock_transaction_id=f.unlock_transaction_id AND e.source_type='diamond_unlock' AND e.earning_status='void') AS earning_void
 FROM public.shadow_referral_commissions_v1 c
 LEFT JOIN refunds r ON r.commission_id=c.id
 LEFT JOIN public.shadow_referral_paid_unlock_evidence_v1 f ON f.unlock_transaction_id=CASE WHEN c.source_unlock_key ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN c.source_unlock_key::uuid END
 LEFT JOIN public.episode_unlock_transactions t ON t.id=f.unlock_transaction_id
 LEFT JOIN public.episode_unlocks u ON u.id=t.unlock_id
 LEFT JOIN public.story_reading_income_transactions p ON p.purchase_key='diamond-unlock:'||f.purchase_key AND p.reader_id=c.reader_id AND p.currency='diamond'
), checks AS (
 SELECT 'REVERSAL_EXCEEDS_ORIGINAL' AS test,count(*) AS problems,'FAIL' AS problem_status FROM sale WHERE reversed>commission_diamonds
 UNION ALL SELECT 'REFUND_MARKER_WITH_UNREVERSED_COMMISSION',count(*),'REVIEW_REQUIRED' FROM sale WHERE (unlock_refunded OR purchase_refunded OR purchase_void OR earning_void) AND reversed<commission_diamonds
 UNION ALL SELECT 'REVERSAL_WITHOUT_KNOWN_REFUND_MARKER',count(*),'REVIEW_REQUIRED' FROM sale WHERE reversed>0 AND NOT (unlock_refunded OR purchase_refunded OR purchase_void OR earning_void)
 UNION ALL SELECT 'REVERSAL_RECOVERY_MISSING_OR_MISMATCH',count(*),'FAIL' FROM public.shadow_referral_commission_reversals_v1 r JOIN public.shadow_referral_commissions_v1 c ON c.id=r.commission_id JOIN public.shadow_referral_links_v1 l ON l.reader_id=c.reader_id LEFT JOIN public.shadow_referral_recovery_v1 d ON d.reversal_id=r.id WHERE d.reversal_id IS NULL OR d.user_id IS DISTINCT FROM l.referrer_id OR d.owed_diamonds IS DISTINCT FROM r.reversed_diamonds OR d.recovered_diamonds<0 OR d.recovered_diamonds>d.owed_diamonds
 UNION ALL SELECT 'OUTSTANDING_RECOVERY',count(*),'REVIEW_REQUIRED' FROM public.shadow_referral_recovery_v1 WHERE recovered_diamonds<owed_diamonds
 UNION ALL SELECT 'COMMISSION_SOURCE_NOT_FOUND',count(*),'FAIL' FROM sale WHERE unlock_transaction_id IS NULL
)
SELECT test,CASE WHEN problems=0 THEN 'PASS' ELSE problem_status END AS status,problems FROM checks
UNION ALL SELECT 'LIVE_COMMISSION_FIXTURE',CASE WHEN EXISTS(SELECT 1 FROM sale) THEN 'REVIEW_EXISTING_DATA' ELSE 'MANUAL_REQUIRED' END,NULL::bigint
UNION ALL SELECT 'CANONICAL_REFUND_ATOMIC_INTEGRATION','MANUAL_REQUIRED',NULL::bigint
ORDER BY test;
