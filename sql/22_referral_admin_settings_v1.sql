-- Read-only settings/overview. No enable, mutation, or new configuration source.
-- Policy changes must later use authenticated owner actions and audit history.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_admin_settings_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('policy',to_jsonb(p),'rewardPolicy',to_jsonb(r),'settingsWritable',false)
 FROM public.shadow_referral_policy_v1 p CROSS JOIN public.shadow_referral_reward_policy_v1 r WHERE p.id=1 AND r.id=1;
$$;
CREATE OR REPLACE FUNCTION public.shadow_referral_admin_overview_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('total_referrals',l.total,'active_referrals',l.active,'expired_referrals',l.expired,
 'qualified_readers',q.total,'reader_rewards',g.readers,'milestone_rewards',g.milestones,
 'pending_requests',w.pending,'processing_requests',w.processing,'open_requested_usd',w.amount::text)
 FROM (SELECT count(*) total,count(*) FILTER(WHERE linked_at<=statement_timestamp() AND expires_at>statement_timestamp()) active,
  count(*) FILTER(WHERE expires_at<=statement_timestamp()) expired FROM public.shadow_referral_links_v1) l
 CROSS JOIN (SELECT count(*) total FROM public.shadow_referral_qualified_readers_v1) q
 CROSS JOIN (SELECT count(*) FILTER(WHERE reward_kind='reader') readers,count(*) FILTER(WHERE reward_kind='milestone') milestones FROM public.shadow_referral_reward_grants_v1) g
 CROSS JOIN (SELECT count(*) FILTER(WHERE status='pending') pending,count(*) FILTER(WHERE status='processing') processing,
  coalesce(sum(amount_usd),0) amount FROM public.shadow_referral_withdrawal_requests_v1 WHERE amount_usd>=10 AND status IN ('pending','processing')) w;
$$;
REVOKE ALL ON FUNCTION public.shadow_referral_admin_settings_v1(),public.shadow_referral_admin_overview_v1() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
