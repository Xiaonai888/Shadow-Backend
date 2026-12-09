-- Batch 02 / 10. Read-only deployment check. No wallet writes or test character creation.
with expected_tables(name) as (values
 ('character_relationship_quotas'),('character_relationship_structures'),('character_relationship_members'),
 ('character_relationship_connections'),('character_relationship_labels'),('character_relationship_purchases')
), expected_functions(signature) as (values
 ('public.cr_owner_v1(text,boolean)'),
 ('public.cr_structures_v1(text,text,uuid,uuid,text,text,bigint,integer)'),
 ('public.cr_members_v1(text,uuid,text,uuid,uuid,text,text,text,uuid,integer,bigint,integer)'),
 ('public.cr_purchase_slot_v1(text,uuid,text,uuid,integer)'),
 ('public.cr_search_characters_v1(text,text,uuid,integer)'),
 ('public.cr_labels_v1(text,text,uuid,text,text,integer)'),
 ('public.cr_reader_maps_v1(text,uuid,integer)'),
 ('public.cr_graph_v1(text,uuid,text,uuid,integer,uuid[],text)'),
 ('public.cr_move_branch_v1(text,uuid,uuid,uuid,text,text,uuid,bigint,boolean)')
), checks as (
 select 'table:'||t.name as check_name,coalesce(c.relrowsecurity,false)
   and not coalesce(has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE'),false)
   and not coalesce(has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE'),false)
   and coalesce(has_table_privilege('service_role',c.oid,'SELECT'),false) as passed
 from expected_tables t left join pg_class c on c.oid=to_regclass('public.'||t.name)
 union all
 select 'rpc:'||f.signature,coalesce(has_function_privilege('service_role',p.oid,'EXECUTE'),false)
   and not coalesce(has_function_privilege('anon',p.oid,'EXECUTE'),false)
   and not coalesce(has_function_privilege('authenticated',p.oid,'EXECUTE'),false)
   and not coalesce(p.prosecdef,true)
 from expected_functions f left join pg_proc p on p.oid=to_regprocedure(f.signature)
 union all
 select 'view:cr_reader_members_v1',coalesce(has_table_privilege('service_role',c.oid,'SELECT'),false)
   and not coalesce(has_table_privilege('anon',c.oid,'SELECT'),false)
   and not coalesce(has_table_privilege('authenticated',c.oid,'SELECT'),false)
   and coalesce('security_invoker=true'=any(c.reloptions),false)
 from (select to_regclass('public.cr_reader_members_v1') as oid) v left join pg_class c on c.oid=v.oid
)
select check_name,passed from checks
union all select 'DATABASE_FOUNDATION_READY',coalesce(bool_and(passed),false) from checks
order by check_name;
