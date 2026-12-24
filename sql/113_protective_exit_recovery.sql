-- Staging only. Archive verified exit claims and rebind remaining positions atomically.
BEGIN;
CREATE TABLE public.binance_bot_protective_exit_history (
 exit_reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 entry_reservation_id text NOT NULL REFERENCES public.binance_bot_protective_state(reservation_id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 remaining_quantity numeric(48,18) NOT NULL CHECK (remaining_quantity >= 0),
 claim_snapshot jsonb NOT NULL,
 finalized_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.binance_bot_protective_exit_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_protective_exit_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.binance_bot_protective_exit_history TO service_role;
CREATE FUNCTION public.binance_bot_finalize_protective_exit(p_account uuid,p_exit text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c record; r record; s record; p record; f record; filled numeric; fee numeric; remaining numeric; last_id numeric; last_at timestamptz;
BEGIN
 IF p_account IS NULL OR p_exit IS NULL OR p_exit !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 IF EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_history WHERE exit_reservation_id=p_exit AND account_id=p_account) THEN RETURN true; END IF;
 SELECT * INTO c FROM public.binance_bot_protective_exit_claims WHERE exit_reservation_id=p_exit AND account_id=p_account FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO r FROM public.binance_bot_order_reservations WHERE id=p_exit AND account_id=p_account AND symbol=c.symbol AND side='SELL' AND state='RECONCILED';
 IF NOT FOUND OR r.quantity<>c.quantity THEN RETURN false; END IF;
 SELECT * INTO s FROM public.binance_bot_protective_state WHERE reservation_id=c.entry_reservation_id AND account_id=p_account AND symbol=c.symbol FOR UPDATE;
 IF NOT FOUND OR s.quantity<>c.quantity OR s.last_trade_id<>c.bound_last_trade_id OR s.last_executed_at<>c.bound_last_executed_at THEN RETURN false; END IF;
 IF public.binance_bot_verify_position_order(p_account,p_exit) IS DISTINCT FROM true THEN RETURN false; END IF;
 SELECT * INTO f FROM public.binance_bot_fill_summaries WHERE reservation_id=p_exit AND account_id=p_account;
 IF NOT FOUND OR f.summary->>'status' NOT IN ('FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED') THEN RETURN false; END IF;
 SELECT * INTO p FROM public.binance_bot_positions WHERE account_id=p_account AND symbol=c.symbol FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT COALESCE(sum(quantity),0),COALESCE(sum(CASE WHEN commission_asset=p.base_asset THEN commission ELSE 0 END),0) INTO filled,fee FROM public.binance_bot_position_events WHERE reservation_id=p_exit AND account_id=p_account AND symbol=c.symbol AND side='SELL';
 -- Zero fills deliberately remain held until submission provenance is implemented.
 IF filled<=0 OR filled+fee>c.quantity OR (f.summary->>'status'='FILLED' AND filled<>r.quantity) THEN RETURN false; END IF;
 remaining:=c.quantity-filled-fee;
 SELECT trade_id,executed_at INTO last_id,last_at FROM public.binance_bot_position_events WHERE reservation_id=p_exit AND account_id=p_account AND symbol=c.symbol AND side='SELL' ORDER BY executed_at DESC,trade_id DESC LIMIT 1;
 IF NOT FOUND OR p.quantity<>remaining OR p.last_trade_id IS DISTINCT FROM last_id OR p.last_executed_at IS DISTINCT FROM last_at OR (last_at,last_id)<=(c.bound_last_executed_at,c.bound_last_trade_id) THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_protective_exit_history(exit_reservation_id,entry_reservation_id,account_id,remaining_quantity,claim_snapshot) VALUES(p_exit,c.entry_reservation_id,p_account,remaining,to_jsonb(c));
 -- Closed positions retain their claim as a permanent guard. Partial exits rebind.
 IF remaining>0 THEN
 UPDATE public.binance_bot_protective_state SET quantity=remaining,last_trade_id=last_id,last_executed_at=last_at WHERE reservation_id=c.entry_reservation_id;
 DELETE FROM public.binance_bot_protective_exit_claims WHERE exit_reservation_id=p_exit;
 END IF;
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_finalize_protective_exit(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_finalize_protective_exit(uuid,text) TO service_role;
COMMIT;
