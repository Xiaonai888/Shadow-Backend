-- Aggregate-only reconciliation, selected current Cambodia purchase month.
-- Not a repair or backfill. Requires staging SQL 67; do not use before it.
WITH bounds AS (SELECT date_trunc('month',statement_timestamp() AT TIME ZONE 'Asia/Phnom_Penh') AS start_local),
 sales AS MATERIALIZED (SELECT c.* FROM public.shadow_seller_commissions_v1 c CROSS JOIN bounds b
 WHERE c.purchased_at>=b.start_local AT TIME ZONE 'Asia/Phnom_Penh' AND c.purchased_at<(b.start_local+interval '1 month') AT TIME ZONE 'Asia/Phnom_Penh'),
 checks AS (
 SELECT 'missing_or_mismatched_wallet_credit' item,count(*)::bigint anomalies FROM sales c LEFT JOIN public.shadow_seller_wallet_credits_v1 w ON w.commission_id=c.id WHERE w.commission_id IS NULL OR w.seller_user_id IS DISTINCT FROM c.seller_user_id OR w.currency IS DISTINCT FROM c.currency
 UNION ALL SELECT 'missing_or_mismatched_credit_ledger',count(*) FROM sales c JOIN public.shadow_seller_wallet_credits_v1 w ON w.commission_id=c.id WHERE NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=w.seller_user_id AND l.event_kind='commission' AND l.source_key=w.ledger_source_key AND l.balance_delta=w.credited_diamonds AND l.reserved_delta=0)
 UNION ALL SELECT 'duplicate_referral_and_seller_episode_allocation',count(*) FROM sales c WHERE c.sale_kind='episode' AND EXISTS(SELECT 1 FROM public.shadow_referral_commissions_v1 r WHERE r.source_unlock_key=c.source_key)
 UNION ALL SELECT 'missing_or_mismatched_episode_earning',count(*) FROM sales c WHERE c.sale_kind='episode' AND NOT EXISTS(
 SELECT 1 FROM public.author_earnings e WHERE e.unlock_transaction_id::text=c.source_key AND e.reader_id=c.buyer_user_id AND e.story_id=c.story_id AND e.author_user_id=c.author_user_id AND e.paid_diamonds=c.paid_amount
 AND e.author_earned_diamonds=c.net_author_amount AND e.metadata->'shadow_seller_v1'->'commission_diamonds'=to_jsonb(c.commission_amount)
 AND (c.original_platform_amount IS NULL OR (e.platform_earned_diamonds=c.net_platform_amount AND e.author_share_percent=c.author_share_percent_at_sale
 AND e.metadata->'shadow_seller_v1'->>'funding_source'=c.funding_source
 AND e.metadata->'shadow_seller_v1'->'stage_share_percent'=to_jsonb(c.stage_share_percent_at_sale)
 AND e.metadata->'shadow_seller_v1'->'original_author_diamonds'=to_jsonb(c.original_author_amount)
 AND e.metadata->'shadow_seller_v1'->'original_platform_diamonds'=to_jsonb(c.original_platform_amount)
 AND e.metadata->'shadow_seller_v1'->'policy_version'=to_jsonb(2)
 AND e.net_paid_diamonds=e.author_earned_diamonds+e.platform_earned_diamonds+c.commission_amount)))
 UNION ALL SELECT 'missing_reversal_wallet_evidence',count(*) FROM sales c JOIN public.shadow_seller_commission_reversals_v1 r ON r.commission_id=c.id LEFT JOIN public.shadow_seller_wallet_reversals_v1 w ON w.reversal_id=r.id AND w.commission_id=c.id WHERE w.reversal_id IS NULL
 UNION ALL SELECT 'missing_reversal_ledger',count(*) FROM sales c JOIN public.shadow_seller_wallet_reversals_v1 w ON w.commission_id=c.id WHERE w.reversed_diamonds>0 AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=c.seller_user_id AND l.event_kind='commission_reversal' AND l.source_key=w.ledger_source_key AND l.balance_delta=-w.reversed_diamonds AND l.reserved_delta=0)
 ) SELECT item,anomalies,CASE WHEN anomalies=0 THEN 'PASS' ELSE 'REVIEW' END status FROM checks
 UNION ALL SELECT 'sales_checked',count(*),'INFO' FROM sales ORDER BY item;
