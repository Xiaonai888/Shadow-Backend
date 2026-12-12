-- Install inactive compatibility RPC only. No ledger or wallet writes on installation.
-- Keep SHADOW_AUTHOR_INCOME_PROTECTION_READY=false until integration and staging tests pass.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF to_regclass('public.author_income_protection_totals_v1') IS NULL
 OR to_regclass('public.author_loyalty_reward_progress') IS NULL
 OR to_regprocedure('public.shadow_referral_insert_author_earnings_v1(jsonb)') IS NULL
 OR to_regprocedure('public.shadow_referral_active_referrer_v1(uuid,timestamptz)') IS NULL
 OR to_regclass('public.shadow_referral_paid_unlock_evidence_v1') IS NULL
 OR to_regclass('public.shadow_referral_policy_v1') IS NULL THEN
  RAISE EXCEPTION 'INCOME_PROTECTION_REFERRAL_DEPENDENCY_MISSING';
 END IF;
END $$;

-- Calculate the funding top-up before the existing author-funded commission
-- adapter runs. The existing commission journal then remains mathematically
-- consistent, including its generated net-author field and historical replays.
CREATE OR REPLACE FUNCTION public.shadow_income_protection_referral_quote_v1(
 p_net numeric, p_author numeric, p_commission numeric
) RETURNS numeric LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_amount numeric;
BEGIN
 IF p_net IS NULL OR p_author IS NULL OR p_commission IS NULL
 OR p_net::text IN ('NaN','Infinity','-Infinity')
 OR p_author::text IN ('NaN','Infinity','-Infinity')
 OR p_commission::text IN ('NaN','Infinity','-Infinity')
 OR p_net<0 OR p_author<0 OR p_author>p_net OR p_commission<0 THEN
  RAISE EXCEPTION 'INCOME_PROTECTION_INVALID_REFERRAL_QUOTE';
 END IF;
 v_amount:=greatest(p_author,round(p_net*0.5,6)+p_commission);
 IF v_amount>p_net THEN RAISE EXCEPTION 'INCOME_PROTECTION_INSUFFICIENT_PLATFORM_FUNDING'; END IF;
 RETURN v_amount;
