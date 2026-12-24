-- Read-only verification after staging migration. All checks should return true.
SELECT to_regclass('public.binance_bot_protective_drafts') IS NOT NULL AS table_exists;
SELECT relrowsecurity AS rls_enabled FROM pg_class WHERE oid=to_regclass('public.binance_bot_protective_drafts');
SELECT has_table_privilege('service_role','public.binance_bot_protective_drafts','SELECT') AS service_read,
 NOT has_table_privilege('service_role','public.binance_bot_protective_drafts','INSERT') AS service_insert_blocked,
 NOT has_table_privilege('authenticated','public.binance_bot_protective_drafts','SELECT') AS authenticated_read_blocked,
 NOT has_table_privilege('anon','public.binance_bot_protective_drafts','SELECT') AS anon_read_blocked;
