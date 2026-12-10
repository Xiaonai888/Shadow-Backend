-- Checkpoint changed local work without touching the published graph.
-- The operation log uses character IDs for edge endpoints, not temporary edge IDs.
begin;
create or replace function public.cr_workspace_validate_operations_v1(p_operations jsonb)
returns void language plpgsql immutable security invoker set search_path=public,pg_temp as $$
declare o jsonb; a text; c uuid; anchor uuid; replacement uuid;
begin
  if p_operations is null or jsonb_typeof(p_operations)<>'array' then raise exception 'CR_INVALID_PAYLOAD'; end if;
  if jsonb_array_length(p_operations)>500 or octet_length(p_operations::text)>262144 then raise exception 'CR_DRAFT_LIMIT'; end if;
  for o in select value from jsonb_array_elements(p_operations) loop
    if jsonb_typeof(o)<>'object' then raise exception 'CR_INVALID_PAYLOAD'; end if;
    if exists(select 1 from jsonb_object_keys(o) as k(key) where key not in
      ('action','character_id','anchor_id','display_name','position','label','replace_source_id','include_branch')) then raise exception 'CR_INVALID_PAYLOAD'; end if;
    a:=o->>'action';
    if a is null or a not in ('add','edit','remove','connect','edit_connection','disconnect','move') then raise exception 'CR_INVALID_ACTION'; end if;
    if jsonb_typeof(o->'character_id') is distinct from 'string' then raise exception 'CR_INVALID_PAYLOAD'; end if;
    c:=(o->>'character_id')::uuid;
    anchor:=(o->>'anchor_id')::uuid;
    replacement:=(o->>'replace_source_id')::uuid;
    if (o->>'anchor_id' is not null and jsonb_typeof(o->'anchor_id')<>'string') or
       (o->>'replace_source_id' is not null and jsonb_typeof(o->'replace_source_id')<>'string') then raise exception 'CR_INVALID_PAYLOAD'; end if;
    if a in ('add','edit') and (jsonb_typeof(o->'display_name') is distinct from 'string' or char_length(btrim(o->>'display_name')) not between 1 and 200) then raise exception 'CR_INVALID_PAYLOAD'; end if;
    if a in ('connect','edit_connection','disconnect','move') and anchor is null then raise exception 'CR_ANCHOR_REQUIRED'; end if;
    if anchor=c or replacement=c then raise exception 'CR_INVALID_CONNECTION'; end if;
    if a in ('connect','move') or (a='add' and anchor is not null) then
      if jsonb_typeof(o->'position') is distinct from 'string' or o->>'position' not in ('same','below') then raise exception 'CR_INVALID_CONNECTION'; end if;
    end if;
    if a in ('connect','move','edit_connection') or (a='add' and anchor is not null) then
      if jsonb_typeof(o->'label') is distinct from 'string' or char_length(btrim(o->>'label')) not between 1 and 100 then raise exception 'CR_INVALID_CONNECTION'; end if;
    end if;
    if o ? 'include_branch' and jsonb_typeof(o->'include_branch') is distinct from 'boolean' then raise exception 'CR_INVALID_PAYLOAD'; end if;
    if replacement is not null and a<>'move' then raise exception 'CR_INVALID_PAYLOAD'; end if;
  end loop;
exception when invalid_text_representation then raise exception 'CR_INVALID_PAYLOAD';
end $$;

create or replace function public.cr_workspace_sync_v1(p_user_id text,p_action text,p_draft_id uuid default null,
  p_structure_id uuid default null,p_base_revision bigint default null,p_expected_version bigint default null,
  p_name text default null,p_cover_id uuid default null,p_operations jsonb default null,p_page integer default 1)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_author text; v_row public.character_relationship_workspace_drafts%rowtype;
  v_exists boolean; v_revision bigint; v_items jsonb; v_offset integer; v_more boolean;
