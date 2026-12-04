-- Internal ledger mutation primitive. No client/API execution. Call only inside
-- a trusted source transaction; never use to credit arbitrary amounts.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_apply_ledger_v1(
 p_user uuid,p_kind text,p_source text,p_balance_delta numeric,p_reserved_delta numeric)
RETURNS public.shadow_referral_wallets_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE w public.shadow_referral_wallets_v1%ROWTYPE; e public.shadow_referral_ledger_v1%ROWTYPE;
BEGIN
 IF p_user IS NULL OR p_kind IS NULL OR p_source IS NULL OR length(p_source) NOT BETWEEN 1 AND 250
 OR p_balance_delta IS NULL OR p_reserved_delta IS NULL
 OR p_balance_delta::text IN ('NaN','Infinity','-Infinity') OR p_reserved_delta::text IN ('NaN','Infinity','-Infinity')
 OR p_balance_delta<>round(p_balance_delta,8) OR p_reserved_delta<>round(p_reserved_delta,8)
 THEN RAISE EXCEPTION 'REFERRAL_LEDGER_INVALID'; END IF;
 INSERT INTO public.shadow_referral_wallets_v1(user_id) VALUES(p_user) ON CONFLICT(user_id) DO NOTHING;
 SELECT * INTO STRICT w FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
 SELECT * INTO e FROM public.shadow_referral_ledger_v1 WHERE user_id=p_user AND event_kind=p_kind AND source_key=p_source;
 IF FOUND THEN
   IF e.balance_delta<>p_balance_delta OR e.reserved_delta<>p_reserved_delta THEN RAISE EXCEPTION 'REFERRAL_LEDGER_REPLAY_MISMATCH'; END IF;
   RETURN w;
 END IF;
 IF w.balance_diamonds+p_balance_delta<0 OR w.reserved_diamonds+p_reserved_delta<0
 OR w.reserved_diamonds+p_reserved_delta>w.balance_diamonds+p_balance_delta THEN RAISE EXCEPTION 'REFERRAL_INSUFFICIENT_AVAILABLE_BALANCE'; END IF;
 INSERT INTO public.shadow_referral_ledger_v1(user_id,event_kind,source_key,balance_delta,reserved_delta)
 VALUES(p_user,p_kind,p_source,p_balance_delta,p_reserved_delta);
 UPDATE public.shadow_referral_wallets_v1 SET balance_diamonds=balance_diamonds+p_balance_delta,
 reserved_diamonds=reserved_diamonds+p_reserved_delta,updated_at=clock_timestamp() WHERE user_id=p_user RETURNING * INTO w;
 RETURN w;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_apply_ledger_v1(uuid,text,text,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
