-- READ ONLY. Run after 01 and export CSV. No mail is sent.
-- Include expired links: welcome entitlement is lifetime, not commission lifetime.
-- Preview counts are historical candidates, NOT a confirmed grant list.
WITH link_stats AS (
  SELECT count(*) AS link_rows,
         count(DISTINCT reader_id) AS historical_readers,
         count(DISTINCT reader_id) FILTER (WHERE expires_at > now()) AS active_readers,
         count(DISTINCT reader_id) FILTER (WHERE expires_at <= now()) AS expired_readers
  FROM public.shadow_referral_links_v1
), mail_stats AS (
  SELECT reference_id, reward_type, count(*) AS mail_rows,
         count(DISTINCT user_id) AS recipients,
         count(*) FILTER (WHERE claimed_at IS NOT NULL) AS claimed,
         count(*) FILTER (WHERE claimed_at IS NULL AND deleted_at IS NULL) AS pending,
         count(*) FILTER (WHERE deleted_at IS NOT NULL) AS deleted
  FROM public.reader_mails
  WHERE reference_id ILIKE '%referral%' OR title ILIKE '%referral%'
  GROUP BY reference_id,reward_type
), receipt_stats AS (
  SELECT credit_kind,count(*) AS receipt_rows,count(DISTINCT user_id) AS recipients,
         sum(coins) AS coins,sum(vouchers) AS vouchers
  FROM public.shadow_referral_legacy_credit_receipts_v1
  GROUP BY credit_kind
), routines AS (
  SELECT p.oid, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prokind IN ('f','p')
    AND (p.proname IN ('shadow_referral_identity_server_v1','shadow_reader_mail_counts_v1')
      OR p.proname ILIKE '%welcome%gift%' OR p.proname ILIKE '%voucher%'
      OR (p.proname ILIKE '%referral%' AND (p.proname ILIKE '%reward%' OR p.proname ILIKE '%legacy%' OR p.proname ILIKE '%bind%'))
      OR (p.proname ILIKE '%mail%' AND (p.proname ILIKE '%claim%' OR p.proname ILIKE '%cleanup%')))
)
SELECT '01_link_stats' AS section, to_jsonb(s) AS result FROM link_stats s
UNION ALL SELECT '02_referral_mail_stats', COALESCE(jsonb_agg(to_jsonb(m)), '[]'::jsonb) FROM mail_stats m
UNION ALL SELECT '03_legacy_receipt_stats', COALESCE(jsonb_agg(to_jsonb(r)), '[]'::jsonb) FROM receipt_stats r
UNION ALL SELECT '04_routine:' || r.proname || '(' || r.args || ')', jsonb_build_object('definition',pg_catalog.pg_get_functiondef(r.oid)) FROM routines r
ORDER BY section;
