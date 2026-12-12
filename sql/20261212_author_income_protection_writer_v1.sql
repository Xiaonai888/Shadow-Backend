-- Install an unused, service-only writer. No historical earnings are changed.
-- Do not enable the application gate until staging tests pass.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $$ BEGIN
  IF to_regclass('public.author_income_protection_totals_v1') IS NULL
     OR to_regclass('public.author_income_protection_context_v1') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.author_earnings'::regclass
         AND tgname='trg_shadow_income_protection_ledger_delta_v1'
         AND tgenabled IN ('O','A') AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Income protection foundation is missing';
  END IF;
END $$;

CREATE FUNCTION public.shadow_insert_protected_author_earnings_v1(
  p_rows jsonb, p_enabled_at timestamptz
) RETURNS SETOF public.author_earnings
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_author uuid;
  r public.author_earnings%ROWTYPE;
  saved public.author_earnings%ROWTYPE;
  v_total numeric;
  v_completed timestamptz;
  v_end timestamptz;
BEGIN
  IF p_enabled_at IS NULL OR p_enabled_at > now() OR p_rows IS NULL
    OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid protection writer input';
  END IF;
  IF jsonb_array_length(p_rows) > 500 THEN
    RAISE EXCEPTION 'Protection writer batch too large';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_populate_recordset(NULL::public.author_earnings,p_rows) x
    WHERE x.author_id IS NULL OR x.author_user_id IS NULL OR x.unlock_transaction_id IS NULL
       OR x.created_at IS NULL OR x.currency IS DISTINCT FROM 'diamond'
       OR x.source_type IS DISTINCT FROM 'diamond_unlock'
       OR x.earning_status IS NULL OR x.earning_status NOT IN ('pending','available')
       OR x.net_paid_diamonds IS NULL OR x.net_paid_diamonds < 0
       OR x.author_share_percent IS NULL OR x.author_share_percent NOT BETWEEN 0 AND 100
       OR x.diamond_to_usd_rate IS NULL OR x.diamond_to_usd_rate <= 0
       OR x.withholding_enabled IS NULL OR x.withholding_percent IS NULL
       OR x.withholding_percent NOT BETWEEN 0 AND 100
       OR x.metadata IS NULL OR jsonb_typeof(x.metadata) IS DISTINCT FROM 'object'
       OR x.metadata ? 'shadow_referral_v1' OR x.metadata ? 'shadow_seller_v1'
       OR x.metadata ? 'shadow_income_protection_v1') THEN
    RAISE EXCEPTION 'Invalid legacy unlock earning row';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_populate_recordset(NULL::public.author_earnings,p_rows) x
             GROUP BY x.unlock_transaction_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate unlock keys in protection batch';
  END IF;

  -- Lock counters in a stable order. The existing ledger AFTER trigger updates
  -- these same rows inside the transaction, including gifts and adjustments.
  FOR v_author IN SELECT DISTINCT x.author_id
    FROM jsonb_populate_recordset(NULL::public.author_earnings,p_rows) x ORDER BY x.author_id
  LOOP
    INSERT INTO public.author_income_protection_totals_v1(author_id)
      VALUES(v_author) ON CONFLICT(author_id) DO NOTHING;
    PERFORM 1 FROM public.author_income_protection_totals_v1 t
      WHERE t.author_id=v_author FOR UPDATE;
  END LOOP;

  FOR r IN SELECT * FROM jsonb_populate_recordset(NULL::public.author_earnings,p_rows) x
    ORDER BY x.author_id,x.created_at,x.unlock_transaction_id
  LOOP
    -- A retry returns the original canonical row. Never re-price an old earning.
    SELECT * INTO saved FROM public.author_earnings e WHERE e.unlock_transaction_id=r.unlock_transaction_id;
    IF FOUND THEN
      IF saved.author_id IS DISTINCT FROM r.author_id OR saved.author_user_id IS DISTINCT FROM r.author_user_id
        OR saved.reader_id IS DISTINCT FROM r.reader_id OR saved.story_id IS DISTINCT FROM r.story_id
        OR saved.episode_id IS DISTINCT FROM r.episode_id OR saved.paid_diamonds IS DISTINCT FROM r.paid_diamonds THEN
        RAISE EXCEPTION 'Existing unlock earning identity mismatch';
      END IF;
      RETURN NEXT saved;
      CONTINUE;
    END IF;
    SELECT lifetime_net_usd,completed_at INTO STRICT v_total,v_completed
      FROM public.author_income_protection_totals_v1 WHERE author_id=r.author_id;
    IF v_total < 0 THEN RAISE EXCEPTION 'Invalid income protection total'; END IF;
    SELECT ends_at INTO v_end FROM public.author_loyalty_reward_progress WHERE author_id=r.author_id;
    -- The entire purchase that crosses the limit keeps its prior rate; the next
    -- canonical earning uses normal rules. No changes to pre-release purchases.
    IF r.created_at >= p_enabled_at AND v_end IS NOT NULL AND r.created_at >= v_end
       AND v_completed IS NULL AND v_total < 10000 AND r.author_share_percent < 50 THEN
      r.metadata := r.metadata || jsonb_build_object(
        'shadow_income_protection_v1',jsonb_build_object('applied',true,'original_share_percent',r.author_share_percent),
        'effective_author_share_percent',50,'effective_share_source','event',
        'event_share_percent',GREATEST(COALESCE((r.metadata->>'event_share_percent')::numeric,0),50));
      r.author_share_percent := 50;
      r.share_source := 'event'; -- existing CHECK constraint permits this source
      r.author_earned_diamonds := round(r.net_paid_diamonds * 0.5,6);
      r.platform_earned_diamonds := r.net_paid_diamonds-r.author_earned_diamonds;
      r.author_gross_usd := round(r.author_earned_diamonds*r.diamond_to_usd_rate,6);
      r.withholding_amount_usd := CASE WHEN r.withholding_enabled THEN
        round(r.author_earned_diamonds*r.diamond_to_usd_rate*r.withholding_percent/100,6) ELSE 0 END;
      r.author_net_payout_usd := GREATEST(0,r.author_gross_usd-r.withholding_amount_usd);
    END IF;
    INSERT INTO public.author_earnings (
      author_id,author_user_id,reader_id,story_id,episode_id,unlock_transaction_id,
      source_type,currency,paid_diamonds,original_diamonds,discount_percent,net_paid_diamonds,
      author_share_percent,share_source,quest_stage_number,lifetime_boost_id,
      author_earned_diamonds,platform_earned_diamonds,diamond_to_usd_rate,author_gross_usd,
      withholding_enabled,withholding_percent,withholding_amount_usd,author_net_payout_usd,
      earning_status,earning_month,available_at,metadata,created_at,updated_at
    ) VALUES (
      r.author_id,r.author_user_id,r.reader_id,r.story_id,r.episode_id,r.unlock_transaction_id,
      r.source_type,r.currency,r.paid_diamonds,r.original_diamonds,r.discount_percent,r.net_paid_diamonds,
      r.author_share_percent,r.share_source,r.quest_stage_number,r.lifetime_boost_id,
      r.author_earned_diamonds,r.platform_earned_diamonds,r.diamond_to_usd_rate,r.author_gross_usd,
      r.withholding_enabled,r.withholding_percent,r.withholding_amount_usd,r.author_net_payout_usd,
      r.earning_status,r.earning_month,r.available_at,r.metadata,r.created_at,r.updated_at
    ) ON CONFLICT (unlock_transaction_id) WHERE unlock_transaction_id IS NOT NULL DO NOTHING
      RETURNING * INTO saved;
    IF NOT FOUND THEN
      SELECT * INTO STRICT saved FROM public.author_earnings e WHERE e.unlock_transaction_id=r.unlock_transaction_id;
      IF saved.author_id IS DISTINCT FROM r.author_id OR saved.author_user_id IS DISTINCT FROM r.author_user_id
        OR saved.reader_id IS DISTINCT FROM r.reader_id OR saved.story_id IS DISTINCT FROM r.story_id
        OR saved.episode_id IS DISTINCT FROM r.episode_id OR saved.paid_diamonds IS DISTINCT FROM r.paid_diamonds THEN
        RAISE EXCEPTION 'Concurrent unlock earning identity mismatch';
      END IF;
    END IF;
    RETURN NEXT saved;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.shadow_insert_protected_author_earnings_v1(jsonb,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_insert_protected_author_earnings_v1(jsonb,timestamptz) TO service_role;
COMMIT;
SELECT 'WRITER_INSTALLED' AS result;
