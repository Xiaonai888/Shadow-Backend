BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_active_account (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 account_id uuid REFERENCES public.binance_bot_accounts(id)
);
ALTER TABLE public.binance_bot_active_account ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_active_account FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.binance_bot_active_account TO service_role;
CREATE OR REPLACE FUNCTION public.binance_bot_select_account(p_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
 PERFORM 1 FROM public.binance_bot_accounts WHERE id=p_id AND connected AND credentials IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_NOT_FOUND'; END IF;
 INSERT INTO public.binance_bot_active_account(singleton,account_id) VALUES(true,p_id)
 ON CONFLICT(singleton) DO UPDATE SET account_id=excluded.account_id;
 RETURN p_id;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_select_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_select_account(uuid) TO service_role;
GRANT INSERT, UPDATE ON public.binance_bot_active_account TO service_role;
COMMIT;
