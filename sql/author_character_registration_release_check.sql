-- Read-only consolidated schema/permission check. Expected every result PASS.
-- Does NOT verify deployed routes, live R2, Worker bindings, or physical media migration.
with tables(name) as (values
 ('author_character_quotas'),('author_registered_characters'),('author_character_media'),
 ('author_character_slot_purchases'),('author_character_daily_views'),('author_character_seo_dirty_shards')
), t as (select name,to_regclass('public.'||name) as oid from tables),
rpcs(sig) as (values
 ('author_character_action_v1(text,text,uuid,uuid,jsonb,text,integer,integer)'),
 ('author_character_action_v2(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text)'),
 ('author_character_purchase_slots_v1(text,uuid,integer,integer)'),
 ('author_character_register_media_v2(text,text,text,text,integer)'),
 ('author_character_claim_cleanup_v1(integer)'),
 ('author_character_finish_cleanup_v1(text,text,timestamp with time zone)'),
 ('author_character_story_choices_v1(text,text,integer)'),
 ('author_character_record_view_v1(uuid,text)'),('author_character_prune_views_v1(integer)'),
 ('author_character_top10_v1()'),('author_character_public_cards_v1(uuid[])'),('author_character_public_detail_v1(uuid)'),
 ('author_character_seo_claim_v1(integer)'),('author_character_seo_snapshot_v1(text,uuid)'),
 ('author_character_seo_finish_v1(text,uuid,bigint,boolean)'),('author_character_seo_next_due_v1()'),
 ('admin_character_registration_overview_v1(text,integer,integer)'),('admin_character_pipeline_status_v1()')
), r as (select sig,to_regprocedure('public.'||sig) as oid from rpcs),
triggers(tbl,name) as (values
 ('author_registered_characters','author_character_seo_change'),('stories','author_character_seo_story_change'),('author_pages','author_character_seo_author_change')
), helpers(sig) as (values
 ('author_character_seo_mark_v1(text[])'),('author_character_seo_character_trigger_v1()'),
 ('author_character_seo_story_trigger_v1()'),('author_character_seo_author_trigger_v1()')
), checks(name,passed) as (
 select 'Table / RLS: '||t.name,coalesce((select relrowsecurity from pg_class where pg_class.oid=t.oid),false) from t
 union all select 'Table / reader access blocked: '||t.name,coalesce((select bool_and(not has_table_privilege(role_name,t.oid,privilege_name)) from unnest(array['anon','authenticated']) a(role_name) cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) b(privilege_name)),false) from t
 union all select 'RPC / service role only: '||r.sig,coalesce(not has_function_privilege('anon',r.oid,'EXECUTE') and not has_function_privilege('authenticated',r.oid,'EXECUTE') and has_function_privilege('service_role',r.oid,'EXECUTE'),false) from r
 union all select 'Trigger enabled: '||tr.name,exists(select 1 from pg_trigger where tgrelid=to_regclass('public.'||tr.tbl) and tgname=tr.name and tgenabled in ('O','A')) from triggers tr
 union all select 'SEO helper / reader access blocked: '||h.sig,coalesce(not has_function_privilege('anon',to_regprocedure('public.'||h.sig),'EXECUTE') and not has_function_privilege('authenticated',to_regprocedure('public.'||h.sig),'EXECUTE'),false) from helpers h
 union all select 'Column: related_story_id',exists(select 1 from information_schema.columns where table_schema='public' and table_name='author_registered_characters' and column_name='related_story_id' and data_type='text')
 union all select 'Column: media cleanup_after',exists(select 1 from information_schema.columns where table_schema='public' and table_name='author_character_media' and column_name='cleanup_after')
 union all select 'Column: reader wallet diamond_balance',exists(select 1 from information_schema.columns where table_schema='public' and table_name='user_wallets' and column_name='diamond_balance')
 union all select 'Daily views primary key',exists(select 1 from pg_constraint where conrelid=to_regclass('public.author_character_daily_views') and contype='p' and pg_get_constraintdef(oid)='PRIMARY KEY (character_id, reader_user_id, view_day)')
 union all select 'SEO shard index',to_regclass('public.author_character_seo_shard_idx') is not null
 union all select 'SEO Realtime publication',exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='author_character_seo_dirty_shards')
 union all select 'Admin monitoring RPC stable invoker',coalesce((select provolatile='s' and not prosecdef from pg_proc where oid=to_regprocedure('public.admin_character_pipeline_status_v1()')),false)
 union all select 'Admin overview RPC stable invoker',coalesce((select provolatile='s' and not prosecdef from pg_proc where oid=to_regprocedure('public.admin_character_registration_overview_v1(text,integer,integer)')),false)
)
select name as check_name,case when passed then 'PASS' else 'MISS' end as result from checks order by name;
