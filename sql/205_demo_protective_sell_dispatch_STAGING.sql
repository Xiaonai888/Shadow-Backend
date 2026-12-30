-- STAGING ONLY. Requires 085, 119, 192. No runtime grant.
BEGIN;
CREATE FUNCTION public.binance_bot_authorize_protective_sell_dispatch(
 p_account uuid,p_entry text,p_exit text,p_symbol text,p_quantity numeric,
 p_trigger text,p_trade_id numeric,p_executed_at timestamptz
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE risk jsonb;
BEGIN
 IF NOT coalesce(p_account IS NOT NULL AND p_entry ~ '^shd_[0-9a-f]{32}$' AND p_exit ~ '^shd_[0-9a-f]{32}$' AND p_entry<>p_exit AND p_symbol ~ '^[A-Z0-9]{2,16}USDT$' AND p_quantity>0 AND p_quantity<1e16 AND p_quantity=round(p_quantity,16) AND p_trigger IN ('STOP_LOSS','TAKE_PROFIT') AND p_trade_id>=0 AND p_trade_id<1e20 AND p_trade_id=trunc(p_trade_id) AND pg_catalog.isfinite(p_executed_at),false) THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_claims c
 JOIN public.binance_bot_order_reservations r ON r.id=c.exit_reservation_id AND r.account_id=c.account_id AND r.symbol=c.symbol
 JOIN public.binance_bot_protective_state s ON s.reservation_id=c.entry_reservation_id AND s.account_id=c.account_id AND s.symbol=c.symbol
 JOIN public.binance_bot_positions p ON p.account_id=s.account_id AND p.symbol=s.symbol
 JOIN public.binance_bot_active_account a ON a.singleton AND a.account_id=c.account_id
 JOIN public.binance_bot_accounts b ON b.id=c.account_id AND b.connected AND b.credentials IS NOT NULL
 JOIN public.binance_bot_order_reservations e ON e.id=c.entry_reservation_id AND e.account_id=c.account_id AND e.symbol=c.symbol AND e.side='BUY' AND e.state='RECONCILED'
 WHERE c.account_id=p_account AND c.entry_reservation_id=p_entry AND c.exit_reservation_id=p_exit AND c.symbol=p_symbol AND c.quantity=p_quantity AND c.trigger_kind=p_trigger AND c.bound_last_trade_id=p_trade_id AND c.bound_last_executed_at=p_executed_at
 AND r.side='SELL' AND r.state='RESERVED' AND r.quantity=p_quantity
 AND s.quantity=p_quantity AND s.last_trade_id=p_trade_id AND s.last_executed_at=p_executed_at AND s.armed_trade_id=p_trade_id AND s.armed_executed_at=p_executed_at
 AND p.quantity=p_quantity AND p.last_trade_id=p_trade_id AND p.last_executed_at=p_executed_at AND p.quote_asset='USDT' AND p.base_asset||p.quote_asset=p_symbol
 AND c.created_at BETWEEN clock_timestamp()-interval '15 seconds' AND clock_timestamp()
 AND NOT EXISTS(SELECT 1 FROM public.binance_bot_order_reservations x WHERE x.id<>p_exit AND x.state IN ('RESERVED','UNKNOWN'))
 AND NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_history h WHERE h.exit_reservation_id=p_exit)
 ) THEN RETURN false; END IF;
 IF public.binance_bot_verify_position_order(p_account,p_entry) IS DISTINCT FROM true THEN RETURN false; END IF;
 risk:=public.binance_bot_demo_risk_state(p_account,p_symbol);
 IF risk->>'enabled' IS DISTINCT FROM 'true' OR risk->>'pending' IS DISTINCT FROM 'true' THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_demo_dispatch_claim(order_id,account_id) VALUES(p_exit,p_account) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_authorize_protective_sell_dispatch(uuid,text,text,text,numeric,text,numeric,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
