-- Shadow Binance No.08 / Stage 197: CLOSED-BY-DEFAULT atomic partial recovery.
-- Requires reviewed SQL 194, 195 and 196. NO exchange order submission.
-- Deliberately does NOT enable partial SELL release: SQL 196's historical
-- SELL evidence/finalizer still need independent accounting hardening.
-- This migration leaves SQL 195 full-fill + settled-partial-BUY verifier
-- semantics intact, and never grants the dispatcher to service_role.
BEGIN;
DO $$
BEGIN
 IF to_regprocedure('public.binance_bot_verify_full_position_order(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_settled_partial_buy(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_settled_partial_sell(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_terminal_partial_ledger(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_settle_partial_buy(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_settle_partial_sell(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') IS NULL
 THEN RAISE EXCEPTION 'STAGE_197_DEPENDENCIES_MISSING'; END IF;
END $$;

-- Keep the original function identity/OID used by SQL 079 release trigger.
-- Partial SELL is purposefully NOT whitelisted for release in Stage 197.
CREATE OR REPLACE FUNCTION public.binance_bot_verify_position_order(
 p_account uuid,p_reservation text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT public.binance_bot_verify_full_position_order(p_account,p_reservation) IS TRUE
 OR public.binance_bot_verify_settled_partial_buy(p_account,p_reservation) IS TRUE;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_position_order(uuid,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_position_order(uuid,text) TO service_role;

-- One existing-transaction dispatcher. Permission stays revoked from service_role.
-- No fallback from BUY to SELL and no automatic retry of ambiguous outcomes.
CREATE OR REPLACE FUNCTION public.binance_bot_settle_terminal_partial(
 p_account uuid,p_reservation text
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE r record;
BEGIN
 IF p_account IS NULL OR p_reservation IS NULL
  OR p_reservation !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT id,account_id,side,state INTO r
 FROM public.binance_bot_order_reservations
 WHERE id=p_reservation AND account_id=p_account AND state IN ('RESERVED','UNKNOWN')
 FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF public.binance_bot_verify_terminal_partial_ledger(p_account,p_reservation)
  IS DISTINCT FROM true THEN RETURN false; END IF;
 -- SQL 195 performs a second ledger check and atomic bind/release/arm.
 IF r.side='BUY' THEN
  RETURN public.binance_bot_settle_partial_buy(p_account,p_reservation);
 END IF;
 -- SQL 196's partial SELL path is retained in the database, but disabled
 -- until its historical trade proof and finalizer are safely reconciled.
 RETURN false;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_settle_terminal_partial(uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
