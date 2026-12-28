begin read only;
with expected(signature) as (values
 ('public.promotion_diagnostics_record_v2(jsonb)'),
 ('public.promotion_diagnostics_read_v3(integer,integer)'),
 ('public.promotion_diagnostics_cleanup_v3()')),
 resolved as (select signature,to_regprocedure(signature) as fn from expected)
select signature,fn is not null as exists_ok,
 coalesce(has_function_privilege('service_role',fn,'EXECUTE'),false) as service_ok,
 not coalesce(has_function_privilege('anon',fn,'EXECUTE'),true) as anon_blocked,
 not coalesce(has_function_privilege('authenticated',fn,'EXECUTE'),true) as authenticated_blocked
from resolved;
select c.relname,c.relrowsecurity as rls_enabled,
 not has_table_privilege('anon',c.oid,'SELECT') as anon_read_blocked,
 not has_table_privilege('authenticated',c.oid,'SELECT') as reader_blocked
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('promotion_diagnostics_counters','promotion_diagnostics_traces','promotion_diagnostics_batch_receipts');
select count(*) as trace_count,count(*) <= 3000 as trace_limit_ok from public.promotion_diagnostics_traces;
select public.promotion_diagnostics_settings_v1() as settings;
rollback;
