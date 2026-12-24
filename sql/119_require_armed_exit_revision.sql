-- Batch 119 / STAGING ONLY. Requires SQL 107 and 114.
-- Replace the existing reservation RPC IN PLACE: a verified historical BUY
-- is no longer enough to reserve a SELL. The currently bound revision MUST
-- have been explicitly armed by SQL 114. The RPC still ONLY reserves an exit;
-- it never submits an exchange order or grants execution authority.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)') IS NULL
 OR to_regclass('public.binance_bot_protective_state') IS NULL
 OR NOT EXISTS (
   SELECT 1 FROM information_schema.columns
   WHERE table_schema='public' AND table_name='binance_bot_protective_state'
     AND column_name='armed_trade_id'
 ) OR NOT EXISTS (
   SELECT 1 FROM information_schema.columns
   WHERE table_schema='public' AND table_name='binance_bot_protective_state'
     AND column_name='armed_executed_at'
 ) THEN RAISE EXCEPTION 'PROTECTIVE_ARM_DEPENDENCIES_MISSING'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.binance_bot_reserve_protective_exit(
 p_account uuid, p_entry_reservation text, p_exit_id text, p_trigger text,
 p_quantity numeric, p_observed_bid numeric, p_quote_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v record;
BEGIN
 IF p_account IS NULL OR p_entry_reservation IS NULL OR p_exit_id IS NULL
  OR p_entry_reservation !~ '^shd_[0-9a-f]{32}$'
  OR p_exit_id !~ '^shd_[0-9a-f]{32}$'
  OR p_entry_reservation = p_exit_id
  OR p_trigger IS NULL OR p_trigger NOT IN ('STOP_LOSS','TAKE_PROFIT')
  OR p_quantity IS NULL OR p_quantity <= 0 OR p_quantity >= 1e16
  OR p_observed_bid IS NULL OR p_observed_bid <= 0 OR p_observed_bid >= 1e16
  OR p_quote_at IS NULL OR NOT pg_catalog.isfinite(p_quote_at)
  OR p_quote_at > pg_catalog.now() + interval '2 seconds'
  OR pg_catalog.now() - p_quote_at > interval '15 seconds'
 THEN RETURN false; END IF;

 -- Preserve lock ordering from SQL 107, position ledger and atomic recovery.
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);

 SELECT s.reservation_id,s.account_id,s.symbol,s.quantity,s.last_trade_id,
        s.last_executed_at,s.armed_trade_id,s.armed_executed_at,
        d.stop_price,d.target_price,
        p.quantity AS owned_quantity,p.last_trade_id AS owned_last_trade_id,
        p.last_executed_at AS owned_last_executed_at,p.base_asset,p.quote_asset
 INTO v
 FROM public.binance_bot_protective_state s
 JOIN public.binance_bot_protective_drafts d
   ON d.reservation_id=s.reservation_id AND d.account_id=s.account_id AND d.symbol=s.symbol
 JOIN public.binance_bot_order_reservations r
   ON r.id=s.reservation_id AND r.account_id=s.account_id
   AND r.symbol=s.symbol AND r.side='BUY' AND r.state='RECONCILED'
 JOIN public.binance_bot_positions p
   ON p.account_id=s.account_id AND p.symbol=s.symbol
 WHERE s.account_id=p_account AND s.reservation_id=p_entry_reservation
 FOR UPDATE OF s,p;
 IF NOT FOUND THEN RETURN false; END IF;

 IF v.base_asset || v.quote_asset <> v.symbol OR v.quote_asset <> 'USDT'
  OR v.owned_quantity <> v.quantity OR v.quantity <> p_quantity
  OR v.owned_last_trade_id IS DISTINCT FROM v.last_trade_id
  OR v.owned_last_executed_at IS DISTINCT FROM v.last_executed_at
  OR NOT pg_catalog.isfinite(v.last_executed_at)
  OR v.last_executed_at > pg_catalog.now()
  OR pg_catalog.now() - v.last_executed_at > interval '30 days'
 THEN RETURN false; END IF;

 -- Critical protection: after a partial exit SQL 113 advances last_trade_id/
 -- last_executed_at, but keeps the OLD armed marker. No second exit can reserve
 -- until a separate verified rearm policy explicitly approves the new revision.
 IF v.armed_trade_id IS NULL OR v.armed_executed_at IS NULL
  OR v.armed_trade_id IS DISTINCT FROM v.last_trade_id
  OR v.armed_executed_at IS DISTINCT FROM v.last_executed_at
  OR NOT pg_catalog.isfinite(v.armed_executed_at)
 THEN RETURN false; END IF;

 -- Keep all pre-existing SQL 107 checks.
 IF public.binance_bot_verify_position_order(p_account,p_entry_reservation) IS DISTINCT FROM true THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_claims c WHERE c.entry_reservation_id=p_entry_reservation) THEN RETURN false; END IF;
 IF (p_trigger='STOP_LOSS' AND p_observed_bid > v.stop_price)
  OR (p_trigger='TAKE_PROFIT' AND p_observed_bid < v.target_price)
 THEN RETURN false; END IF;

 IF public.binance_bot_reserve_demo_guarded(
  p_account,p_exit_id,v.symbol,'SELL',p_quantity
 ) IS DISTINCT FROM true THEN RETURN false; END IF;

 INSERT INTO public.binance_bot_protective_exit_claims
  (entry_reservation_id,exit_reservation_id,account_id,symbol,quantity,
   trigger_kind,bound_last_trade_id,bound_last_executed_at)
 VALUES (p_entry_reservation,p_exit_id,p_account,v.symbol,p_quantity,
   p_trigger,v.last_trade_id,v.last_executed_at);
 RETURN true;
END;
$$;
-- Preserve service-role-only RPC access: no grants to browser-facing roles.
REVOKE ALL ON FUNCTION public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)
 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_reserve_protective_exit(uuid,text,text,text,numeric,numeric,timestamptz)
 TO service_role;
COMMIT;
