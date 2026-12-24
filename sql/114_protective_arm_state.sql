-- STAGING ONLY. Durable readiness marker, not execution authorization.
BEGIN;
ALTER TABLE public.binance_bot_protective_state ADD COLUMN armed_trade_id numeric(20,0), ADD COLUMN armed_executed_at timestamptz;
ALTER TABLE public.binance_bot_protective_state ADD CONSTRAINT protective_arm_revision_pair CHECK ((armed_trade_id IS NULL) = (armed_executed_at IS NULL));
CREATE FUNCTION public.binance_bot_arm_protective_revision(p_account uuid,p_entry text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_account IS NULL OR p_entry IS NULL OR p_entry !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 UPDATE public.binance_bot_protective_state s SET armed_trade_id=s.last_trade_id,armed_executed_at=s.last_executed_at
 FROM public.binance_bot_positions p, public.binance_bot_order_reservations r, public.binance_bot_protective_drafts d
 WHERE s.account_id=p_account AND s.reservation_id=p_entry
 AND p.account_id=s.account_id AND p.symbol=s.symbol AND p.quantity=s.quantity AND p.quantity>0
 AND p.last_trade_id=s.last_trade_id AND p.last_executed_at=s.last_executed_at
 AND r.id=s.reservation_id AND r.account_id=s.account_id AND r.symbol=s.symbol AND r.side='BUY' AND r.state='RECONCILED'
 AND d.reservation_id=s.reservation_id AND d.account_id=s.account_id AND d.symbol=s.symbol AND d.stop_price>0 AND d.target_price>d.stop_price
 AND public.binance_bot_verify_position_order(p_account,p_entry) IS TRUE
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_claims c WHERE c.entry_reservation_id=s.reservation_id)
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_order_reservations x WHERE x.state IN ('RESERVED','UNKNOWN'));
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_arm_protective_revision(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_arm_protective_revision(uuid,text) TO service_role;
COMMIT;
