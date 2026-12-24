-- Staging only. Durable verified position binding; never submits orders.
BEGIN;
CREATE TABLE public.binance_bot_protective_state (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_protective_drafts(reservation_id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL,
 quantity numeric(48,18) NOT NULL CHECK(quantity>0),
 last_trade_id numeric(20,0) NOT NULL,
 last_executed_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.binance_bot_protective_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_protective_state FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.binance_bot_protective_state TO service_role;
CREATE FUNCTION public.binance_bot_bind_protective_state(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d record; p record; r record; n numeric; last_id numeric; last_at timestamptz;
BEGIN
 IF p_account IS NULL OR p_reservation IS NULL OR p_reservation !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT * INTO d FROM public.binance_bot_protective_drafts WHERE reservation_id=p_reservation AND account_id=p_account;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO r FROM public.binance_bot_order_reservations WHERE id=p_reservation AND account_id=p_account AND symbol=d.symbol AND side='BUY' AND state='RECONCILED';
 IF NOT FOUND THEN RETURN false; END IF;
 IF public.binance_bot_verify_position_order(p_account,p_reservation) IS DISTINCT FROM true THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_fill_summaries WHERE reservation_id=p_reservation AND account_id=p_account AND summary->>'status'='FILLED' AND (summary->>'quantity')::numeric=r.quantity) THEN RETURN false; END IF;
 SELECT * INTO p FROM public.binance_bot_positions WHERE account_id=p_account AND symbol=d.symbol FOR UPDATE;
 IF NOT FOUND OR p.quote_asset<>'USDT' OR p.base_asset||p.quote_asset<>d.symbol THEN RETURN false; END IF;
 SELECT sum(quantity-CASE WHEN commission_asset=p.base_asset THEN commission ELSE 0 END) INTO n FROM public.binance_bot_position_events WHERE reservation_id=p_reservation AND account_id=p_account AND symbol=d.symbol AND side='BUY';
 SELECT trade_id,executed_at INTO last_id,last_at FROM public.binance_bot_position_events WHERE reservation_id=p_reservation AND account_id=p_account AND symbol=d.symbol AND side='BUY' ORDER BY executed_at DESC,trade_id DESC LIMIT 1;
 IF n IS NULL OR n<=0 OR p.quantity<>n OR p.last_trade_id IS DISTINCT FROM last_id OR p.last_executed_at IS DISTINCT FROM last_at THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_protective_state(reservation_id,account_id,symbol,quantity,last_trade_id,last_executed_at) VALUES(p_reservation,p_account,d.symbol,n,last_id,last_at) ON CONFLICT DO NOTHING;
 RETURN EXISTS(SELECT 1 FROM public.binance_bot_protective_state s WHERE s.reservation_id=p_reservation AND s.account_id=p_account AND s.symbol=d.symbol AND s.quantity=n AND s.last_trade_id=last_id AND s.last_executed_at=last_at);
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_bind_protective_state(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_bind_protective_state(uuid,text) TO service_role;
COMMIT;
