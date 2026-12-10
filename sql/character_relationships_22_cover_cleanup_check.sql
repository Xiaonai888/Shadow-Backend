-- Read-only deployment check. Does not claim jobs, delete data, or connect to Cloudflare.
with expected_functions(signature) as (values
 ('public.cr_cover_upload_v1(text,text,uuid,integer)'),
 ('public.cr_cover_reference_touch_v1()'),
 ('public.cr_cover_cleanup_observe_v1(integer)'),
 ('public.cr_cover_cleanup_claim_v1(uuid,integer)'),
 ('public.cr_cover_cleanup_finish_v1(uuid,uuid,boolean)')
), expected_columns(name) as (values ('unreferenced_since'),('retired_at'),('cleanup_lease_id'),('cleanup_lease_until'),('cleanup_next_at'),('cleanup_done_at'),('cleanup_attempts')),
checks as (
 select 'rpc:'||f.signature as check_name,coalesce(has_function_privilege('service_role',p.oid,'EXECUTE'),false)
   and not coalesce(has_function_privilege('anon',p.oid,'EXECUTE'),false)
   and not coalesce(has_function_privilege('authenticated',p.oid,'EXECUTE'),false)
   and not coalesce(p.prosecdef,true) as passed
 from expected_functions f left join pg_proc p on p.oid=to_regprocedure(f.signature)
 union all
 select 'column:'||x.name,exists(select 1 from information_schema.columns where table_schema='public' and table_name='character_relationship_cover_uploads' and column_name=x.name) from expected_columns x
 union all
 select 'constraint:'||x.name,exists(select 1 from pg_constraint where conrelid=to_regclass('public.character_relationship_cover_uploads') and conname=x.name and convalidated)
 from (values ('cr_cover_state_v2'),('cr_cover_cleanup_state_v2')) x(name)
 union all
 select 'trigger:'||x.name,exists(select 1 from pg_trigger where tgrelid=to_regclass(x.rel) and tgname=x.name and tgenabled in ('O','A') and not tgisinternal)
 from (values ('public.character_relationship_structures','cr_structure_cover_touch_v1'),('public.character_relationship_workspace_drafts','cr_draft_cover_touch_v1')) x(rel,name)
 union all
 select 'upload_retirement_guard',coalesce(position('v_row.state=''retired''' in pg_get_functiondef(to_regprocedure('public.cr_cover_upload_v1(text,text,uuid,integer)')))>0,false)
 union all
 select 'no_retired_active_references',not exists(select 1 from public.character_relationship_cover_uploads u where u.state='retired' and
  (exists(select 1 from public.character_relationship_structures s where s.cover_id=u.id and s.deleted_at is null) or exists(select 1 from public.character_relationship_workspace_drafts d where d.cover_id=u.id)))
)
select check_name,passed from checks
union all select 'COVER_CLEANUP_DATABASE_READY',coalesce(bool_and(passed),false) from checks
order by check_name;
