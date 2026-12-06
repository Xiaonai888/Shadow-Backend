-- Read-only installation checks, after 06-09. Does NOT execute any worker RPC,
-- query story rows, install triggers, or modify catalog readiness.
with tables as (
  select item,to_regclass('shadow_seo.'||item) as oid from (values('dirty_queue'),('reconcile_state')) t(item)
), funcs as (
  select item,to_regprocedure(signature) as oid,service_allowed from (values
    ('enqueue','shadow_seo.enqueue_dirty(text,uuid,boolean)',false),
    ('story_capture','shadow_seo.capture_story_change()',false),
    ('episode_capture','shadow_seo.capture_episode_change()',false),
    ('owner_capture','shadow_seo.capture_owner_change()',false),
    ('drain','public.shadow_seo_drain_queue_v1(integer)',true),
    ('begin_reconcile','public.shadow_seo_begin_reconcile_v1()',true),
    ('reconcile_page','public.shadow_seo_reconcile_page_v1(integer)',true),
    ('prune','public.shadow_seo_prune_journal_v1(bigint,integer)',true)
  ) f(item,signature,service_allowed)
), checks as (
  select 'table' check_type,item,case when oid is not null then 'PASS' else 'FAIL' end result from tables
  union all select 'rls',t.item,case when c.relrowsecurity then 'PASS' else 'FAIL' end from tables t left join pg_class c on c.oid=t.oid
  union all select 'table_permissions',item,case when oid is not null and not exists(
    select 1 from (values('anon'),('authenticated'),('service_role')) r(role_name)
    cross join (values('SELECT'),('INSERT'),('UPDATE'),('DELETE')) p(privilege)
    where has_table_privilege(r.role_name,oid,p.privilege)) then 'PASS' else 'FAIL' end from tables
  union all select 'function',item,case when oid is not null then 'PASS' else 'FAIL' end from funcs
  union all select 'function_permissions',item,case when oid is not null
    and not has_function_privilege('anon',oid,'EXECUTE')
    and not has_function_privilege('authenticated',oid,'EXECUTE')
    and has_function_privilege('service_role',oid,'EXECUTE')=service_allowed then 'PASS' else 'FAIL' end from funcs
  union all select 'security_definer',f.item,case when p.prosecdef
    and p.proconfig @> array['search_path=pg_catalog, shadow_seo, pg_temp'] then 'PASS' else 'FAIL' end
    from funcs f left join pg_proc p on p.oid=f.oid
  union all select 'activation','no_seo_capture_triggers',case when not exists(
    select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace
    where not t.tgisinternal and n.nspname='shadow_seo' and p.proname in ('capture_story_change','capture_episode_change','capture_owner_change')
  ) then 'PASS' else 'FAIL' end
  union all select 'activation','catalog_not_ready',case when exists(select 1 from shadow_seo.catalog_state where singleton and not ready) then 'PASS' else 'FAIL' end
  union all select 'activation','reconcile_idle',case when exists(select 1 from shadow_seo.reconcile_state where singleton and phase='idle') then 'PASS' else 'FAIL' end
  union all select 'schema','author_pages.user_id',case when exists(select 1 from information_schema.columns where table_schema='public' and table_name='author_pages' and column_name='user_id' and udt_name='uuid') then 'PASS' else 'FAIL' end
  union all select 'schema','author_pages.admin_status',case when exists(select 1 from information_schema.columns where table_schema='public' and table_name='author_pages' and column_name='admin_status') then 'PASS' else 'FAIL' end
)
select check_type,item,result from checks order by check_type,item;
