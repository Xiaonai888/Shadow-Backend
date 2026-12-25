BEGIN;
CREATE FUNCTION public.binance_demo_limit_metadata_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF ROW(NEW.order_type,NEW.limit_price,NEW.reserved_quote) IS DISTINCT FROM ROW(OLD.order_type,OLD.limit_price,OLD.reserved_quote) THEN
 RAISE EXCEPTION 'LIMIT_METADATA_IMMUTABLE'; END IF;
 IF OLD.order_type='LIMIT' AND ROW(NEW.id,NEW.account_id,NEW.symbol,NEW.side,NEW.quantity) IS DISTINCT FROM ROW(OLD.id,OLD.account_id,OLD.symbol,OLD.side,OLD.quantity) THEN RAISE EXCEPTION 'LIMIT_SCOPE_IMMUTABLE'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.binance_demo_limit_metadata_immutable() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER binance_demo_limit_metadata_immutable BEFORE UPDATE ON public.binance_bot_order_reservations FOR EACH ROW EXECUTE FUNCTION public.binance_demo_limit_metadata_immutable();
COMMIT;
