-- Staging only. Requires corrected 195, 194 and 113. No exchange calls.
BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_partial_sell_settlements (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 summary jsonb NOT NULL,
 remaining_quantity numeric(48,18) NOT NULL CHECK (remaining_quantity>=0),
 claim_snapshot jsonb NOT NULL
);
ALTER TABLE public.binance_bot_partial_sell_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_partial_sell_settlements FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.binance_bot_partial_sell_settlements TO service_role;
CREATE OR REPLACE FUNCTION public.binance_bot_verify_settled_partial_sell(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.binance_bot_partial_sell_settlements x
 JOIN public.binance_bot_order_reservations r ON r.id=x.reservation_id AND r.account_id=x.account_id
 JOIN public.binance_bot_fill_summaries f ON f.reservation_id=r.id AND f.account_id=r.account_id AND f.summary=x.summary
 WHERE r.id=p_reservation AND r.account_id=p_account AND r.side='SELL'
 AND (CASE WHEN r.state IN ('RESERVED','UNKNOWN') THEN
 public.binance_bot_verify_terminal_partial_ledger(p_account,p_reservation)
 AND EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_claims c WHERE c.exit_reservation_id=r.id AND to_jsonb(c)=x.claim_snapshot)
 WHEN r.state='RECONCILED' THEN EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_history h WHERE h.exit_reservation_id=r.id AND h.account_id=p_account AND h.claim_snapshot=x.claim_snapshot AND h.remaining_quantity=x.remaining_quantity)
 OR (public.binance_bot_verify_terminal_partial_ledger(p_account,p_reservation) IS NOT TRUE AND EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_claims c WHERE c.exit_reservation_id=r.id AND to_jsonb(c)=x.claim_snapshot))
 ELSE false END));
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_settled_partial_sell(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_settled_partial_sell(uuid,text) TO service_role;
-- Existing release verifier intentionally unchanged; settlement rolls back until reviewed integration.
CREATE OR REPLACE FUNCTION public.binance_bot_settle_partial_sell(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; c record; s record; p record; f record; sold numeric; remaining numeric;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT * INTO r FROM public.binance_bot_order_reservations WHERE id=p_reservation AND account_id=p_account AND side='SELL' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF r.state='RECONCILED' THEN RETURN EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_history h JOIN public.binance_bot_partial_sell_settlements x ON x.reservation_id=h.exit_reservation_id AND x.account_id=h.account_id AND x.remaining_quantity=h.remaining_quantity WHERE h.exit_reservation_id=p_reservation AND h.account_id=p_account); END IF;
 IF public.binance_bot_verify_terminal_partial_ledger(p_account,p_reservation) IS DISTINCT FROM true THEN RETURN false; END IF;
 SELECT * INTO c FROM public.binance_bot_protective_exit_claims WHERE exit_reservation_id=r.id AND account_id=p_account AND symbol=r.symbol FOR UPDATE;
 IF NOT FOUND OR c.quantity<>r.quantity THEN RETURN false; END IF;
 SELECT * INTO s FROM public.binance_bot_protective_state WHERE reservation_id=c.entry_reservation_id AND account_id=p_account AND symbol=r.symbol FOR UPDATE;
 IF NOT FOUND OR s.quantity<>c.quantity OR s.last_trade_id IS DISTINCT FROM c.bound_last_trade_id OR s.last_executed_at IS DISTINCT FROM c.bound_last_executed_at THEN RETURN false; END IF;
 SELECT * INTO p FROM public.binance_bot_positions WHERE account_id=p_account AND symbol=r.symbol FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO f FROM public.binance_bot_fill_summaries WHERE reservation_id=r.id AND account_id=p_account;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_position_events WHERE reservation_id=r.id AND commission_asset NOT IN (p.base_asset,p.quote_asset)) THEN RETURN false; END IF;
 SELECT sum(quantity+CASE WHEN commission_asset=p.base_asset THEN commission ELSE 0 END) INTO sold FROM public.binance_bot_position_events WHERE reservation_id=r.id AND account_id=p_account AND symbol=r.symbol AND side='SELL';
 remaining:=c.quantity-sold;
 IF sold IS NULL OR sold<=0 OR remaining<0 OR p.quantity<>remaining THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_partial_sell_settlements(reservation_id,account_id,summary,remaining_quantity,claim_snapshot) VALUES(r.id,p_account,f.summary,remaining,to_jsonb(c));
 IF public.binance_bot_release_verified_order(p_account,r.id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'PARTIAL_SELL_RELEASE_FAILED'; END IF;
 IF public.binance_bot_finalize_protective_exit(p_account,r.id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'PARTIAL_SELL_FINALIZE_FAILED'; END IF;
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_settle_partial_sell(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
