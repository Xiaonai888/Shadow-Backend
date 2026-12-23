BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_order_reservations (
 id text PRIMARY KEY CHECK(id ~ '^shd_[0-9a-f]{32}$'),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL, side text NOT NULL CHECK(side IN ('BUY','SELL')),
 quantity numeric NOT NULL CHECK(quantity>0),
 state text NOT NULL DEFAULT 'RESERVED' CHECK(state IN ('RESERVED','UNKNOWN','RECONCILED')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS binance_bot_one_unresolved_order ON public.binance_bot_order_reservations ((true)) WHERE state IN ('RESERVED','UNKNOWN');
ALTER TABLE public.binance_bot_order_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_order_reservations FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.binance_bot_order_reservations TO service_role;
CREATE OR REPLACE FUNCTION public.binance_bot_reserve_order(p_account uuid,p_id text,p_symbol text,p_side text,p_quantity numeric) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 IF NOT EXISTS (SELECT 1 FROM public.binance_bot_active_account a JOIN public.binance_bot_accounts b ON b.id=a.account_id WHERE a.singleton AND b.id=p_account AND b.connected AND b.credentials IS NOT NULL) THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_order_reservations(id,account_id,symbol,side,quantity) VALUES(p_id,p_account,p_symbol,p_side,p_quantity) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END; $$;
CREATE OR REPLACE FUNCTION public.binance_bot_resolve_order(p_id text,p_state text) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_state NOT IN ('UNKNOWN','RECONCILED') THEN RETURN false; END IF;
 UPDATE public.binance_bot_order_reservations SET state=p_state WHERE id=p_id AND state IN ('RESERVED','UNKNOWN'); RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_reserve_order(uuid,text,text,text,numeric),public.binance_bot_resolve_order(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_reserve_order(uuid,text,text,text,numeric),public.binance_bot_resolve_order(text,text) TO service_role;
COMMIT;
