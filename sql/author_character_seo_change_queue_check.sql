-- Read-only structural check. Expected 12/12 PASS after migration 09.
with rpcs(sig) as (values
 ('public.author_character_seo_claim_v1(integer)'),('public.author_character_seo_snapshot_v1(text,uuid)'),('public.author_character_seo_finish_v1(text,uuid,bigint,boolean)')
), checks(name,passed) as (
 select '01 Queue table',to_regclass('public.author_character_seo_dirty_shards') is not null
 union all select '02 Queue RLS',coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.author_character_seo_dirty_shards')),false)
 union all select '03 No direct reader access',coalesce((select bool_and(not has_table_privilege(r,to_regclass('public.author_character_seo_dirty_shards'),p)) from unnest(array['anon','authenticated']) t(r) cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) u(p)),false)
 union all select '04 Character trigger',exists(select 1 from pg_trigger where tgrelid=to_regclass('public.author_registered_characters') and tgname='author_character_seo_change' and tgenabled in ('O','A'))
 union all select '05 Story trigger',exists(select 1 from pg_trigger where tgrelid=to_regclass('public.stories') and tgname='author_character_seo_story_change' and tgenabled in ('O','A'))
 union all select '06 Author trigger',exists(select 1 from pg_trigger where tgrelid=to_regclass('public.author_pages') and tgname='author_character_seo_author_change' and tgenabled in ('O','A'))
 union all select '07 Shard index',to_regclass('public.author_character_seo_shard_idx') is not null
 union all select '08 Queue RPC access',coalesce((select bool_and(to_regprocedure(sig) is not null and not has_function_privilege('anon',to_regprocedure(sig),'EXECUTE') and not has_function_privilege('authenticated',to_regprocedure(sig),'EXECUTE') and has_function_privilege('service_role',to_regprocedure(sig),'EXECUTE')) from rpcs),false)
 union all select '09 Claim RPC',to_regprocedure('public.author_character_seo_claim_v1(integer)') is not null
 union all select '10 Snapshot RPC',to_regprocedure('public.author_character_seo_snapshot_v1(text,uuid)') is not null
 union all select '11 Finish RPC',to_regprocedure('public.author_character_seo_finish_v1(text,uuid,bigint,boolean)') is not null
 union all select '12 Owner CRUD preserved',to_regprocedure('public.author_character_action_v2(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text)') is not null
) select name,case when passed then 'PASS' else 'MISS' end result from checks order by name;
