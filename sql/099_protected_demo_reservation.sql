-- Batch 99. Run ONLY in isolated/staging after 069, 085, 086 and 098.
-- One atomic BUY reservation + unarmed protective draft. No order submission or arming.
BEGIN;

-- The existing draft table remains SELECT-only for service_role. Only this narrow
-- SECURITY DEFINER RPC can insert a draft, and only after the existing guarded
-- reservation succeeds in the SAME PostgreSQL transaction.
CREATE OR REPLACE FUNCTION public.binance_bot_reserve_demo_protected(
  p_account uuid, p_id text, p_symbol text, p_quantity numeric,
  p_entry numeric, p_stop numeric, p_target numeric
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' AS $$
BEGIN
  -- Check every untrusted argument BEFORE any write. This RPC is only for a
  -- BUY candidate. SELL protective exits require separate verified logic.
  IF p_account IS NULL OR p_id IS NULL OR p_id !~ '^shd_[0-9a-f]{32}$'
    OR p_symbol IS NULL OR p_symbol !~ '^[A-Z0-9]{2,16}USDT$'
    OR p_quantity IS NULL OR p_quantity <= 0 OR p_quantity >= 1e16
    OR p_entry IS NULL OR p_stop IS NULL OR p_target IS NULL
    OR p_entry <= 0 OR p_stop <= 0 OR p_stop >= p_entry
    OR p_target <= p_entry OR p_target >= 1e16
    OR p_entry >= 1e16
  THEN RETURN false; END IF;

  -- Reuses the existing global xact advisory lock, active-account check,
  -- demo enabled state, daily loss gate and one-unresolved-order constraint.
  -- A false result creates NO draft; any INSERT exception rolls back the
  -- reservation, since both writes occur in this single function call.
  IF public.binance_bot_reserve_demo_guarded(
    p_account, p_id, p_symbol, 'BUY', p_quantity
  ) IS DISTINCT FROM true THEN
    RETURN false;
  END IF;

  INSERT INTO public.binance_bot_protective_drafts
    (reservation_id, account_id, symbol, entry_price, stop_price, target_price)
  VALUES (p_id, p_account, p_symbol, p_entry, p_stop, p_target);
  RETURN true;
END; $$;

-- SECURITY DEFINER is necessary because service_role has no direct INSERT
-- privilege on protective drafts. Its owner must be the trusted migration owner.
-- Never grant this function to readers, browser tokens or public clients.
REVOKE ALL ON FUNCTION public.binance_bot_reserve_demo_protected(
  uuid,text,text,numeric,numeric,numeric,numeric
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_reserve_demo_protected(
  uuid,text,text,numeric,numeric,numeric,numeric
) TO service_role;
COMMIT;
