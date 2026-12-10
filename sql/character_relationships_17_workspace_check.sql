-- Read-only catalog check. Run after 12-16; does NOT create drafts, publish or touch wallets.
-- A true result verifies schema/permissions only, not production behavior.
with expected_tables(name,mutable) as (values
  ('character_relationship_cover_uploads',true),
  ('character_relationship_workspace_drafts',true),
  ('character_relationship_workspace_receipts',false)
), expected_functions(signature) as (values
  ('public.cr_cover_upload_v1(text,text,uuid,integer)'),
  ('public.cr_workspace_validate_cover_v1(text,uuid,uuid)'),
  ('public.cr_workspace_cover_set_v1(text,uuid,uuid,bigint)'),
  ('public.cr_workspace_cover_refs_v1(text,text,uuid[])'),
  ('public.cr_workspace_validate_operations_v1(jsonb)'),
  ('public.cr_workspace_sync_v1(text,text,uuid,uuid,bigint,bigint,text,uuid,jsonb,integer)'),
  ('public.cr_workspace_publish_v1(text,uuid,bigint,uuid,text)')
), checks as (
  select 'table:'||t.name as check_name,coalesce(c.relrowsecurity,false)
    and not coalesce(has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE'),false)
    and not coalesce(has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE'),false)
    and coalesce(has_table_privilege('service_role',c.oid,'SELECT'),false)
    and coalesce(has_table_privilege('service_role',c.oid,'INSERT'),false)
    and coalesce(has_table_privilege('service_role',c.oid,'UPDATE'),false)=t.mutable
    and coalesce(has_table_privilege('service_role',c.oid,'DELETE'),false)=t.mutable as passed
  from expected_tables t left join pg_class c on c.oid=to_regclass('public.'||t.name)
  union all
  select 'rpc:'||f.signature,coalesce(has_function_privilege('service_role',p.oid,'EXECUTE'),false)
    and not coalesce(has_function_privilege('anon',p.oid,'EXECUTE'),false)
    and not coalesce(has_function_privilege('authenticated',p.oid,'EXECUTE'),false)
    and not coalesce(p.prosecdef,true)
  from expected_functions f left join pg_proc p on p.oid=to_regprocedure(f.signature)
  union all
  select 'column:optional_structure_cover',exists(select 1 from information_schema.columns
    where table_schema='public' and table_name='character_relationship_structures' and column_name='cover_id' and data_type='uuid' and is_nullable='YES')
  union all
  select 'constraint:structure_cover_owner',exists(select 1 from pg_constraint where conrelid=to_regclass('public.character_relationship_structures') and conname='cr_structure_cover_owner_fk' and contype='f' and convalidated)
  union all
  select 'index:one_draft_per_structure',exists(select 1 from pg_index i where i.indexrelid=to_regclass('public.cr_workspace_one_draft_idx') and i.indisunique and i.indisvalid)
)
select check_name,passed from checks
union all select 'WORKSPACE_DATABASE_READY',coalesce(bool_and(passed),false) from checks
order by check_name;