END $$;
REVOKE ALL ON FUNCTION public.shadow_income_protection_referral_quote_v1(numeric,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.shadow_insert_protected_referral_earnings_v1(
 p_rows jsonb,p_enabled_at timestamptz
) RETURNS SETOF public.author_earnings LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j jsonb; e public.author_earnings%ROWTYPE; saved public.author_earnings%ROWTYPE;
 v_author uuid; v_key text; v_total numeric; v_completed timestamptz; v_end timestamptz;
 v_fee numeric; v_base numeric; v_alloc numeric; v_share numeric; v_policy boolean;
 v_expected numeric; v_actual numeric; v_count integer;
BEGIN
 IF p_enabled_at IS NULL OR p_enabled_at>now() OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'INCOME_PROTECTION_INVALID_REFERRAL_BATCH'; END IF;
 v_count:=jsonb_array_length(p_rows);
 IF v_count>500 THEN RAISE EXCEPTION 'INCOME_PROTECTION_REFERRAL_BATCH_TOO_LARGE'; END IF;
 IF v_count=0 THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_rows) x WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'object'
   OR nullif(x.value->>'author_id','') IS NULL OR nullif(x.value->>'unlock_transaction_id','') IS NULL
   OR nullif(x.value->>'created_at','') IS NULL)
 OR (SELECT count(DISTINCT (x.value->>'unlock_transaction_id')::uuid) FROM jsonb_array_elements(p_rows) x)<>v_count THEN
  RAISE EXCEPTION 'INCOME_PROTECTION_INVALID_REFERRAL_KEYS'; END IF;
 -- Use canonical unlock lock namespace, then the existing counter lock.
 FOR v_key IN SELECT (x.value->>'unlock_transaction_id')::uuid::text FROM jsonb_array_elements(p_rows) x ORDER BY 1 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||v_key,0));
 END LOOP;
 FOR v_author IN SELECT DISTINCT (x.value->>'author_id')::uuid FROM jsonb_array_elements(p_rows) x ORDER BY 1 LOOP
  INSERT INTO public.author_income_protection_totals_v1(author_id) VALUES(v_author) ON CONFLICT(author_id) DO NOTHING;
  PERFORM 1 FROM public.author_income_protection_totals_v1 WHERE author_id=v_author FOR UPDATE;
 END LOOP;
 FOR j IN SELECT x.value FROM jsonb_array_elements(p_rows) x
   ORDER BY (x.value->>'author_id')::uuid,(x.value->>'created_at')::timestamptz,(x.value->>'unlock_transaction_id')::uuid LOOP
  e:=jsonb_populate_record(NULL::public.author_earnings,j);
  IF e.metadata IS NULL OR jsonb_typeof(e.metadata) IS DISTINCT FROM 'object'
    OR e.metadata ? 'shadow_income_protection_v1' OR e.metadata ? 'shadow_referral_v1' OR e.metadata ? 'shadow_seller_v1' THEN
   RAISE EXCEPTION 'INCOME_PROTECTION_INVALID_REFERRAL_METADATA'; END IF;
  -- Canonical replays go through the original validated writer, unchanged.
  IF EXISTS(SELECT 1 FROM public.author_earnings a WHERE a.unlock_transaction_id=e.unlock_transaction_id) THEN
   SELECT * INTO STRICT saved FROM public.shadow_referral_insert_author_earnings_v1(jsonb_build_array(j));
   RETURN NEXT saved; CONTINUE;
  END IF;
  SELECT lifetime_net_usd,completed_at INTO STRICT v_total,v_completed FROM public.author_income_protection_totals_v1 WHERE author_id=e.author_id;
  SELECT ends_at INTO v_end FROM public.author_loyalty_reward_progress WHERE author_id=e.author_id;
  IF v_total<0 THEN RAISE EXCEPTION 'INCOME_PROTECTION_COUNTER_INVALID'; END IF;
  IF e.created_at<p_enabled_at OR v_end IS NULL OR e.created_at<v_end OR v_completed IS NOT NULL OR v_total>=10000 THEN
   SELECT * INTO STRICT saved FROM public.shadow_referral_insert_author_earnings_v1(jsonb_build_array(j));
   RETURN NEXT saved; CONTINUE;
  END IF;
  IF e.net_paid_diamonds IS NULL OR e.paid_diamonds IS NULL OR e.original_diamonds IS NULL
   OR e.author_earned_diamonds IS NULL OR e.platform_earned_diamonds IS NULL OR e.author_share_percent IS NULL
   OR e.author_share_percent NOT BETWEEN 0 AND 100 OR e.net_paid_diamonds<0 OR e.net_paid_diamonds>e.paid_diamonds
   OR e.author_earned_diamonds<0 OR e.platform_earned_diamonds<0
   OR abs(e.author_earned_diamonds+e.platform_earned_diamonds-e.net_paid_diamonds)>0.000001
   OR e.diamond_to_usd_rate IS NULL OR e.diamond_to_usd_rate<=0 OR e.withholding_enabled IS NULL
   OR e.withholding_percent IS NULL OR e.withholding_percent NOT BETWEEN 0 AND 100 THEN
   RAISE EXCEPTION 'INCOME_PROTECTION_INVALID_REFERRAL_ALLOCATION'; END IF;
  -- Same eligibility inputs as the exported live proven-writer and adapter.
  -- Hold the policy row; validate the actual commission returned by the old
  -- writer before commit, so an eligibility race cannot misallocate money.
  SELECT enabled INTO v_policy FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
  v_fee:=0;
  IF v_policy IS TRUE AND e.paid_diamonds>0 AND e.paid_diamonds*2>e.original_diamonds
   AND EXISTS(SELECT 1 FROM public.shadow_referral_paid_unlock_evidence_v1 f
    WHERE f.unlock_transaction_id=e.unlock_transaction_id AND f.user_id=e.reader_id
    AND f.paid_diamonds=e.paid_diamonds AND f.original_diamonds=e.original_diamonds)
   AND EXISTS(SELECT 1 FROM public.episode_unlock_transactions t WHERE t.id=e.unlock_transaction_id
    AND public.shadow_referral_active_referrer_v1(e.reader_id,t.created_at) IS NOT NULL) THEN
    v_fee:=e.paid_diamonds*0.10;
  END IF;
  v_base:=e.author_earned_diamonds;
  v_alloc:=public.shadow_income_protection_referral_quote_v1(e.net_paid_diamonds,v_base,v_fee);
  v_share:=greatest(e.author_share_percent,50);
  IF v_alloc>v_base OR v_share>e.author_share_percent THEN
   e.metadata:=e.metadata||jsonb_build_object('shadow_income_protection_v1',jsonb_build_object(
    'applied',true,'original_share_percent',e.author_share_percent,'original_author_diamonds',v_base,
    'platform_topup_diamonds',v_alloc-v_base,'expected_referral_diamonds',v_fee),
    'effective_author_share_percent',v_share);
   IF e.author_share_percent<50 THEN
    e.share_source:='event';
    e.metadata:=e.metadata||jsonb_build_object('effective_share_source','event',
     'event_share_percent',greatest(coalesce((e.metadata->>'event_share_percent')::numeric,0),50));
   END IF;
   e.author_share_percent:=v_share;
   e.author_earned_diamonds:=v_alloc;
   e.platform_earned_diamonds:=e.net_paid_diamonds-e.author_earned_diamonds;
   e.author_gross_usd:=round(e.author_earned_diamonds*e.diamond_to_usd_rate,6);
   e.withholding_amount_usd:=round(CASE WHEN e.withholding_enabled THEN e.author_earned_diamonds*e.diamond_to_usd_rate*e.withholding_percent/100 ELSE 0 END,6);
   e.author_net_payout_usd:=greatest(0,e.author_gross_usd-e.withholding_amount_usd);
   j:=j||jsonb_build_object('metadata',e.metadata,'share_source',e.share_source,'author_share_percent',e.author_share_percent,
    'author_earned_diamonds',e.author_earned_diamonds,'platform_earned_diamonds',e.platform_earned_diamonds,
    'author_gross_usd',e.author_gross_usd,'withholding_amount_usd',e.withholding_amount_usd,'author_net_payout_usd',e.author_net_payout_usd);
  END IF;
  SELECT * INTO STRICT saved FROM public.shadow_referral_insert_author_earnings_v1(jsonb_build_array(j));
  v_actual:=coalesce((saved.metadata->'shadow_referral_v1'->>'commission_diamonds')::numeric,0);
  v_expected:=v_alloc-v_fee;
  IF abs(v_actual-v_fee)>0.000001 OR abs(saved.author_earned_diamonds-v_expected)>0.000001
   OR saved.author_earned_diamonds<round(e.net_paid_diamonds*0.5,6)-0.000001
   OR abs(saved.author_earned_diamonds+saved.platform_earned_diamonds+v_actual-e.net_paid_diamonds)>0.000001 THEN
    RAISE EXCEPTION 'INCOME_PROTECTION_REFERRAL_ALLOCATION_MISMATCH';
  END IF;
  RETURN NEXT saved;
 END LOOP;
 RETURN;
