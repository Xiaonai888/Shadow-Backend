BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_binance_bot_read_memory_page(
 p_account text, p_kind text, p_before timestamptz DEFAULT NULL,
 p_id text DEFAULT NULL, p_limit integer DEFAULT 10
) RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $$ SELECT * FROM binance.read_memory_page(p_account,p_kind,p_before,p_id,p_limit); $$;
REVOKE ALL ON FUNCTION public.shadow_binance_bot_read_memory_page(text,text,timestamptz,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_binance_bot_read_memory_page(text,text,timestamptz,text,integer) TO service_role;
DO $$ BEGIN
 IF has_function_privilege('anon','public.shadow_binance_bot_read_memory_page(text,text,timestamptz,text,integer)','EXECUTE') OR has_function_privilege('authenticated','public.shadow_binance_bot_read_memory_page(text,text,timestamptz,text,integer)','EXECUTE') THEN RAISE EXCEPTION 'UNSAFE_GATEWAY'; END IF;
END $$;
SET LOCAL ROLE service_role;
SELECT count(*) AS test_rows FROM public.shadow_binance_bot_read_memory_page('integration_test','reports',NULL,NULL,10);
RESET ROLE;
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT 'PASS: gateway installed' AS result;
