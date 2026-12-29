-- STAGING ONLY. Requires SQL 114, 198 and 199. No execution grant.
BEGIN;
CREATE FUNCTION public.binance_bot_arm_protective_revision_bound(
 p_account uuid,p_entry text,p_exit text,p_symbol text,
 p_expected_remaining numeric,p_expected_last_trade_id numeric,
 p_expected_last_executed_at timestamptz,p_expected_armed_trade_id numeric,
 p_expected_armed_executed_at timestamptz
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT coalesce(p_account IS NOT NULL AND p_entry ~ '^shd_[0-9a-f]{32}$'
 AND p_exit ~ '^shd_[0-9a-f]{32}$' AND p_entry<>p_exit
 AND p_symbol ~ '^[A-Z0-9]{2,16}USDT$'
 AND p_expected_remaining>0 AND p_expected_remaining<1e30
 AND p_expected_last_trade_id>p_expected_armed_trade_id
 AND p_expected_armed_trade_id>=0
 AND p_expected_last_executed_at>p_expected_armed_executed_at
 AND pg_catalog.isfinite(p_expected_last_executed_at)
 AND pg_catalog.isfinite(p_expected_armed_executed_at),false) THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 IF public.binance_bot_verify_settled_partial_sell(p_account,p_exit) IS DISTINCT FROM true THEN RETURN false; END IF;
 UPDATE public.binance_bot_protective_state s
 SET armed_trade_id=s.last_trade_id,armed_executed_at=s.last_executed_at
 FROM public.binance_bot_positions p,public.binance_bot_protective_exit_history h,
 public.binance_bot_order_reservations r,public.binance_bot_protective_drafts d
 WHERE s.account_id=p_account AND s.reservation_id=p_entry AND s.symbol=p_symbol
 AND s.quantity=p_expected_remaining AND s.last_trade_id=p_expected_last_trade_id
 AND s.last_executed_at=p_expected_last_executed_at
 AND s.armed_trade_id=p_expected_armed_trade_id AND s.armed_executed_at=p_expected_armed_executed_at
 AND p.account_id=s.account_id AND p.symbol=s.symbol AND p.quantity=s.quantity
 AND p.last_trade_id=s.last_trade_id AND p.last_executed_at=s.last_executed_at
 AND p.base_asset||p.quote_asset=p_symbol AND p.quote_asset='USDT'
 AND h.account_id=s.account_id AND h.entry_reservation_id=p_entry AND h.exit_reservation_id=p_exit
 AND h.remaining_quantity=s.quantity
 AND h.claim_snapshot->>'bound_last_trade_id'=s.armed_trade_id::text
 AND (h.claim_snapshot->>'bound_last_executed_at')::timestamptz=s.armed_executed_at
 AND r.id=p_entry AND r.account_id=s.account_id AND r.symbol=s.symbol AND r.side='BUY' AND r.state='RECONCILED'
 AND d.reservation_id=p_entry AND d.account_id=s.account_id AND d.symbol=s.symbol AND d.stop_price>0 AND d.target_price>d.stop_price
 AND EXISTS (SELECT 1 FROM public.binance_bot_position_events e WHERE e.reservation_id=p_exit AND e.account_id=p_account AND e.symbol=p_symbol AND e.side='SELL' AND e.trade_id=s.last_trade_id AND e.executed_at=s.last_executed_at
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_position_events n WHERE n.reservation_id=p_exit AND (n.executed_at,n.trade_id)>(e.executed_at,e.trade_id)))
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_claims c WHERE c.entry_reservation_id=p_entry)
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_order_reservations x WHERE x.state IN ('RESERVED','UNKNOWN'));
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_arm_protective_revision_bound(uuid,text,text,text,numeric,numeric,timestamptz,numeric,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
