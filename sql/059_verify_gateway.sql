BEGIN READ ONLY;
SELECT has_function_privilege('anon','public.shadow_binance_bot_read_memory_page(text,text,timestamptz,text,integer)','EXECUTE') AS anon_access,
 has_function_privilege('authenticated','public.shadow_binance_bot_read_memory_page(text,text,timestamptz,text,integer)','EXECUTE') AS authenticated_access,
 has_function_privilege('service_role','public.shadow_binance_bot_read_memory_page(text,text,timestamptz,text,integer)','EXECUTE') AS backend_access;
SET LOCAL ROLE service_role;
SELECT kind, (SELECT count(*) FROM public.shadow_binance_bot_read_memory_page('integration_test',kind,NULL,NULL,10)) AS rows_read FROM (VALUES ('reports'),('learning'),('decisions')) AS kinds(kind);
ROLLBACK;