begin
  if p_action is null or p_action not in ('get','find','list','put','discard') then raise exception 'CR_INVALID_ACTION'; end if;
  v_author:=public.cr_owner_v1(p_user_id,p_action in ('put','discard'));
  if p_action='list' then
    v_offset:=(least(10,greatest(1,coalesce(p_page,1)))-1)*20;
    with pg as (select d.*,row_number() over(order by d.updated_at desc,d.id) as rn from public.character_relationship_workspace_drafts d
      where d.author_id=v_author order by d.updated_at desc,d.id offset v_offset limit 21)
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'structure_id',structure_id,'name',name,'version',version,'updated_at',updated_at) order by rn) filter(where rn<=v_offset+20),'[]'::jsonb),count(*)>20
      into v_items,v_more from pg;
    return jsonb_build_object('ok',true,'items',v_items,'has_more',v_more);
  end if;
  if p_action='find' then
    if p_structure_id is null then raise exception 'CR_INVALID_PAYLOAD'; end if;
    select * into v_row from public.character_relationship_workspace_drafts where structure_id=p_structure_id and author_id=v_author;
  else
    if p_draft_id is null then raise exception 'CR_INVALID_PAYLOAD'; end if;
    select * into v_row from public.character_relationship_workspace_drafts where id=p_draft_id and author_id=v_author;
  end if;
  v_exists:=found;
  if p_action='discard' then
    if not v_exists then return jsonb_build_object('ok',true,'discarded',true); end if;
    if p_expected_version is distinct from v_row.version then raise exception 'CR_DRAFT_CONFLICT'; end if;
    delete from public.character_relationship_workspace_drafts where id=v_row.id and author_id=v_author;
    return jsonb_build_object('ok',true,'discarded',true);
  elsif p_action='put' then
    if p_expected_version is null or p_expected_version not between 0 and 9007199254740990 or p_name is null or char_length(p_name)>200 or
      (p_structure_id is null and p_base_revision is not null) or
      (p_structure_id is not null and (p_base_revision is null or p_base_revision not between 0 and 9007199254740991)) then raise exception 'CR_INVALID_PAYLOAD'; end if;
    perform public.cr_workspace_validate_operations_v1(p_operations);
    if exists(select 1 from public.character_relationship_workspace_receipts where author_id=v_author and draft_id=p_draft_id) then raise exception 'CR_DRAFT_PUBLISHED'; end if;
    if v_exists then
      if v_row.structure_id is distinct from p_structure_id or v_row.base_revision is distinct from p_base_revision then raise exception 'CR_DRAFT_CONFLICT'; end if;
      -- A retry after lost response returns the same version, without incrementing it again.
      if v_row.version=p_expected_version+1 and v_row.name=p_name and v_row.cover_id is not distinct from p_cover_id and v_row.operations=p_operations then
        return jsonb_build_object('ok',true,'draft_id',v_row.id,'version',v_row.version,'replayed',true);
      end if;
      if v_row.version<>p_expected_version then raise exception 'CR_DRAFT_CONFLICT'; end if;
    elsif p_expected_version<>0 then raise exception 'CR_DRAFT_CONFLICT'; end if;
    if p_structure_id is not null then
      select revision into v_revision from public.character_relationship_structures where id=p_structure_id and author_id=v_author and deleted_at is null;
      if not found then raise exception 'CR_NOT_FOUND'; end if;
      if v_revision is distinct from p_base_revision then raise exception 'CR_REVISION_CONFLICT'; end if;
    end if;
    perform public.cr_workspace_validate_cover_v1(v_author,p_cover_id,p_structure_id);
    if v_exists then
      if v_row.name=p_name and v_row.cover_id is not distinct from p_cover_id and v_row.operations=p_operations then
        return jsonb_build_object('ok',true,'draft_id',v_row.id,'version',v_row.version,'unchanged',true);
      end if;
      update public.character_relationship_workspace_drafts set name=p_name,cover_id=p_cover_id,operations=p_operations,version=version+1,updated_at=now()
        where id=v_row.id returning * into v_row;
    else
      if (select count(*) from public.character_relationship_workspace_drafts where author_id=v_author)>=50 then raise exception 'CR_DRAFT_LIMIT'; end if;
      if p_structure_id is not null and exists(select 1 from public.character_relationship_workspace_drafts where structure_id=p_structure_id) then raise exception 'CR_DRAFT_CONFLICT'; end if;
      insert into public.character_relationship_workspace_drafts(id,author_id,structure_id,base_revision,name,cover_id,operations)
        values(p_draft_id,v_author,p_structure_id,p_base_revision,p_name,p_cover_id,p_operations) on conflict do nothing returning * into v_row;
      if not found then raise exception 'CR_DRAFT_CONFLICT'; end if;
    end if;
    return jsonb_build_object('ok',true,'draft_id',v_row.id,'version',v_row.version);
  end if;
  if not v_exists then return jsonb_build_object('ok',true,'draft',null); end if;
  if v_row.structure_id is not null then
    select revision into v_revision from public.character_relationship_structures where id=v_row.structure_id and author_id=v_author and deleted_at is null;
  end if;
  return jsonb_build_object('ok',true,'draft',jsonb_build_object('id',v_row.id,'structure_id',v_row.structure_id,'base_revision',v_row.base_revision,
    'version',v_row.version,'name',v_row.name,'cover_id',v_row.cover_id,'operations',v_row.operations,'updated_at',v_row.updated_at,
    'stale',v_row.structure_id is not null and v_revision is distinct from v_row.base_revision));
end $$;
revoke all on function public.cr_workspace_validate_operations_v1(jsonb),public.cr_workspace_sync_v1(text,text,uuid,uuid,bigint,bigint,text,uuid,jsonb,integer) from public,anon,authenticated;
grant execute on function public.cr_workspace_validate_operations_v1(jsonb),public.cr_workspace_sync_v1(text,text,uuid,uuid,bigint,bigint,text,uuid,jsonb,integer) to service_role;
commit;
