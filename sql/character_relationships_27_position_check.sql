-- Position Update 02 / 27. Read-only catalog readiness check; not a mutation test.
with expected(signature) as (values
  ('public.cr_position_validate_operation_v1(jsonb)'),
  ('public.cr_position_swap_v1(text,uuid,uuid,uuid,bigint)'),
  ('public.cr_position_relocate_v1(text,uuid,uuid,text,integer,boolean,bigint)')
), checks as (
  select 'RPC: '||e.signature as check_name,
    coalesce(not p.prosecdef and has_function_privilege('service_role',p.oid,'EXECUTE')
      and not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE'),false) as passed
  from expected e left join pg_proc p on p.oid=to_regprocedure(e.signature)
  union all
  select 'POSITION_COLUMN',exists(select 1 from pg_attribute where attrelid=to_regclass('public.character_relationship_members')
    and attname='layout_order' and not attisdropped and atttypid='integer'::regtype and not attnotnull)
  union all
  select 'POSITION_CONSTRAINT',exists(select 1 from pg_constraint where conrelid=to_regclass('public.character_relationship_members')
    and conname='cr_members_layout_order_check' and contype='c' and convalidated)
  union all
  select 'POSITION_INDEX',exists(select 1 from pg_index where indexrelid=to_regclass('public.cr_members_layout_order_idx')
    and indrelid=to_regclass('public.character_relationship_members') and indisvalid)
  union all
  select 'MEMBERS_RLS',coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.character_relationship_members')),false)
)
select check_name,passed from checks
union all select 'POSITION_DATABASE_FOUNDATION_READY',coalesce(bool_and(passed),false) from checks
order by check_name;
