-- STAGING CANDIDATE ONLY. Do not run on production Supabase.
-- Await the Batch 01 preflight and reconcile PDF/store income first.
-- Known ledger scope: author_earnings diamond_unlock and diamond_gift,
-- consistent with authorIncomeRecords.service.js. Net payout USD, not wallet.
-- Opt in only on an isolated staging database in the same SQL session:
-- SET shadow.income_protection_staging = 'approved';
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '90s';
DO $$ BEGIN
  IF current_setting('shadow.income_protection_staging', true) IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Staging only: preflight and isolated database approval required';
  END IF;
  IF to_regclass('public.author_income_protection_totals_v1') IS NOT NULL THEN
    RAISE EXCEPTION 'Counter already exists; do not repeat initialization';
  END IF;
END $$;
-- Prevent a write gap between the one-time backfill and installing its trigger.
-- This lock is another reason not to run this draft on production.
LOCK TABLE public.author_earnings IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE public.author_income_protection_totals_v1 (
  author_id uuid PRIMARY KEY REFERENCES public.author_pages(id) ON DELETE CASCADE,
  lifetime_net_usd numeric NOT NULL DEFAULT 0,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.author_income_protection_totals_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.author_income_protection_totals_v1 FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.author_income_protection_totals_v1 TO service_role;
INSERT INTO public.author_income_protection_totals_v1 (author_id, lifetime_net_usd, completed_at)
SELECT ae.author_id, SUM(COALESCE(ae.author_net_payout_usd::numeric, 0)),
  CASE WHEN SUM(COALESCE(ae.author_net_payout_usd::numeric, 0)) >= 10000 THEN now() END
FROM public.author_earnings ae
JOIN public.author_pages ap ON ap.id = ae.author_id
WHERE ae.currency = 'diamond'
  AND ae.source_type IN ('diamond_unlock','diamond_gift') AND ae.earning_status <> 'void'
GROUP BY ae.author_id;

CREATE FUNCTION public.shadow_income_protection_ledger_delta_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  old_author uuid;
  new_author uuid;
  old_amount numeric := 0;
  new_amount numeric := 0;
  entry record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_author := OLD.author_id;
    IF OLD.currency = 'diamond' AND OLD.source_type IN ('diamond_unlock','diamond_gift')
       AND OLD.earning_status <> 'void' THEN
      old_amount := COALESCE(OLD.author_net_payout_usd::numeric, 0);
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_author := NEW.author_id;
    IF NEW.currency = 'diamond' AND NEW.source_type IN ('diamond_unlock','diamond_gift')
       AND NEW.earning_status <> 'void' THEN
      new_amount := COALESCE(NEW.author_net_payout_usd::numeric, 0);
    END IF;
  END IF;
  FOR entry IN
    SELECT author_id, SUM(delta) AS delta
    FROM (VALUES (old_author,-old_amount),(new_author,new_amount)) AS changes(author_id,delta)
    WHERE author_id IS NOT NULL GROUP BY author_id HAVING SUM(delta) <> 0 ORDER BY author_id
  LOOP
    -- On author deletion the parent may already be absent; do not resurrect it.
    INSERT INTO public.author_income_protection_totals_v1 AS counter
      (author_id,lifetime_net_usd,completed_at)
    SELECT ap.id, entry.delta, CASE WHEN entry.delta >= 10000 THEN now() END
    FROM public.author_pages ap WHERE ap.id = entry.author_id
    ON CONFLICT (author_id) DO UPDATE SET
      lifetime_net_usd = counter.lifetime_net_usd + excluded.lifetime_net_usd,
      completed_at = COALESCE(counter.completed_at,
        CASE WHEN counter.lifetime_net_usd + excluded.lifetime_net_usd >= 10000 THEN now() END),
      updated_at = now();
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.shadow_income_protection_ledger_delta_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER trg_shadow_income_protection_ledger_delta_v1
AFTER INSERT OR DELETE OR UPDATE OF author_id, currency, source_type, earning_status, author_net_payout_usd
ON public.author_earnings FOR EACH ROW EXECUTE FUNCTION public.shadow_income_protection_ledger_delta_v1();

-- One joined read can replace the existing loyalty-row read, not add a request.
-- No financial fields are sent directly to the browser.
CREATE VIEW public.author_income_protection_context_v1 WITH (security_invoker = true) AS
SELECT r.author_id,r.started_at,r.ends_at,r.share_percent,r.required_episodes,
       COALESCE(t.lifetime_net_usd,0) AS lifetime_earnings_usd,t.completed_at
FROM public.author_loyalty_reward_progress r
LEFT JOIN public.author_income_protection_totals_v1 t ON t.author_id = r.author_id;
REVOKE ALL ON public.author_income_protection_context_v1 FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.author_income_protection_context_v1 TO service_role;
COMMIT;
