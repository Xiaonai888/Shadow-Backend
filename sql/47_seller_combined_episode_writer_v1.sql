-- Candidate replacement writer, NOT installed as trigger and NOT mounted.
-- Preserve Referral priority and its author_page ID; only Seller uses author user ID.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_write_episode_earning_v1(p_earning public.author_earnings)
RETURNS public.author_earnings LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE e public.author_earnings%ROWTYPE:=p_earning; old_e public.author_earnings%ROWTYPE;
 t public.episode_unlock_transactions%ROWTYPE; v_ref_enabled boolean; v_verified boolean; v_seller_enabled boolean;
BEGIN
 IF e.id IS NULL OR e.unlock_transaction_id IS NULL OR e.currency IS DISTINCT FROM 'diamond'
 OR e.source_type IS DISTINCT FROM 'diamond_unlock' OR e.earning_status IS NULL OR e.earning_status NOT IN ('pending','available')
 OR e.payout_id IS NOT NULL OR e.paid_at IS NOT NULL OR coalesce(e.metadata,'{}'::jsonb) ?| ARRAY['shadow_referral_v1','shadow_seller_v1'] THEN RAISE EXCEPTION 'SELLER_INVALID_CANONICAL_EARNING'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||e.unlock_transaction_id::text,0));
 SELECT * INTO STRICT t FROM public.episode_unlock_transactions WHERE id=e.unlock_transaction_id;
 IF t.transaction_type IS DISTINCT FROM 'unlock' OR t.currency IS DISTINCT FROM 'diamond'
 OR t.user_id IS DISTINCT FROM e.reader_id OR t.author_id IS DISTINCT FROM e.author_id OR t.story_id IS DISTINCT FROM e.story_id
 OR t.episode_id IS DISTINCT FROM e.episode_id OR t.amount IS DISTINCT FROM e.paid_diamonds OR t.amount<=0 THEN RAISE EXCEPTION 'SELLER_CANONICAL_UNLOCK_MISMATCH'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.author_pages a WHERE a.id=e.author_id AND a.user_id=e.author_user_id) THEN RAISE EXCEPTION 'SELLER_AUTHOR_OWNER_MISMATCH'; END IF;
 SELECT * INTO old_e FROM public.author_earnings WHERE unlock_transaction_id=e.unlock_transaction_id;
 IF FOUND THEN
  IF old_e.reader_id IS DISTINCT FROM e.reader_id OR old_e.author_id IS DISTINCT FROM e.author_id OR old_e.story_id IS DISTINCT FROM e.story_id
  OR old_e.episode_id IS DISTINCT FROM e.episode_id OR old_e.paid_diamonds IS DISTINCT FROM e.paid_diamonds THEN RAISE EXCEPTION 'SELLER_EARNING_REPLAY_MISMATCH'; END IF;
  RETURN old_e; -- no historical credits, no duplicate deductions.
 END IF;
 -- Lock both policies in the order used by the current resolver.
 SELECT enabled INTO v_ref_enabled FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
 SELECT enabled INTO v_seller_enabled FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF v_seller_enabled IS DISTINCT FROM true THEN RETURN public.shadow_referral_write_proven_earning_v1(e); END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_referral_commissions_v1 WHERE source_unlock_key=t.id::text)
 OR EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 WHERE sale_kind='episode' AND source_key=t.id::text) THEN RAISE EXCEPTION 'SELLER_ORPHAN_COMMISSION_REVIEW_REQUIRED'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.shadow_referral_paid_unlock_evidence_v1 f WHERE f.unlock_transaction_id=t.id AND f.user_id=e.reader_id AND f.paid_diamonds=e.paid_diamonds AND f.original_diamonds=e.original_diamonds) INTO v_verified;
 IF v_verified IS TRUE AND v_ref_enabled IS TRUE AND e.paid_diamonds*2>e.original_diamonds
 AND public.shadow_referral_active_referrer_v1(e.reader_id,t.created_at) IS NOT NULL THEN
  RETURN public.shadow_referral_write_proven_earning_v1(e);
 END IF;
 e:=public.shadow_seller_prepare_episode_earning_v1(e);
 -- If the insert fails, the commission and wallet credit roll back as well.
 INSERT INTO public.author_earnings SELECT (e).* RETURNING * INTO STRICT e;
 RETURN e;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_write_episode_earning_v1(public.author_earnings) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
