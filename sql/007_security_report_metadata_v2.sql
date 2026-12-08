-- Apply after 006. Additional metadata only; keep v1 unchanged for Batch 08 compatibility.
-- No table contents, secret values, function bodies, or broad database scans returned.
begin;
create function public.shadow_security_report_metadata_v2()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with targets(name,oid) as (
    values ('resolution_audit',to_regclass('public.shadow_security_report_resolution_audit')),
           ('cleanup_audit',to_regclass('public.shadow_security_report_cleanup_audit')),
           ('export_audit',to_regclass('public.shadow_security_report_export_audit'))
  ), tables as (
    select t.name,coalesce(c.relkind='r',false) as present,
      coalesce(c.relrowsecurity,false) as rls,
      coalesce(has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'),false) as anon_access,
      coalesce(has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'),false) as authenticated_access,
      coalesce(has_table_privilege('service_role',c.oid,'SELECT'),false) as service_read,
      coalesce(has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege('service_role',c.oid,'INSERT,UPDATE,REFERENCES'),false) as unexpected_service_write
    from targets t left join pg_catalog.pg_class c on c.oid=t.oid
  ), function_targets(name,oid,expected_definer) as (
    values ('resolve',to_regprocedure('public.shadow_resolve_security_finding_v1(text,text,text,text)'),true),
      ('cleanup',to_regprocedure('public.shadow_cleanup_security_reports_v1(integer)'),true),
      ('export_audit',to_regprocedure('public.shadow_record_security_export_audit_v1(uuid,text,text,text,text,integer)'),true),
      ('export_cleanup',to_regprocedure('public.shadow_cleanup_security_export_audit_v1(integer)'),true),
      ('metadata_v2',to_regprocedure('public.shadow_security_report_metadata_v2()'),false)
  ), functions as (
    select t.name,p.oid is not null as present,coalesce(p.prosecdef,false) as security_definer,t.expected_definer,
      coalesce('search_path=""'=any(p.proconfig),false) as locked_search_path,
      coalesce(has_function_privilege('anon',p.oid,'EXECUTE'),false) as anon_access,
      coalesce(has_function_privilege('authenticated',p.oid,'EXECUTE'),false) as authenticated_access,
      coalesce(has_function_privilege('service_role',p.oid,'EXECUTE'),false) as service_execute,
      coalesce(exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'),false) as public_execute
    from function_targets t left join pg_catalog.pg_proc p on p.oid=t.oid
  ) select jsonb_build_object('tables',(select jsonb_agg(to_jsonb(t) order by t.name) from tables t),
    'functions',(select jsonb_agg(to_jsonb(f) order by f.name) from functions f));
$$;
revoke all on function public.shadow_security_report_metadata_v2() from public,anon,authenticated,service_role;
grant execute on function public.shadow_security_report_metadata_v2() to service_role;
commit;
