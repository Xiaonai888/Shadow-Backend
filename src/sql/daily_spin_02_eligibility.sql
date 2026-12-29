BEGIN;
-- Internal only. Call from the verified paid-unlock transaction, never from a client.
CREATE OR REPLACE FUNCTION public.daily_spin_record_unlock_v1(p_user_id uuid,p_event_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE d date; n integer;
BEGIN
 PERFORM 1 FROM public.user_wallets WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Wallet missing'; END IF;
 d := (clock_timestamp() AT TIME ZONE 'Asia/Phnom_Penh')::date;
 INSERT INTO public.daily_spin_days(user_id,day_key) VALUES(p_user_id,d) ON CONFLICT DO NOTHING;
 INSERT INTO public.daily_spin_unlock_events(user_id,event_id,day_key) VALUES(p_user_id,p_event_id,d) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n=0 THEN RETURN false; END IF;
 UPDATE public.daily_spin_days SET earned=earned+1 WHERE user_id=p_user_id AND day_key=d AND earned<5;
 RETURN FOUND;
END; $$;
CREATE OR REPLACE FUNCTION public.daily_spin_status_v1(p_user_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('day_key',d,'next_reset_at',((d+1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh'),'earned_spins',coalesce(s.earned,0),'used_spins',coalesce(s.used,0),'available_spins',1+coalesce(s.earned,0)-coalesce(s.used,0),'total_spins',1+coalesce(s.earned,0),'max_spins',6,'free_spins',1)
 FROM (SELECT (statement_timestamp() AT TIME ZONE 'Asia/Phnom_Penh')::date AS d) x LEFT JOIN public.daily_spin_days s ON s.user_id=p_user_id AND s.day_key=x.d;
$$;
REVOKE ALL ON FUNCTION public.daily_spin_record_unlock_v1(uuid,text),public.daily_spin_status_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.daily_spin_record_unlock_v1(uuid,text),public.daily_spin_status_v1(uuid) TO service_role;
COMMIT;
