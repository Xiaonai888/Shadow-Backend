-- ISOLATED TEST DATABASE ONLY. Never run on production.
-- The baseline deliberately fails ACTIVE_SELECTION_NOT_CLEARED before SQL 126.
-- All fixtures roll back. Run with the ordinary service_role privileges.
BEGIN;
SET LOCAL ROLE service_role;
DO $regression$
DECLARE
  a constant uuid := '00000000-0000-4000-8000-000000000126';
  b constant uuid := '00000000-0000-4000-8000-000000000127';
  c constant uuid := '00000000-0000-4000-8000-000000000128';
  d constant uuid := '00000000-0000-4000-8000-000000000129';
  order_id constant text := 'shd_00000000000000000000000000000126';
  msg text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.binance_bot_accounts)
     OR EXISTS (SELECT 1 FROM public.binance_bot_order_reservations)
  THEN RAISE EXCEPTION 'EMPTY_ISOLATED_DATABASE_REQUIRED'; END IF;

  IF public.binance_bot_add_account(a,'Demo A','synthetic-fixture') IS DISTINCT FROM true
     OR public.binance_bot_add_account(b,'Demo B','synthetic-fixture') IS DISTINCT FROM true
     OR public.binance_bot_add_account(c,'Demo C','synthetic-fixture') IS DISTINCT FROM true
     OR public.binance_bot_add_account(d,'Demo D','synthetic-fixture') IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'FIXTURE_ADD_FAILED'; END IF;

  IF public.binance_bot_select_account(a) IS DISTINCT FROM a
  THEN RAISE EXCEPTION 'FIXTURE_SELECT_FAILED'; END IF;
  UPDATE public.binance_bot_accounts SET connected=false,credentials=NULL WHERE id=b;
  IF (SELECT account_id FROM public.binance_bot_active_account WHERE singleton=true)
     IS DISTINCT FROM a
  THEN RAISE EXCEPTION 'INACTIVE_DISCONNECT_CHANGED_SELECTION'; END IF;

  UPDATE public.binance_bot_accounts SET connected=false,credentials=NULL WHERE id=a;
  IF NOT EXISTS (SELECT 1 FROM public.binance_bot_accounts
      WHERE id=a AND connected=false AND credentials IS NULL)
  THEN RAISE EXCEPTION 'DISCONNECT_NOT_PERSISTED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.binance_bot_active_account
      WHERE singleton=true AND account_id IS NULL)
  THEN RAISE EXCEPTION 'ACTIVE_SELECTION_NOT_CLEARED'; END IF;

  -- Repeat disconnect: no stale selection and no side effects.
  UPDATE public.binance_bot_accounts SET connected=false,credentials=NULL WHERE id=a;
  IF NOT EXISTS (SELECT 1 FROM public.binance_bot_active_account
      WHERE singleton=true AND account_id IS NULL)
  THEN RAISE EXCEPTION 'REPEATED_DISCONNECT_CHANGED_SELECTION'; END IF;
  BEGIN
    PERFORM public.binance_bot_select_account(a);
    RAISE EXCEPTION 'DISCONNECTED_ACCOUNT_SELECTED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg <> 'ACCOUNT_NOT_FOUND' THEN RAISE; END IF;
  END;

  IF public.binance_bot_select_account(c) IS DISTINCT FROM c
     OR public.binance_bot_reserve_order(c,order_id,'BTCUSDT','BUY',1) IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'PENDING_FIXTURE_FAILED'; END IF;

  -- Both unresolved states block disconnect and selection changes.
  FOR i IN 1..2 LOOP
    BEGIN
      UPDATE public.binance_bot_accounts SET connected=false,credentials=NULL WHERE id=c;
      RAISE EXCEPTION 'PENDING_DISCONNECT_ALLOWED';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
      IF msg <> 'ACCOUNT_BUSY' THEN RAISE; END IF;
    END;
    BEGIN
      PERFORM public.binance_bot_select_account(d);
      RAISE EXCEPTION 'PENDING_SWITCH_ALLOWED';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
      IF msg <> 'ACCOUNT_BUSY' THEN RAISE; END IF;
    END;
    IF NOT EXISTS (SELECT 1 FROM public.binance_bot_accounts
        WHERE id=c AND connected=true AND credentials='synthetic-fixture')
       OR (SELECT account_id FROM public.binance_bot_active_account WHERE singleton=true)
          IS DISTINCT FROM c
    THEN RAISE EXCEPTION 'PENDING_GUARD_CHANGED_STATE'; END IF;
    IF i=1 AND public.binance_bot_resolve_order(order_id,'UNKNOWN') IS DISTINCT FROM true
    THEN RAISE EXCEPTION 'UNKNOWN_FIXTURE_FAILED'; END IF;
  END LOOP;
  RAISE NOTICE 'PASS: active/inactive/repeated disconnect, invalid select, and pending guards.';
END;
$regression$;
ROLLBACK;
