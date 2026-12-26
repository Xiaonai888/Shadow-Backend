-- Read-only verification AFTER Batch 03 migration. No table scans.
select to_regclass('public.protection_report_history_v1') is not null as table_exists,
       to_regprocedure('public.prune_protection_report_history_v1()') is not null as prune_exists;
select c.relrowsecurity as rls_enabled,
       has_table_privilege('anon',c.oid,'SELECT') as anon_can_read,
       has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_can_read,
       has_table_privilege('service_role',c.oid,'SELECT') as service_can_read,
       has_table_privilege('service_role',c.oid,'INSERT') as service_can_insert
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname='protection_report_history_v1';
select has_function_privilege('anon',p.oid,'EXECUTE') as anon_can_prune,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_can_prune,
       has_function_privilege('service_role',p.oid,'EXECUTE') as service_can_prune
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname='prune_protection_report_history_v1' and p.pronargs=0;
