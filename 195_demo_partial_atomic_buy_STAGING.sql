-- Owner-only staging. Requires 101,114,139,194. No exchange calls.
-- Supports terminal partial BUY only; SELL remains held.
BEGIN;
CREATE TABLE public.binance_bot_partial_buy_settlements (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 summary jsonb NOT NULL,
 quantity numeric(48,18) NOT NULL CHECK(quantity>0),
 settled_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.binance_bot_partial_buy_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_partial_buy_settlements FROM PUBLIC,anon,authenticated,service_role;
-- Preserve the existing full-fill verifier verbatim, including its permissions.
ALTER FUNCTION public.binance_bot_verify_position_order(uuid,text) RENAME TO binance_bot_verify_full_position_order;
CREATE FUNCTION public.binance_bot_verify_position_order(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.binance_bot_verify_full_position_order(p_account,p_reservation) IS TRUE
 OR EXISTS(SELECT 1 FROM public.binance_bot_partial_buy_settlements x
 JOIN public.binance_bot_order_reservations r ON r.id=x.reservation_id AND r.account_id=x.account_id
 JOIN public.binance_bot_fill_summaries f ON f.reservation_id=r.id AND f.account_id=r.account_id
 JOIN public.binance_bot_protective_state s ON s.reservation_id=r.id AND s.account_id=r.account_id AND s.symbol=r.symbol
 WHERE x.account_id=p_account AND x.reservation_id=p_reservation AND r.side='BUY'
 AND f.summary=x.summary AND r.state IN ('RESERVED','UNKNOWN','RECONCILED'));
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_position_order(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_position_order(uuid,text) TO service_role;
CREATE FUNCTION public.binance_bot_settle_partial_buy(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; d record; p record; f record; n numeric; last_id numeric; last_at timestamptz;
BEGIN
 IF p_account IS NULL OR p_reservation IS NULL OR p_reservation !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT * INTO r FROM public.binance_bot_order_reservations WHERE id=p_reservation AND account_id=p_account AND side='BUY' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF r.state='RECONCILED' THEN RETURN EXISTS(SELECT 1 FROM public.binance_bot_partial_buy_settlements WHERE reservation_id=p_reservation AND account_id=p_account) AND public.binance_bot_verify_position_order(p_account,p_reservation); END IF;
 IF public.binance_bot_verify_terminal_partial_ledger(p_account,p_reservation) IS DISTINCT FROM true THEN RETURN false; END IF;
 SELECT * INTO d FROM public.binance_bot_protective_drafts WHERE reservation_id=r.id AND account_id=p_account AND symbol=r.symbol;
 IF NOT FOUND OR d.stop_price<=0 OR d.stop_price>=d.entry_price OR d.target_price<=d.entry_price THEN RETURN false; END IF;
 SELECT * INTO p FROM public.binance_bot_positions WHERE account_id=p_account AND symbol=r.symbol FOR UPDATE;
 IF NOT FOUND OR p.quote_asset<>'USDT' OR p.base_asset||p.quote_asset<>r.symbol THEN RETURN false; END IF;
 SELECT * INTO f FROM public.binance_bot_fill_summaries WHERE reservation_id=r.id AND account_id=p_account;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_position_events WHERE reservation_id=r.id AND commission_asset NOT IN (p.base_asset,p.quote_asset)) THEN RETURN false; END IF;
 SELECT sum(quantity-CASE WHEN commission_asset=p.base_asset THEN commission ELSE 0 END) INTO n FROM public.binance_bot_position_events WHERE reservation_id=r.id AND account_id=p_account AND symbol=r.symbol AND side='BUY';
 SELECT trade_id,executed_at INTO last_id,last_at FROM public.binance_bot_position_events WHERE reservation_id=r.id AND account_id=p_account AND symbol=r.symbol AND side='BUY' ORDER BY executed_at DESC,trade_id DESC LIMIT 1;
 IF n IS NULL OR n<=0 OR p.quantity<>n OR p.last_trade_id IS DISTINCT FROM last_id OR p.last_executed_at IS DISTINCT FROM last_at THEN RETURN false; END IF;
 -- No overlapping protective position or exit claim. Never adopt unrelated holdings.
 IF EXISTS(SELECT 1 FROM public.binance_bot_protective_state WHERE account_id=p_account AND symbol=r.symbol) THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_protective_state(reservation_id,account_id,symbol,quantity,last_trade_id,last_executed_at)
 VALUES(r.id,p_account,r.symbol,n,last_id,last_at);
 INSERT INTO public.binance_bot_partial_buy_settlements(reservation_id,account_id,summary,quantity) VALUES(r.id,p_account,f.summary,n);
 IF public.binance_bot_release_verified_order(p_account,r.id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'PARTIAL_RELEASE_FAILED'; END IF;
 IF public.binance_bot_arm_protective_revision(p_account,r.id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'PARTIAL_ARM_FAILED'; END IF;
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_settle_partial_buy(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
