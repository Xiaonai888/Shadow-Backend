-- Read-only readiness check. No structure, wallet or draft mutations.
-- The function-definition checks verify wiring, not behavioral correctness.
with expected(signature,marker1,marker2) as (values
 ('public.cr_position_validate_operation_v1(jsonb)','swap_order','relocate'),
 ('public.cr_position_swap_v1(text,uuid,uuid,uuid,bigint)','layout_order','CR_REVISION_CONFLICT'),
 ('public.cr_position_relocate_v1(text,uuid,uuid,text,integer,boolean,bigint)','layout_order','CR_LAYOUT_CONFLICT'),
 ('public.cr_workspace_validate_operations_v1(jsonb)','cr_position_validate_operation_v1','relocate'),
 ('public.cr_workspace_publish_v1(text,uuid,bigint,uuid,text)','cr_position_swap_v1','cr_position_relocate_v1'),
 ('public.cr_members_v1(text,uuid,text,uuid,uuid,text,text,text,uuid,integer,bigint,integer)','layout_order','nulls last'),
 ('public.cr_graph_v1(text,uuid,text,uuid,integer,uuid[],text)','layout_order','cr_reader_members_v1')
), checks as (
 select 'RPC: '||e.signature as check_name,
   case when p.oid is null then false else
     not p.prosecdef and has_function_privilege('service_role',p.oid,'EXECUTE')
     and not has_function_privilege('anon',p.oid,'EXECUTE')
     and not has_function_privilege('authenticated',p.oid,'EXECUTE')
     and strpos(lower(pg_get_functiondef(p.oid)),lower(e.marker1))>0
     and strpos(lower(pg_get_functiondef(p.oid)),lower(e.marker2))>0 end as passed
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
union all select 'POSITION_SQL_INTEGRATION_READY',coalesce(bool_and(passed),false) from checks
order by check_name;
