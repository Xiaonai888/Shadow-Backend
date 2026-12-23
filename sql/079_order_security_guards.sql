BEGIN;
-- Serialize account changes with reservation and verified release RPCs.
CREATE OR REPLACE FUNCTION public.binance_bot_guard_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 RETURN NULL;
END; $$;
CREATE OR REPLACE FUNCTION public.binance_bot_guard_account_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF (TG_OP='DELETE') THEN
  IF EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE account_id=OLD.id AND state IN ('RESERVED','UNKNOWN')) THEN RAISE EXCEPTION 'ACCOUNT_BUSY'; END IF;
  RETURN OLD;
 END IF;
 IF (NEW.connected IS DISTINCT FROM OLD.connected OR NEW.credentials IS DISTINCT FROM OLD.credentials OR NEW.id IS DISTINCT FROM OLD.id) AND EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE account_id=OLD.id AND state IN ('RESERVED','UNKNOWN')) THEN RAISE EXCEPTION 'ACCOUNT_BUSY'; END IF;
 RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION public.binance_bot_guard_active_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE state IN ('RESERVED','UNKNOWN')) THEN
  IF TG_OP='UPDATE' THEN
   IF NEW.account_id IS NOT DISTINCT FROM OLD.account_id THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'ACCOUNT_BUSY';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END; $$;
-- Legacy callers can mark unknown, but cannot bypass verification.
CREATE OR REPLACE FUNCTION public.binance_bot_resolve_order(p_id text,p_state text) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_state IS DISTINCT FROM 'UNKNOWN' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 UPDATE public.binance_bot_order_reservations SET state='UNKNOWN' WHERE id=p_id AND state IN ('RESERVED','UNKNOWN');
 RETURN FOUND;
END; $$;
CREATE OR REPLACE FUNCTION public.binance_bot_guard_release() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NEW.state='RECONCILED' AND (TG_OP='INSERT' OR OLD.state IS DISTINCT FROM NEW.state) THEN
  IF public.binance_bot_verify_position_order(NEW.account_id,NEW.id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'RECONCILIATION_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS binance_guard_lock ON public.binance_bot_accounts;
CREATE TRIGGER binance_guard_lock BEFORE UPDATE OR DELETE ON public.binance_bot_accounts FOR EACH STATEMENT EXECUTE FUNCTION public.binance_bot_guard_lock();
DROP TRIGGER IF EXISTS binance_guard_change ON public.binance_bot_accounts;
CREATE TRIGGER binance_guard_change BEFORE UPDATE OR DELETE ON public.binance_bot_accounts FOR EACH ROW EXECUTE FUNCTION public.binance_bot_guard_account_change();
DROP TRIGGER IF EXISTS binance_guard_lock ON public.binance_bot_active_account;
CREATE TRIGGER binance_guard_lock BEFORE INSERT OR UPDATE OR DELETE ON public.binance_bot_active_account FOR EACH STATEMENT EXECUTE FUNCTION public.binance_bot_guard_lock();
DROP TRIGGER IF EXISTS binance_guard_change ON public.binance_bot_active_account;
CREATE TRIGGER binance_guard_change BEFORE INSERT OR UPDATE OR DELETE ON public.binance_bot_active_account FOR EACH ROW EXECUTE FUNCTION public.binance_bot_guard_active_change();
DROP TRIGGER IF EXISTS binance_guard_lock ON public.binance_bot_order_reservations;
CREATE TRIGGER binance_guard_lock BEFORE INSERT OR UPDATE ON public.binance_bot_order_reservations FOR EACH STATEMENT EXECUTE FUNCTION public.binance_bot_guard_lock();
DROP TRIGGER IF EXISTS binance_guard_release ON public.binance_bot_order_reservations;
CREATE TRIGGER binance_guard_release BEFORE INSERT OR UPDATE OF state ON public.binance_bot_order_reservations FOR EACH ROW EXECUTE FUNCTION public.binance_bot_guard_release();
REVOKE ALL ON FUNCTION public.binance_bot_guard_lock(),public.binance_bot_guard_account_change(),public.binance_bot_guard_active_change(),public.binance_bot_guard_release(),public.binance_bot_resolve_order(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_guard_lock(),public.binance_bot_guard_account_change(),public.binance_bot_guard_active_change(),public.binance_bot_guard_release(),public.binance_bot_resolve_order(text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.binance_bot_select_account(p_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 IF EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE state IN ('RESERVED','UNKNOWN')) THEN RAISE EXCEPTION 'ACCOUNT_BUSY'; END IF;
 PERFORM 1 FROM public.binance_bot_accounts WHERE id=p_id AND connected AND credentials IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_NOT_FOUND'; END IF;
 INSERT INTO public.binance_bot_active_account(singleton,account_id) VALUES(true,p_id)
 ON CONFLICT(singleton) DO UPDATE SET account_id=excluded.account_id;
 RETURN p_id;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_select_account(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_select_account(uuid) TO service_role;
COMMIT;
