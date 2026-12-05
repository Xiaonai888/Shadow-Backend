-- Internal only. The canonical sale caller MUST lock/dedupe the actual sale,
-- verify all funding/eligibility/identity/price inputs, and allocate author debit
-- inside the SAME transaction. Never expose this as standalone RPC. No backfill.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_settle_commission_v1(
 p_kind text,p_source_key text,p_buyer uuid,p_story uuid,p_author uuid,
 p_original numeric,p_paid numeric,p_author_amount numeric,p_purchased_at timestamptz,
 p_referral_eligible boolean,p_seller_eligible boolean,p_usd_per_diamond numeric,p_rate_source text)
RETURNS TABLE(allocation text,recipient_user_id uuid,native_commission numeric,wallet_diamonds numeric,new_allocation boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE q record; c public.shadow_seller_commissions_v1%ROWTYPE; a public.shadow_seller_attributions_v1%ROWTYPE; w public.shadow_seller_wallet_credits_v1%ROWTYPE; v_currency text; v_credit numeric; v_ref numeric; v_key text;
BEGIN
 SELECT * INTO STRICT q FROM public.shadow_seller_resolve_commission_v1(p_kind,p_source_key,p_buyer,p_story,p_author,p_original,p_paid,p_author_amount,p_purchased_at,p_referral_eligible,p_seller_eligible);
 IF q.allocation='none' THEN RETURN QUERY SELECT 'none'::text,NULL::uuid,0::numeric,0::numeric,false; RETURN; END IF;
 IF q.allocation='referral' THEN
  IF q.reason='existing_do_not_credit_again' THEN RETURN QUERY SELECT 'referral'::text,q.recipient_user_id,q.amount,q.amount,false; RETURN; END IF;
  v_ref:=public.shadow_referral_record_commission_v1(p_source_key,p_buyer,p_author,p_original,p_paid,p_author_amount,p_purchased_at,p_referral_eligible);
  IF v_ref IS DISTINCT FROM q.amount THEN RAISE EXCEPTION 'SELLER_REFERRAL_RESOLUTION_CHANGED'; END IF;
  RETURN QUERY SELECT 'referral'::text,q.recipient_user_id,v_ref,v_ref,true; RETURN;
 END IF;
 IF q.allocation IS DISTINCT FROM 'seller' THEN RAISE EXCEPTION 'SELLER_UNKNOWN_ALLOCATION'; END IF;
 IF q.reason='existing_do_not_credit_again' THEN
  SELECT * INTO STRICT c FROM public.shadow_seller_commissions_v1 x WHERE x.sale_kind=p_kind AND x.source_key=p_source_key;
  SELECT * INTO STRICT w FROM public.shadow_seller_wallet_credits_v1 x WHERE x.commission_id=c.id;
  IF w.seller_user_id<>c.seller_user_id OR w.currency<>c.currency OR NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=w.seller_user_id AND l.event_kind='commission' AND l.source_key=w.ledger_source_key AND l.balance_delta=w.credited_diamonds AND l.reserved_delta=0) THEN RAISE EXCEPTION 'SELLER_WALLET_REPLAY_MISMATCH'; END IF;
  RETURN QUERY SELECT 'seller'::text,c.seller_user_id,c.commission_amount,w.credited_diamonds,false; RETURN;
 END IF;
 v_currency:=CASE WHEN p_kind='episode' THEN 'DIAMOND' ELSE 'USD' END;
 IF (v_currency='DIAMOND' AND p_rate_source IS NOT NULL) OR (v_currency='USD' AND (p_rate_source IS NULL OR char_length(btrim(p_rate_source)) NOT BETWEEN 1 AND 160)) THEN RAISE EXCEPTION 'SELLER_RATE_SOURCE_INVALID'; END IF;
 v_credit:=public.shadow_seller_wallet_quote_v1(v_currency,q.amount,p_usd_per_diamond);
 a:=public.shadow_seller_activate_attribution_v1(p_buyer,p_story,q.attribution_id,true);
 IF a.id IS NULL OR a.seller_user_id IS DISTINCT FROM q.recipient_user_id OR a.state<>'active' THEN RAISE EXCEPTION 'SELLER_ATTRIBUTION_CHANGED'; END IF;
 -- Shared wallet FK requires a referral identity even if seller never enrolled.
 -- This is identity provisioning only: never creates a referral link/reward.
 INSERT INTO public.shadow_referral_codes_v1(user_id,code) VALUES(a.seller_user_id,upper(replace(gen_random_uuid()::text,'-',''))) ON CONFLICT(user_id) DO NOTHING;
 INSERT INTO public.shadow_seller_commissions_v1(sale_kind,source_key,attribution_id,buyer_user_id,story_id,seller_user_id,author_user_id,currency,original_amount,paid_amount,original_author_amount,purchased_at)
 VALUES(p_kind,p_source_key,a.id,p_buyer,p_story,a.seller_user_id,p_author,v_currency,p_original,p_paid,p_author_amount,p_purchased_at) RETURNING * INTO c;
 IF c.commission_amount IS DISTINCT FROM q.amount THEN RAISE EXCEPTION 'SELLER_COMMISSION_AMOUNT_CHANGED'; END IF;
 v_key:='seller:commission:'||c.id::text;
 PERFORM public.shadow_referral_apply_ledger_v1(c.seller_user_id,'commission',v_key,v_credit,0);
 INSERT INTO public.shadow_seller_wallet_credits_v1(commission_id,seller_user_id,ledger_source_key,currency,usd_per_diamond,rate_source,credited_diamonds)
 VALUES(c.id,c.seller_user_id,v_key,v_currency,p_usd_per_diamond,p_rate_source,v_credit);
 RETURN QUERY SELECT 'seller'::text,c.seller_user_id,c.commission_amount,v_credit,true;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_settle_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean,numeric,text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_seller_settle_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean,numeric,text) IS 'Internal atomic allocation only. Caller must dedupe canonical sale and deduct native_commission from original author allocation only when new_allocation is true in same transaction. Trusted server supplies verified USD conversion rate. Never call independently or after payment.';
COMMIT;
