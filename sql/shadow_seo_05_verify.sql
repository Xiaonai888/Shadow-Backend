-- Read-only verification after 01-04. No changes to production content or flags.
-- No full-table counts, no test inserts, no calls to the write RPC.
with objects as (
  select 'catalog_state' item, to_regclass('shadow_seo.catalog_state') oid
  union all select 'catalog',to_regclass('shadow_seo.catalog')
  union all select 'journal',to_regclass('shadow_seo.journal')
  union all select 'eligible_story',to_regclass('shadow_seo.eligible_story')
), funcs as (
  select 'refresh_ids' item,to_regprocedure('public.shadow_seo_refresh_ids_v1(uuid[])') oid
  union all select 'catalog_page',to_regprocedure('public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer)')
), checks as (
  select 'object' check_type,item,case when oid is not null then 'PASS' else 'FAIL' end result from objects
  union all select 'function',item,case when oid is not null then 'PASS' else 'FAIL' end from funcs
  union all select 'function_permission',item,case when oid is not null
    and has_function_privilege('service_role',oid,'EXECUTE')
    and not has_function_privilege('anon',oid,'EXECUTE')
    and not has_function_privilege('authenticated',oid,'EXECUTE') then 'PASS' else 'FAIL' end from funcs
  union all select 'table_permission',item,case when oid is not null
    and not has_table_privilege('anon',oid,'SELECT')
    and not has_table_privilege('authenticated',oid,'SELECT')
    and not has_table_privilege('service_role',oid,'SELECT')
    and not has_table_privilege('service_role',oid,'INSERT')
    and not has_table_privilege('service_role',oid,'UPDATE')
    and not has_table_privilege('service_role',oid,'DELETE') then 'PASS' else 'FAIL' end from objects
  union all select 'rls',o.item,case when c.relrowsecurity then 'PASS' else 'FAIL' end
    from objects o left join pg_class c on c.oid=o.oid where o.item<>'eligible_story'
  union all select 'rpc_security',f.item,case when p.prosecdef and p.proconfig @> array['search_path=pg_catalog, shadow_seo, pg_temp'] then 'PASS' else 'FAIL' end
    from funcs f left join pg_proc p on p.oid=f.oid
  union all select 'activation','catalog_ready',case when ready=false then 'PASS' else 'FAIL' end
    from shadow_seo.catalog_state where singleton
  union all select 'activation','singleton_exists',case when exists(select 1 from shadow_seo.catalog_state where singleton) then 'PASS' else 'FAIL' end
)
select check_type,item,result from checks order by check_type,item;
