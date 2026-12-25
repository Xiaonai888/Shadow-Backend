SELECT to_regclass('public.binance_bot_demo_inventory_attestations') IS NOT NULL AS table_ready,
 NOT has_table_privilege('service_role','public.binance_bot_demo_inventory_attestations','INSERT') AS service_insert_denied,
 NOT has_table_privilege('authenticated','public.binance_bot_demo_inventory_attestations','SELECT') AS reader_denied,
 NOT has_function_privilege('service_role','public.binance_bot_demo_inventory_match(uuid)','EXECUTE') AS match_owner_only,
 NOT has_function_privilege('service_role','public.binance_bot_demo_attestation_status(uuid)','EXECUTE') AS status_owner_only;
