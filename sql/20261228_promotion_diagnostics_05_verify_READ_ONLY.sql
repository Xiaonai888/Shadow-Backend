select public.promotion_diagnostics_settings_v1() as settings,
 (select count(*) from public.promotion_diagnostics_groups) as stored_groups,
 (select count(*)<=100 from public.promotion_diagnostics_groups) as limit_ok,
 not has_function_privilege('anon','public.promotion_diagnostics_record_v1(jsonb)','execute') as anon_write_blocked,
 not has_function_privilege('authenticated','public.promotion_diagnostics_read_v1(integer,integer)','execute') as reader_blocked,
 not has_function_privilege('authenticated','public.promotion_diagnostics_set_v1(boolean)','execute') as reader_toggle_blocked,
 (select bool_and(relrowsecurity) from pg_class where oid in ('public.promotion_diagnostics_control'::regclass,'public.promotion_diagnostics_groups'::regclass)) as rls_enabled;
