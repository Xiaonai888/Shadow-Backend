-- New internal entry point; not mounted, not a trigger, not a public RPC.
-- Call only from the verified legacy author earning writer in its transaction.
-- p_source_verified MUST come from trusted server funding/promotion verification,
-- never HTTP request metadata. No historical backfill or independent credit.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_write_episode_earning_v1(
 p_earning public.author_earnings, p_source_verified boolean)
RETURNS public.author_earnings LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE e public.author_earnings%ROWTYPE := p_earning;
 old_e public.author_earnings%ROWTYPE;
 t public.episode_unlock_transactions%ROWTYPE;
BEGIN
 IF e.id IS NULL OR e.unlock_transaction_id IS NULL OR e.currency IS DISTINCT FROM 'diamond'
 OR e.source_type IS DISTINCT FROM 'diamond_unlock' OR e.earning_status IS NULL
 OR e.earning_status NOT IN ('pending','available') OR e.payout_id IS NOT NULL OR e.paid_at IS NOT NULL
 OR coalesce(e.metadata,'{}'::jsonb) ? 'shadow_referral_v1' THEN
  RAISE EXCEPTION 'REFERRAL_INVALID_CANONICAL_EARNING'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||e.unlock_transaction_id::text,0));
 SELECT * INTO STRICT t FROM public.episode_unlock_transactions WHERE id=e.unlock_transaction_id;
 IF t.transaction_type IS DISTINCT FROM 'unlock' OR t.currency IS DISTINCT FROM 'diamond'
 OR t.user_id IS DISTINCT FROM e.reader_id OR t.author_id IS DISTINCT FROM e.author_id
 OR t.story_id IS DISTINCT FROM e.story_id OR t.episode_id IS DISTINCT FROM e.episode_id
 OR t.amount IS DISTINCT FROM e.paid_diamonds OR t.amount<=0 THEN
  RAISE EXCEPTION 'REFERRAL_CANONICAL_UNLOCK_MISMATCH'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.author_pages a WHERE a.id=e.author_id AND a.user_id=e.author_user_id) THEN
  RAISE EXCEPTION 'REFERRAL_AUTHOR_OWNER_MISMATCH'; END IF;
 SELECT * INTO old_e FROM public.author_earnings WHERE unlock_transaction_id=e.unlock_transaction_id;
 IF FOUND THEN
  IF old_e.reader_id IS DISTINCT FROM e.reader_id OR old_e.author_id IS DISTINCT FROM e.author_id
  OR old_e.story_id IS DISTINCT FROM e.story_id OR old_e.episode_id IS DISTINCT FROM e.episode_id
  OR old_e.paid_diamonds IS DISTINCT FROM e.paid_diamonds THEN RAISE EXCEPTION 'REFERRAL_EARNING_REPLAY_MISMATCH'; END IF;
  RETURN old_e; -- no credit, no backfill, no update
 END IF;
 -- Adapter returns unchanged row if disabled, unverified, expired or excluded.
 e:=public.shadow_referral_prepare_author_earning_v1(e,p_source_verified IS TRUE);
 -- Existing unique index is final protection. Do NOT swallow unique violation:
 -- rollback must also undo any new referral ledger credit.
 INSERT INTO public.author_earnings SELECT (e).* RETURNING * INTO STRICT e;
 RETURN e;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_write_episode_earning_v1(public.author_earnings,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
