-- Batch 24. Shared live story eligibility, internal only. No policy activation.
-- Automatic author participation must be explicitly approved in the existing
-- policy before this can return true. Opt-in is deliberately unavailable until
-- a canonical author consent source is integrated. Actual sale/discount/funding
-- eligibility MUST be checked separately by the payment transaction.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_story_eligible_v1(p_story uuid,p_viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1
  FROM public.shadow_seller_policy_v1 p
  JOIN public.stories s ON s.id=p_story
  JOIN public.author_pages ap ON ap.id=s.author_id AND ap.user_id=s.user_id AND ap.status='active'
  JOIN public.users au ON au.id=s.user_id AND au.is_active IS TRUE
  LEFT JOIN public.users v ON v.id=p_viewer AND v.is_active IS TRUE
  WHERE p.id=1 AND p.enabled IS TRUE AND p.author_eligibility_mode='automatic'
   AND s.status='published' AND s.deleted_at IS NULL
   AND (p_viewer IS NULL OR v.id IS NOT NULL)
   AND (s.is_adult IS NOT TRUE OR (v.date_of_birth IS NOT NULL AND v.date_of_birth::date <= (CURRENT_DATE - interval '18 years')::date))
   AND EXISTS(SELECT 1 FROM public.episodes e WHERE e.story_id=s.id AND e.episode_number=1
    AND e.status='published' AND e.deleted_at IS NULL
    AND (e.first_published_at IS NULL OR e.first_published_at<=statement_timestamp())
    AND (e.scheduled_at IS NULL OR e.scheduled_at<=statement_timestamp())
    AND (e.is_adult IS NOT TRUE OR (v.date_of_birth IS NOT NULL AND v.date_of_birth::date <= (CURRENT_DATE - interval '18 years')::date)))
 );
$$;
REVOKE ALL ON FUNCTION public.shadow_seller_story_eligible_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
