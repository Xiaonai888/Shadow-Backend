SELECT r AS role_name, NOT has_table_privilege(r,'public.binance_bot_demo_recovery_draft_journal','SELECT,INSERT,UPDATE,DELETE') AS table_blocked,
 NOT has_function_privilege(r,'public.binance_bot_demo_recovery_draft_save(uuid,text,jsonb)','EXECUTE') AS save_blocked,
 NOT has_function_privilege(r,'public.binance_bot_demo_recovery_draft_read(uuid,text)','EXECUTE') AS read_blocked
FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(r);
