BEGIN;
CREATE FUNCTION public.binance_bot_demo_portfolio_candidate_review(p_account uuid,p_reserved numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE v jsonb; ok boolean:=false;
BEGIN
 IF p_reserved IS NULL OR NOT (p_reserved>0 AND p_reserved<1e16) THEN RETURN jsonb_build_object('status','INVALID_RESERVE','withinBudget',false,'executionAllowed',false); END IF;
 v:=public.binance_bot_demo_portfolio_review(p_account);
 IF v->>'status'='REVIEW_ONLY' THEN ok:=coalesce(p_reserved<=(v->>'maxOrderQuote')::numeric AND p_reserved+(v->>'exposureQuote')::numeric<=(v->>'maxPortfolioQuote')::numeric,false); END IF;
 RETURN jsonb_build_object('status',CASE WHEN ok THEN 'BUDGET_REVIEW_ONLY' ELSE 'BLOCKED' END,'withinBudget',ok,'complete',false,'executionAllowed',false);
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_portfolio_candidate_review(uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
