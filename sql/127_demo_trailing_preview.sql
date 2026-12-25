-- STAGING ONLY. Research peak, never an execution or reservation input.
BEGIN;
CREATE TABLE public.binance_bot_demo_trailing_preview (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_protective_state(reservation_id),
 trade_id numeric(20,0) NOT NULL,
 executed_at timestamptz NOT NULL,
 peak numeric(48,18) NOT NULL CHECK(peak>0),
 observed_at timestamptz NOT NULL
);
ALTER TABLE public.binance_bot_demo_trailing_preview ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_demo_trailing_preview FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.binance_bot_record_trailing_preview(p_account uuid,p_entry text,p_symbol text,p_trade text,p_executed timestamptz,p_bid numeric,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s jsonb; v_peak numeric; v_at timestamptz; denied jsonb := '{"status":"BLOCKED","executionAllowed":false,"researchOnly":true}'::jsonb;
BEGIN
 IF p_bid IS NULL OR p_bid<=0 OR p_bid>=1e16 OR p_at IS NULL OR NOT pg_catalog.isfinite(p_at) OR p_at>clock_timestamp() OR p_at<clock_timestamp()-interval '2 seconds' THEN RETURN denied; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 s:=public.binance_bot_demo_protection_snapshot(p_account,p_entry,p_symbol);
 IF s->>'status' IS DISTINCT FROM 'ARMED_SNAPSHOT' OR s->>'lastTradeId' IS DISTINCT FROM p_trade OR (s->>'lastExecutedAt')::timestamptz IS DISTINCT FROM p_executed OR p_at<p_executed OR p_at<clock_timestamp()-interval '2 seconds' THEN RETURN denied; END IF;
 INSERT INTO public.binance_bot_demo_trailing_preview AS t(reservation_id,trade_id,executed_at,peak,observed_at)
 VALUES(p_entry,p_trade::numeric,p_executed,greatest(p_bid,(s->>'entryPrice')::numeric),p_at)
 ON CONFLICT(reservation_id) DO UPDATE SET trade_id=excluded.trade_id,executed_at=excluded.executed_at,
 peak=CASE WHEN (t.trade_id,t.executed_at)=(excluded.trade_id,excluded.executed_at) THEN greatest(t.peak,excluded.peak) ELSE excluded.peak END,
 observed_at=excluded.observed_at WHERE excluded.observed_at>t.observed_at
 RETURNING peak,observed_at INTO v_peak,v_at;
 IF NOT FOUND THEN RETURN denied; END IF;
 RETURN jsonb_build_object('status','PEAK_RECORDED','peak',v_peak::text,'executionAllowed',false,'researchOnly',true);
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_record_trailing_preview(uuid,text,text,text,timestamptz,numeric,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_record_trailing_preview(uuid,text,text,text,timestamptz,numeric,timestamptz) TO service_role;
COMMIT;
