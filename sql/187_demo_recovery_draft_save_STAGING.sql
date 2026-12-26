BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_recovery_draft_save(p_account uuid,p_id text,p_draft jsonb) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE k text; v numeric; q numeric; p numeric; s numeric; t numeric; r numeric;
BEGIN
 IF NOT coalesce(p_id ~ '^shd_[0-9a-f]{32}$' AND p_draft->>'id'=p_id AND p_draft->>'accountId'=p_account::text AND p_draft->>'status'='DRAFT_ONLY' AND p_draft->'executionAllowed'='false'::jsonb AND p_draft->>'symbol' ~ '^[A-Z0-9]{2,16}USDT$' AND p_draft->>'side'='BUY' AND p_draft->>'type'='LIMIT' AND p_draft->>'timeInForce'='GTC',false) THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['quantity','price','reservedQuote','stopPrice','targetPrice'] LOOP
 IF NOT coalesce(jsonb_typeof(p_draft->k)='string' AND p_draft->>k ~ '^(0|[1-9][0-9]{0,15})(\.[0-9]{1,16})?$',false) THEN RETURN false; END IF;
 v:=(p_draft->>k)::numeric; IF v<=0 THEN RETURN false; END IF;
 END LOOP;
 q:=(p_draft->>'quantity')::numeric; p:=(p_draft->>'price')::numeric; r:=(p_draft->>'reservedQuote')::numeric; s:=(p_draft->>'stopPrice')::numeric; t:=(p_draft->>'targetPrice')::numeric;
 IF s>=p OR t<=p OR r<q*p THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_active_account a JOIN public.binance_bot_accounts b ON b.id=a.account_id WHERE a.singleton AND b.id=p_account AND b.connected AND b.credentials IS NOT NULL) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE id=p_id OR state IN ('RESERVED','UNKNOWN')) THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_demo_recovery_draft_journal(id,account_id,draft) VALUES(p_id,p_account,jsonb_build_object('id',p_id,'accountId',p_account::text,'status','DRAFT_ONLY','executionAllowed',false,'symbol',p_draft->>'symbol','side','BUY','type','LIMIT','timeInForce','GTC','quantity',p_draft->>'quantity','price',p_draft->>'price','reservedQuote',p_draft->>'reservedQuote','stopPrice',p_draft->>'stopPrice','targetPrice',p_draft->>'targetPrice')) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_recovery_draft_save(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
