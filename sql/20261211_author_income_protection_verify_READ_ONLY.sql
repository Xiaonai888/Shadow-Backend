-- Read-only verification after installing the revised staging counter.
-- Run only after the migration succeeds. The first result is the object readiness check.
-- Aggregate counts only: no individual author identifiers or balances returned.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT to_regclass('public.author_income_protection_totals_v1') IS NOT NULL AS counter_exists,
       to_regclass('public.author_income_protection_context_v1') IS NOT NULL AS context_exists,
       EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.author_earnings'::regclass
         AND tgname='trg_shadow_income_protection_ledger_delta_v1' AND tgenabled IN ('O','A')) AS counter_trigger_enabled;

WITH expected AS (
  SELECT e.author_id, SUM(COALESCE(e.author_net_payout_usd::numeric,0)) AS total
  FROM public.author_earnings e JOIN public.author_pages ap ON ap.id = e.author_id
  WHERE e.currency = 'diamond' AND e.source_type IN ('diamond_unlock','diamond_gift')
    AND e.earning_status <> 'void' GROUP BY e.author_id
), differences AS (
  SELECT COALESCE(e.total,0) AS expected,COALESCE(t.lifetime_net_usd,0) AS actual,t.completed_at
  FROM expected e FULL JOIN public.author_income_protection_totals_v1 t USING(author_id)
)
SELECT COUNT(*) FILTER (WHERE expected IS DISTINCT FROM actual) AS mismatched_authors,
       COUNT(*) FILTER (WHERE actual < 0) AS negative_totals,
       COUNT(*) FILTER (WHERE actual >= 10000 AND completed_at IS NULL) AS missing_completion,
       COUNT(*) FILTER (WHERE completed_at IS NOT NULL) AS completed_authors
FROM differences;
SELECT currency, source_type, earning_status, count(*) AS rows
FROM public.author_earnings GROUP BY currency,source_type,earning_status ORDER BY 1,2,3;
COMMIT;
