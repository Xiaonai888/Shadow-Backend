-- Read-only verification; no production data read or mutation.
select c.relrowsecurity as rls_enabled,
 has_table_privilege('service_role',c.oid,'SELECT') as service_can_read,
 has_table_privilege('anon',c.oid,'SELECT') as anon_can_read,
 has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_can_read
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname='shadow_growth_ai_reports';
-- Expected: true, true, false, false. No rows means migration missing.
