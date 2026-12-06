-- READ ONLY. Run after installation of 01-04, 06-09, 11-13 when instructed.
-- No activation, mutations, queue draining, source data reads or full counts.
with f as (
 select label,to_regprocedure(signature) as oid from (values
 ('claim','public.shadow_seo_scheduler_claim_v1(uuid)'),
 ('finish','public.shadow_seo_scheduler_finish_v1(uuid,text,bigint)'),
 ('activate','public.shadow_seo_mark_ready_v1()')) v(label,signature)
), expected as (
 select * from (values
 ('public.stories','shadow_seo_story_insert_delete_v1','shadow_seo.capture_story_change()',13),
 ('public.stories','shadow_seo_story_update_v1','shadow_seo.capture_story_change()',17),
 ('public.episodes','shadow_seo_episode_insert_delete_v1','shadow_seo.capture_episode_change()',13),
 ('public.episodes','shadow_seo_episode_update_v1','shadow_seo.capture_episode_change()',17),
 ('public.author_pages','shadow_seo_author_insert_delete_v1','shadow_seo.capture_owner_change()',13),
 ('public.author_pages','shadow_seo_author_update_v1','shadow_seo.capture_owner_change()',17),
 ('public.users','shadow_seo_user_insert_delete_v1','shadow_seo.capture_owner_change()',13),
 ('public.users','shadow_seo_user_update_v1','shadow_seo.capture_owner_change()',17)
 ) v(rel,trigger_name,fn,trigger_type)
), checks as (
 select 'rpc' as check_type,label as item,case when oid is not null and
   has_function_privilege('service_role',oid,'EXECUTE') and
   not has_function_privilege('anon',oid,'EXECUTE') and
   not has_function_privilege('authenticated',oid,'EXECUTE') then 'PASS' else 'FAIL' end as result from f
 union all select 'trigger',e.trigger_name,case when exists(select 1 from pg_trigger t
   where t.tgrelid=to_regclass(e.rel) and t.tgname=e.trigger_name and t.tgfoid=to_regprocedure(e.fn)
   and t.tgtype=e.trigger_type and not t.tgisinternal and t.tgenabled in ('O','A')) then 'PASS' else 'FAIL' end from expected e
 union all select 'private_table','scheduler_state',case when exists(select 1 from pg_class c
   where c.oid=to_regclass('shadow_seo.scheduler_state') and c.relrowsecurity
   and not has_table_privilege('anon',c.oid,'SELECT') and not has_table_privilege('authenticated',c.oid,'SELECT')
   and not has_table_privilege('service_role',c.oid,'SELECT')) then 'PASS' else 'FAIL' end
 union all select 'scheduler','singleton',case when exists(select 1 from shadow_seo.scheduler_state where singleton) then 'PASS' else 'FAIL' end
 union all select 'scheduler','ack_not_ahead',case when exists(select 1 from shadow_seo.scheduler_state s
   cross join shadow_seo.catalog_state c where s.singleton and c.singleton and s.ack_revision<=c.revision) then 'PASS' else 'FAIL' end
 union all select 'state','catalog_ready',case when ready then 'READY' else 'NOT_READY' end from shadow_seo.catalog_state where singleton
 union all select 'state','reconcile_phase',upper(phase) from shadow_seo.reconcile_state where singleton
 union all select 'state','urgent_queue',case when exists(select 1 from shadow_seo.dirty_queue where urgent) then 'PENDING' else 'EMPTY' end
)
select * from checks order by check_type,item;
