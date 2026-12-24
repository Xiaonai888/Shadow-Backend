-- Staging first. Preserve existing SQL 079 account guards.
BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_add_account(p_id uuid,p_name text,p_credentials text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 IF p_id IS NULL OR p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 80 OR p_credentials IS NULL OR char_length(p_credentials) NOT BETWEEN 1 AND 4096 THEN RAISE EXCEPTION 'INVALID_ACCOUNT'; END IF;
 IF (SELECT count(*) FROM (SELECT id FROM public.binance_bot_accounts LIMIT 10) a)>=10 THEN RAISE EXCEPTION 'ACCOUNT_LIMIT'; END IF;
 INSERT INTO public.binance_bot_accounts(id,name,connected,credentials) VALUES(p_id,btrim(p_name),true,p_credentials);
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_add_account(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_add_account(uuid,text,text) TO service_role;
COMMIT;