END $$;
REVOKE ALL ON FUNCTION public.shadow_insert_protected_referral_earnings_v1(jsonb,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_insert_protected_referral_earnings_v1(jsonb,timestamptz) TO service_role;

-- Pure numeric checks only. No real purchase, commission or counter writes.
DO $$ DECLARE r record; blocked boolean:=false; BEGIN
 FOR r IN SELECT * FROM (VALUES
  (100::numeric,20::numeric,0::numeric,50::numeric),
  (100,20,10,60), (100,50,10,60), (100,80,10,80),
  (100,100,10,100), (80,40,10,50), (100,60,0,60)
 ) x(net,author,fee,expected) LOOP
  IF public.shadow_income_protection_referral_quote_v1(r.net,r.author,r.fee) IS DISTINCT FROM r.expected THEN
   RAISE EXCEPTION 'INCOME_PROTECTION_REFERRAL_QUOTE_TEST_FAILED'; END IF;
 END LOOP;
 BEGIN
  PERFORM public.shadow_income_protection_referral_quote_v1(10,5,10);
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM='INCOME_PROTECTION_INSUFFICIENT_PLATFORM_FUNDING' THEN blocked:=true; ELSE RAISE; END IF;
 END;
 IF NOT blocked THEN RAISE EXCEPTION 'INCOME_PROTECTION_FUNDING_GUARD_TEST_FAILED'; END IF;
END $$;
COMMIT;
SELECT 'REFERRAL_WRITER_INSTALLED' AS result,8 AS pure_checks_passed,
 has_function_privilege('service_role','public.shadow_insert_protected_referral_earnings_v1(jsonb,timestamptz)','EXECUTE') AS service_can_execute,
 has_function_privilege('anon','public.shadow_insert_protected_referral_earnings_v1(jsonb,timestamptz)','EXECUTE') AS anon_can_execute,
 has_function_privilege('authenticated','public.shadow_insert_protected_referral_earnings_v1(jsonb,timestamptz)','EXECUTE') AS authenticated_can_execute;
