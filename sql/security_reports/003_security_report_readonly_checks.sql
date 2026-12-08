-- Apply after 001 and 002. Read-only, fixed scope, no user records or secret values.
begin;
create function public.shadow_security_report_metadata_v1()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with targets(name, oid) as (
    values ('runs', to_regclass('public.shadow_security_report_runs')),
           ('findings', to_regclass('public.shadow_security_report_findings')),
           ('schedule', to_regclass('public.shadow_security_report_schedule'))
  ), tables as (
    select t.name, c.oid is not null and c.relkind = 'r' as present,
           coalesce(c.relrowsecurity, false) as rls,
           coalesce(has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
             or has_any_column_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'), false) as anon_access,
           coalesce(has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
             or has_any_column_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'), false) as authenticated_access,
           coalesce(has_table_privilege('service_role', c.oid, 'SELECT') and has_table_privilege('service_role', c.oid, 'INSERT')
             and (t.name <> 'schedule' or has_table_privilege('service_role', c.oid, 'UPDATE')), false) as writer_access
      from targets t left join pg_catalog.pg_class c on c.oid = t.oid
  ), function_targets(name, oid) as (
    values ('store', to_regprocedure('public.shadow_store_security_report_v1(jsonb,jsonb)')),
           ('claim', to_regprocedure('public.shadow_claim_security_daily_scan_v1(date,timestamptz,uuid)')),
           ('finish', to_regprocedure('public.shadow_finish_security_daily_scan_v1(date,uuid,jsonb,jsonb)')),
           ('metadata', to_regprocedure('public.shadow_security_report_metadata_v1()'))
  ), functions as (
    select t.name, p.oid is not null as present,
           coalesce(p.prosecdef, false) as security_definer,
           coalesce(has_function_privilege('anon', p.oid, 'EXECUTE'), false) as anon_access,
           coalesce(has_function_privilege('authenticated', p.oid, 'EXECUTE'), false) as authenticated_access,
           coalesce(has_function_privilege('service_role', p.oid, 'EXECUTE'), false) as writer_access
      from function_targets t left join pg_catalog.pg_proc p on p.oid = t.oid
  )
  select jsonb_build_object('tables', (select jsonb_agg(to_jsonb(t) order by t.name) from tables t),
                            'functions', (select jsonb_agg(to_jsonb(f) order by f.name) from functions f));
$$;
revoke all on function public.shadow_security_report_metadata_v1() from public, anon, authenticated, service_role;
grant execute on function public.shadow_security_report_metadata_v1() to service_role;
commit;
