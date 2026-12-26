BEGIN;
-- Permanent one-shot claim; never delete or reset after uncertain submission.
CREATE TABLE IF NOT EXISTS public.binance_bot_demo_dispatch_claim (
 order_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL, claimed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.binance_bot_demo_dispatch_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_demo_dispatch_claim FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.binance_bot_demo_dispatch_claim TO service_role;
CREATE OR REPLACE FUNCTION public.binance_bot_claim_demo_dispatch(p_account uuid,p_id text) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 INSERT INTO public.binance_bot_demo_dispatch_claim(order_id,account_id)
 SELECT r.id,r.account_id FROM public.binance_bot_order_reservations r
 JOIN public.binance_bot_active_account a ON a.account_id=r.account_id AND a.singleton
 JOIN public.binance_bot_accounts b ON b.id=r.account_id
 WHERE r.id=p_id AND r.account_id=p_account AND r.state='RESERVED' AND r.side='BUY' AND b.connected AND b.credentials IS NOT NULL
 ON CONFLICT DO NOTHING;
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_claim_demo_dispatch(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_claim_demo_dispatch(uuid,text) TO service_role;
COMMIT;
