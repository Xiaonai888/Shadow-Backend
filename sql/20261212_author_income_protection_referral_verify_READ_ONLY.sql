-- Run once, after the referral compatibility function is installed.
-- Read-only aggregate audit. No author IDs, financial writes or policy changes.
BEGIN READ ONLY;
SET LOCAL statement_timeout='30s';
WITH rpc AS (
 SELECT to_regprocedure('public.shadow_insert_protected_referral_earnings_v1(jsonb,timestamptz)') AS oid
), history AS (
 SELECT count(*) AS checked_unlocks,
        count(*) FILTER (WHERE e.paid_diamonds*2>e.original_diamonds AND
          round(e.net_paid_diamonds*0.5,6)+e.paid_diamonds*0.10>e.net_paid_diamonds) AS potentially_unfundable_unlocks,
        count(*) FILTER (WHERE e.net_paid_diamonds IS NULL OR e.paid_diamonds IS NULL OR e.original_diamonds IS NULL) AS missing_amounts
 FROM public.author_earnings e
 WHERE e.currency='diamond' AND e.source_type='diamond_unlock' AND e.earning_status<>'void'
), eligibility AS (
 SELECT count(*) FILTER (WHERE ends_at<=now() AND completed_at IS NULL AND lifetime_earnings_usd<10000) AS currently_eligible_authors,
        count(*) FILTER (WHERE lifetime_earnings_usd<0 OR (lifetime_earnings_usd>=10000 AND completed_at IS NULL)) AS invalid_counters
 FROM public.author_income_protection_context_v1
)
SELECT rpc.oid IS NOT NULL AS referral_writer_exists,
       COALESCE(has_function_privilege('service_role',rpc.oid,'EXECUTE'),false) AS service_can_execute,
       COALESCE(has_function_privilege('anon',rpc.oid,'EXECUTE'),false) AS anon_can_execute,
       COALESCE(has_function_privilege('authenticated',rpc.oid,'EXECUTE'),false) AS authenticated_can_execute,
       history.*, eligibility.*
FROM rpc CROSS JOIN history CROSS JOIN eligibility;
COMMIT;
-- A zero historical risk count is NOT proof about future checkout direct costs.
-- Any nonzero risk count requires a pricing/funding review before activation.
