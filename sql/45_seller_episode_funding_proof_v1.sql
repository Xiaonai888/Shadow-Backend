-- Internal, no writes. Existing funded unlock evidence is authoritative.
-- This candidate supports ordinary single episodes, >50% paid only.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_episode_funding_proof_v1(p_earning public.author_earnings)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.shadow_referral_paid_unlock_evidence_v1 f
  JOIN public.episode_unlock_transactions t ON t.id=f.unlock_transaction_id
  JOIN public.author_pages ap ON ap.id=t.author_id
  JOIN public.stories s ON s.id=t.story_id AND s.author_id=ap.id AND s.user_id=ap.user_id
  JOIN public.episodes ep ON ep.id=t.episode_id AND ep.story_id=s.id
  WHERE t.id=(p_earning).unlock_transaction_id AND t.user_id=(p_earning).reader_id AND f.user_id=t.user_id
   AND t.author_id=(p_earning).author_id AND ap.user_id=(p_earning).author_user_id
   AND t.story_id=(p_earning).story_id AND t.episode_id=(p_earning).episode_id
   AND t.currency='diamond' AND t.transaction_type='unlock' AND t.amount=f.paid_diamonds
   AND t.metadata->>'purchase_key'=f.purchase_key
   AND t.amount=(p_earning).paid_diamonds AND f.original_diamonds=(p_earning).original_diamonds
   AND f.paid_diamonds>0 AND f.original_diamonds>=f.paid_diamonds AND f.paid_diamonds*2>f.original_diamonds
   AND f.paid_diamonds=round(f.paid_diamonds,4) AND f.original_diamonds=round(f.original_diamonds,4)
   AND t.created_at IS NOT NULL AND t.created_at<=statement_timestamp()
   AND (p_earning).reader_id<>(p_earning).author_user_id
   AND (s.is_shadow_exclusive IS NOT TRUE OR s.exclusive_status='approved')
   AND public.shadow_seller_story_eligible_v1(s.id,t.user_id)
 );
$$;
REVOKE ALL ON FUNCTION public.shadow_seller_episode_funding_proof_v1(public.author_earnings) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
