-- Read-only service-role boundary. No wallet or policy mutation.
-- Caller must authenticate reader and enforce owner permissions for admin calls.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_read_server_v1(
 p_action text,p_user uuid DEFAULT NULL,p_page integer DEFAULT 1,
 p_filter text DEFAULT NULL,p_month text DEFAULT NULL,p_search text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 IF p_action IN ('overview','readers','history','rewards','withdrawals') THEN
  IF p_user IS NULL THEN RAISE EXCEPTION 'REFERRAL_USER_REQUIRED'; END IF;
  PERFORM public.shadow_referral_require_enabled_v1();
 ELSIF p_action NOT IN ('admin_readers','admin_income','admin_overview','admin_settings','admin_risk','admin_withdrawals') OR p_action IS NULL THEN
  RAISE EXCEPTION 'REFERRAL_INVALID_READ_ACTION';
 END IF;
 CASE p_action
 WHEN 'overview' THEN
  SELECT to_jsonb(r)||jsonb_build_object('balance_diamonds',r.balance_diamonds::text,'reserved_diamonds',r.reserved_diamonds::text,'available_diamonds',r.available_diamonds::text,'net_earned_diamonds',r.net_earned_diamonds::text) INTO v_result FROM public.shadow_referral_overview_v1(p_user) r;
 WHEN 'readers' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('net_commission_diamonds',r.net_commission_diamonds::text) ORDER BY r.linked_at DESC,r.reader_id),'[]'::jsonb) INTO v_result FROM public.shadow_referral_readers_page_v1(p_user,p_page) r;
 WHEN 'history' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('balance_delta',r.balance_delta::text,'reserved_delta',r.reserved_delta::text) ORDER BY r.created_at DESC,r.id DESC),'[]'::jsonb) INTO v_result FROM public.shadow_referral_history_page_v1(p_user,p_page,p_filter) r;
 WHEN 'rewards' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC,r.id DESC),'[]'::jsonb) INTO v_result FROM public.shadow_referral_rewards_page_v1(p_user,p_page) r;
 WHEN 'withdrawals' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('diamonds',r.diamonds::text,'amount_usd',r.amount_usd::text) ORDER BY r.requested_at DESC,r.id DESC),'[]'::jsonb) INTO v_result FROM public.shadow_referral_withdrawals_page_v1(p_user,p_page) r;
 WHEN 'admin_readers' THEN v_result:=public.shadow_referral_admin_readers_v1(p_page,p_search,coalesce(p_filter,'all'));
 WHEN 'admin_income' THEN v_result:=public.shadow_referral_admin_income_v1(p_month,p_page);
 WHEN 'admin_overview' THEN v_result:=public.shadow_referral_admin_overview_v1();
 WHEN 'admin_settings' THEN v_result:=public.shadow_referral_admin_settings_v1();
 WHEN 'admin_risk' THEN v_result:=public.shadow_referral_admin_risk_review_v1(p_user);
 WHEN 'admin_withdrawals' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('diamonds',r.diamonds::text,'amount_usd',r.amount_usd::text) ORDER BY r.requested_at DESC,r.id DESC),'[]'::jsonb) INTO v_result FROM public.shadow_referral_admin_withdrawals_page_v1(p_page,coalesce(p_filter,'open')) r;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'REFERRAL_INVALID_DATABASE_RESPONSE'; END IF;
 RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_read_server_v1(text,uuid,integer,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_read_server_v1(text,uuid,integer,text,text,text) TO service_role;
COMMIT;
