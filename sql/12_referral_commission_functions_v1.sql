-- Internal only. The canonical successful unlock transaction MUST also deduct
-- returned commission from the author allocation in that SAME transaction.
-- Do not invoke as a standalone RPC or from an after-payment HTTP request.
-- Caller must verify canonical source key, paid funding, promotion flags,
-- final price, author identity and server-recorded unlock time. No backfill.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_record_commission_v1(
 p_unlock_key text,p_reader uuid,p_author uuid,p_original numeric,p_paid numeric,
 p_author_income numeric,p_unlocked_at timestamptz,p_eligible_source boolean)
RETURNS numeric LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE c public.shadow_referral_commissions_v1%ROWTYPE; v_referrer uuid; v_enabled boolean;
BEGIN
 IF p_unlock_key IS NULL OR length(p_unlock_key) NOT BETWEEN 1 AND 250 OR p_reader IS NULL OR p_author IS NULL OR p_unlocked_at IS NULL
 OR p_unlocked_at>clock_timestamp() OR p_original IS NULL OR p_paid IS NULL OR p_author_income IS NULL
 OR p_original::text IN ('NaN','Infinity','-Infinity') OR p_paid::text IN ('NaN','Infinity','-Infinity') OR p_author_income::text IN ('NaN','Infinity','-Infinity')
 OR p_original<>round(p_original,4) OR p_paid<>round(p_paid,4) OR p_author_income<>round(p_author_income,8)
 OR p_original<=0 OR p_paid<0 OR p_paid>p_original OR p_author_income<0 OR p_author_income>p_paid
 THEN RAISE EXCEPTION 'REFERRAL_COMMISSION_INPUT_INVALID'; END IF;
 -- Serialize retries of the same canonical unlock; caller must also lock/dedupe the actual unlock.
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||p_unlock_key,0));
 SELECT * INTO c FROM public.shadow_referral_commissions_v1 WHERE source_unlock_key=p_unlock_key;
 IF FOUND THEN
   IF c.reader_id<>p_reader OR c.author_id<>p_author OR c.original_price_diamonds<>p_original OR c.actual_paid_diamonds<>p_paid
   OR c.original_author_income_diamonds<>p_author_income OR c.unlocked_at<>p_unlocked_at THEN RAISE EXCEPTION 'REFERRAL_COMMISSION_REPLAY_MISMATCH'; END IF;
   RETURN c.commission_diamonds; -- original allocation; NOT a new credit or permission to deduct twice
 END IF;
 SELECT enabled INTO v_enabled FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
 IF v_enabled IS DISTINCT FROM true OR p_eligible_source IS DISTINCT FROM true OR p_paid*2<=p_original THEN RETURN 0; END IF;
 v_referrer:=public.shadow_referral_active_referrer_v1(p_reader,p_unlocked_at);
 IF v_referrer IS NULL THEN RETURN 0; END IF;
 IF p_author_income<p_paid*0.10 THEN RAISE EXCEPTION 'REFERRAL_AUTHOR_ALLOCATION_TOO_LOW'; END IF;
 INSERT INTO public.shadow_referral_commissions_v1(source_unlock_key,reader_id,author_id,original_price_diamonds,actual_paid_diamonds,original_author_income_diamonds,unlocked_at)
 VALUES(p_unlock_key,p_reader,p_author,p_original,p_paid,p_author_income,p_unlocked_at) RETURNING * INTO c;
 PERFORM public.shadow_referral_apply_ledger_v1(v_referrer,'commission',p_unlock_key,c.commission_diamonds,0);
 RETURN c.commission_diamonds;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_record_commission_v1(text,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
