-- Batch 126: Account & Foundation. Apply to isolated staging first.
-- Preserve SQL 079 guards and the existing account API. Never send an order.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Do not install against a partially migrated or disabled account guard.
DO $preflight$
BEGIN
  IF to_regprocedure('public.binance_bot_add_account(uuid,text,text)') IS NULL
     OR to_regprocedure('public.binance_bot_select_account(uuid)') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.binance_bot_accounts'::regclass
         AND tgname='binance_guard_change' AND tgenabled IN ('O','A')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.binance_bot_accounts'::regclass
         AND tgname='binance_guard_lock' AND tgenabled IN ('O','A')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.binance_bot_active_account'::regclass
         AND tgname='binance_guard_change' AND tgenabled IN ('O','A')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.binance_bot_active_account'::regclass
         AND tgname='binance_guard_lock' AND tgenabled IN ('O','A')
     )
  THEN RAISE EXCEPTION 'ACCOUNT_FOUNDATION_PREREQUISITES_REQUIRED';
  END IF;
END;
$preflight$;

-- The existing BEFORE STATEMENT trigger acquires lock 690063, and the
-- existing BEFORE ROW trigger rejects disconnecting a pending account.
-- Clear only this account's active pointer within the same transaction.
-- SQL 079's active change guard still applies to this UPDATE.
CREATE OR REPLACE FUNCTION public.binance_bot_clear_disconnected_active()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $function$
BEGIN
  UPDATE public.binance_bot_active_account
  SET account_id=NULL
  WHERE singleton=true AND account_id=NEW.id;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.binance_bot_clear_disconnected_active()
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_clear_disconnected_active()
  TO service_role;

DROP TRIGGER IF EXISTS binance_clear_disconnected_active ON public.binance_bot_accounts;
CREATE TRIGGER binance_clear_disconnected_active
  AFTER UPDATE OF connected,credentials ON public.binance_bot_accounts
  FOR EACH ROW
  WHEN (NEW.connected IS NOT TRUE OR NEW.credentials IS NULL)
  EXECUTE FUNCTION public.binance_bot_clear_disconnected_active();

-- Repair only an already-invalid selection left by the old disconnect path.
-- Do not touch account records, credentials, orders, or balances.
-- The existing active change guard rejects this repair if an unresolved
-- reservation prevents a selection change; the whole migration then rolls back.
UPDATE public.binance_bot_active_account a
SET account_id=NULL
WHERE a.singleton=true AND a.account_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.binance_bot_accounts b
    WHERE b.id=a.account_id AND b.connected=true AND b.credentials IS NOT NULL
  );

COMMIT;
