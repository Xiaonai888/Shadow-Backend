BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_worker_claim (
 singleton boolean PRIMARY KEY CHECK(singleton),
 slot bigint NOT NULL CHECK(slot >= 0),
 claimed_at timestamptz NOT NULL
);
ALTER TABLE public.binance_bot_worker_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_worker_claim FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.binance_bot_worker_claim TO service_role;
CREATE OR REPLACE FUNCTION public.binance_bot_claim_demo_tick(p_time bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE t timestamptz := clock_timestamp(); ms bigint; s bigint;
BEGIN
 ms := floor(extract(epoch FROM t)*1000)::bigint;
 IF p_time IS NULL OR p_time < 0 OR p_time < ms-900000 OR p_time > ms+60000 THEN RETURN false; END IF;
 s := p_time/300000;
 INSERT INTO public.binance_bot_worker_claim(singleton,slot,claimed_at) VALUES(true,s,t)
 ON CONFLICT(singleton) DO UPDATE SET slot=excluded.slot,claimed_at=excluded.claimed_at
 WHERE binance_bot_worker_claim.slot < excluded.slot AND binance_bot_worker_claim.claimed_at <= excluded.claimed_at - interval '5 minutes';
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_claim_demo_tick(bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_claim_demo_tick(bigint) TO service_role;
COMMIT;
