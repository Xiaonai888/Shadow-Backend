BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_fill_summaries (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 summary jsonb NOT NULL CHECK(jsonb_typeof(summary)='object'),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.binance_bot_fill_summaries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_fill_summaries FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.binance_bot_fill_summaries TO service_role;
CREATE OR REPLACE FUNCTION public.binance_bot_record_fill_summary(p_id text,p_account uuid,p_summary jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE id=p_id AND account_id=p_account AND state IN ('RESERVED','UNKNOWN')) THEN RETURN false; END IF;
 IF p_summary IS NULL OR jsonb_typeof(p_summary)<>'object' OR pg_column_size(p_summary)>65536 OR coalesce(p_summary->>'status','') NOT IN ('FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED') THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_fill_summaries(reservation_id,account_id,summary) VALUES(p_id,p_account,p_summary) ON CONFLICT DO NOTHING;
 RETURN EXISTS(SELECT 1 FROM public.binance_bot_fill_summaries WHERE reservation_id=p_id AND account_id=p_account AND summary=p_summary);
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_record_fill_summary(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_record_fill_summary(text,uuid,jsonb) TO service_role;
COMMIT;
