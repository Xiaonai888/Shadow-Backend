BEGIN;
CREATE OR REPLACE FUNCTION public.claim_task_center_checkin_v1(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 w public.user_wallets%ROWTYPE;
 c public.reader_checkins%ROWTYPE;
 u public.users%ROWTYPE;
 h public.reader_reward_history%ROWTYPE;
 t timestamptz;
 d date;
 n integer;
 coins integer;
 vouchers integer;
 diamonds integer;
 chance double precision;
 reward jsonb;
BEGIN
 SELECT * INTO w FROM public.user_wallets WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Wallet missing'; END IF;
 SELECT * INTO u FROM public.users WHERE id=p_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'User missing'; END IF;
 SELECT * INTO c FROM public.reader_checkins WHERE user_id=p_user_id FOR UPDATE;
 t := clock_timestamp(); d := (t AT TIME ZONE 'Asia/Phnom_Penh')::date;
 IF c.last_claim_date = d THEN
 RETURN jsonb_build_object('already_claimed',true,'wallet',to_jsonb(w),'check_in',to_jsonb(c),'reward',NULL,'history_item',NULL);
 END IF;
 n := CASE WHEN c.last_claim_date = d-1 THEN (coalesce(c.current_day,0)%7)+1 ELSE 1 END;
 IF n NOT BETWEEN 1 AND 7 THEN RAISE EXCEPTION 'Invalid streak'; END IF;
 vouchers := CASE WHEN n=7 THEN 1 ELSE 0 END;
 diamonds := CASE WHEN lower(trim(coalesce(u.role::text,''))) IN ('premium','vip') OR (u.is_premium IS TRUE AND u.premium_expires_at > t) THEN 1 ELSE 0 END;
 chance := random();
 coins := CASE WHEN n<>7 THEN n*50 WHEN chance<0.55 THEN 500 WHEN chance<0.8 THEN 600 WHEN chance<0.95 THEN 800 ELSE 1000 END;
 INSERT INTO public.reader_checkins(user_id,streak_count,current_day,last_claim_date,total_claims,updated_at)
 VALUES(p_user_id,n,n,d,coalesce(c.total_claims,0)+1,t)
 ON CONFLICT(user_id) DO UPDATE SET streak_count=excluded.streak_count,current_day=excluded.current_day,last_claim_date=excluded.last_claim_date,total_claims=excluded.total_claims,updated_at=excluded.updated_at RETURNING * INTO c;
 UPDATE public.user_wallets SET gem_balance=coalesce(gem_balance,0)+coins,voucher_balance=coalesce(voucher_balance,0)+vouchers,diamond_balance=coalesce(diamond_balance,0)+diamonds,updated_at=t WHERE user_id=p_user_id RETURNING * INTO STRICT w;
 reward := jsonb_build_object('day',n,'gems',coins,'coins',coins,'vouchers',vouchers,'diamonds',diamonds,'story_cards',0,'gift',n=7);
 INSERT INTO public.reader_reward_history(user_id,source_key,source_title,amount_gems,amount_diamonds,amount_vouchers,story_cards,metadata)
 VALUES(p_user_id,'daily_bonus',CASE WHEN n=7 THEN 'Daily Gift' ELSE 'Daily Check-in' END,coins,diamonds,vouchers,0,jsonb_build_object('day',n,'streak_count',n,'gift',n=7,'coins',coins,'diamonds',diamonds,'vouchers',vouchers)) RETURNING * INTO h;
 RETURN jsonb_build_object('already_claimed',false,'wallet',to_jsonb(w),'check_in',to_jsonb(c),'reward',reward,'history_item',to_jsonb(h));
END; $$;
REVOKE ALL ON FUNCTION public.claim_task_center_checkin_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_task_center_checkin_v1(uuid) TO service_role;
COMMIT;
