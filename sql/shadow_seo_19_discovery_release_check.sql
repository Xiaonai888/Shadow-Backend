-- READ ONLY. Run after Story 16/18 and Character 13/14/15.
-- No source rows, no full counts, no activation, no writes.
with expected(label,signature) as (values
 ('story writer','public.shadow_seo_refresh_ids_v1(uuid[])'),
 ('story reader','public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer)'),
 ('story activation','public.shadow_seo_mark_ready_v1()'),
 ('story scheduler claim','public.shadow_seo_scheduler_claim_v1(uuid)'),
 ('story scheduler finish','public.shadow_seo_scheduler_finish_v1(uuid,text,bigint)'),
 ('character snapshot','public.author_character_seo_snapshot_v1(text,uuid)'),
 ('character claim','public.author_character_seo_claim_v1(integer)'),
 ('character finish','public.author_character_seo_finish_v1(text,uuid,bigint,boolean)'),
 ('character owner v4','public.author_character_action_v4(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz)')
), f as (select label,to_regprocedure(signature) as oid from expected),
triggers(rel,n) as (values
 ('public.stories','shadow_seo_story_update_v1'),
 ('public.author_pages','shadow_seo_author_update_v1'),
 ('public.author_registered_characters','author_character_seo_change'),
 ('public.author_registered_characters','author_character_seo_clear_profile_consent'),
 ('public.author_character_media','author_character_seo_profile_media_change'),
 ('public.users','author_character_seo_user_status_change')),
checks as (
 select 'rpc: '||label as item,case when oid is not null and has_function_privilege('service_role',oid,'EXECUTE') and not has_function_privilege('anon',oid,'EXECUTE') and not has_function_privilege('authenticated',oid,'EXECUTE') then 'PASS' else 'FAIL' end result from f
 union all select 'trigger: '||n,case when exists(select 1 from pg_trigger t where t.tgrelid=to_regclass(rel) and t.tgname=n and not t.tgisinternal and t.tgenabled in ('O','A')) then 'PASS' else 'FAIL' end from triggers
 union all select 'private: '||name,case when exists(select 1 from pg_class c where c.oid=to_regclass(name) and c.relrowsecurity and not has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') and not has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE')) then 'PASS' else 'FAIL' end from (values ('shadow_seo.catalog'),('shadow_seo.journal'),('public.author_character_seo_dirty_shards'),('public.author_registered_characters'),('public.author_character_media')) v(name)
 union all select 'story cover captured',case when coalesce(pg_get_functiondef(to_regprocedure('public.shadow_seo_refresh_ids_v1(uuid[])')) like '%cover_url%',false) and exists(select 1 from pg_trigger t where t.tgrelid=to_regclass('public.stories') and t.tgname='shadow_seo_story_update_v1' and pg_get_triggerdef(t.oid) like '%cover_url%') then 'PASS' else 'FAIL' end
 union all select 'character consent projected',case when coalesce(pg_get_functiondef(to_regprocedure('public.author_character_seo_snapshot_v1(text,uuid)')) like '%seo_public_profile_key%',false) then 'PASS' else 'FAIL' end
) select * from checks order by item;

-- NOT_READY is expected before the initial publication. Never manually flip ready.
select c.ready,c.revision,c.journal_floor,r.phase as reconcile_phase,
 s.ack_revision,s.last_publish_at,s.last_full_at,
 exists(select 1 from shadow_seo.dirty_queue) as story_pending,
 exists(select 1 from public.author_character_seo_dirty_shards where revision>published_revision) as character_pending
from shadow_seo.catalog_state c cross join shadow_seo.reconcile_state r
cross join shadow_seo.scheduler_state s where c.singleton and r.singleton and s.singleton;
