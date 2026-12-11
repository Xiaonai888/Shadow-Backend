-- Rollback ONLY before enabling the feature or in an isolated staging DB.
-- No changes to author_earnings, author_income_report_daily or loyalty rules.
-- Do not run after production completion markers are in use: they would be lost.
BEGIN;
-- In isolated staging only, uncomment the next line:
-- SET LOCAL shadow.income_protection_staging = 'approved';
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $$ BEGIN
  IF current_setting('shadow.income_protection_staging',true) IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Staging rollback only';
  END IF;
END $$;
LOCK TABLE public.author_earnings IN SHARE ROW EXCLUSIVE MODE;
DROP VIEW IF EXISTS public.author_income_protection_context_v1;
DROP TRIGGER IF EXISTS trg_shadow_income_protection_ledger_delta_v1 ON public.author_earnings;
DROP FUNCTION IF EXISTS public.shadow_income_protection_ledger_delta_v1();
DROP TABLE IF EXISTS public.author_income_protection_totals_v1;
COMMIT;
