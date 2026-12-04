-- Read-only structural check after migrations 05, 06, 07. No data changes.
with required_rpc(signature) as (values
 ('public.author_character_story_choices_v1(text,text,integer)'),
 ('public.author_character_action_v2(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text)'),
 ('public.author_character_record_view_v1(uuid,text)'),
 ('public.author_character_prune_views_v1(integer)'),
 ('public.author_character_top10_v1()'),
 ('public.author_character_public_cards_v1(uuid[])'),
 ('public.author_character_public_detail_v1(uuid)')
), rpcs as (select signature,to_regprocedure(signature) as oid from required_rpc), checks as (
 select '01 Related story column' as check_name,exists(select 1 from information_schema.columns where table_schema='public' and table_name='author_registered_characters' and column_name='related_story_id' and data_type='text') as passed
 union all select '02 Daily views table',to_regclass('public.author_character_daily_views') is not null
 union all select '03 Daily views RLS',coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.author_character_daily_views')),false)
 union all select '04 Daily views no direct reader access',coalesce((select bool_and(not has_table_privilege(r, to_regclass('public.author_character_daily_views'),p)) from unnest(array['anon','authenticated']) t(r) cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) u(p)),false)
 union all select '05 Daily view unique key',exists(select 1 from pg_constraint where conrelid=to_regclass('public.author_character_daily_views') and contype='p' and pg_get_constraintdef(oid)='PRIMARY KEY (character_id, reader_user_id, view_day)')
 union all select '06 Existing story columns',5=(select count(*) from information_schema.columns where table_schema='public' and table_name='stories' and column_name in ('id','author_id','title','status','deleted_at'))
 union all select '07 Existing owner CRUD preserved',to_regprocedure('public.author_character_action_v1(text,text,uuid,uuid,jsonb,text,integer,integer)') is not null
 union all select '08 Existing purchase RPC preserved',to_regprocedure('public.author_character_purchase_slots_v1(text,uuid,integer,integer)') is not null
 union all select 'RPC exists: '||signature,oid is not null from rpcs
 union all select '16 All new RPCs restricted to service role',coalesce((select bool_and(oid is not null and not has_function_privilege('anon',oid,'EXECUTE') and not has_function_privilege('authenticated',oid,'EXECUTE') and has_function_privilege('service_role',oid,'EXECUTE')) from rpcs),false)
)
select check_name,case when passed then 'PASS' else 'MISS' end as result from checks order by check_name;
