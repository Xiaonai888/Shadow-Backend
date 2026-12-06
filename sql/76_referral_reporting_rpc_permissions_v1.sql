-- Existing Batch 15 reports; no schema, wallet, payout, policy or legacy RPC change.
BEGIN;
REVOKE ALL ON FUNCTION public.get_admin_episode_income_summary_referral_v2(timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.get_admin_income_summary_aggregates_referral_v2(timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.get_admin_episode_sales_page_referral_v2(timestamptz,timestamptz,text,text,text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_episode_income_summary_referral_v2(timestamptz,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_income_summary_aggregates_referral_v2(timestamptz,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_episode_sales_page_referral_v2(timestamptz,timestamptz,text,text,text,integer,integer) TO service_role;
COMMIT;
