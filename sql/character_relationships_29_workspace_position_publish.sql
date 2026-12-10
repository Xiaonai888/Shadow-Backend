-- Extend atomic publish with position operations. No wallet or media changes.
begin;
create or replace function public.cr_workspace_publish_v1(p_user_id text,p_draft_id uuid,p_expected_version bigint,p_request_id uuid,p_visibility text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_author text; d public.character_relationship_workspace_drafts%rowtype;
  s public.character_relationship_structures%rowtype; receipt public.character_relationship_workspace_receipts%rowtype;
  v_id uuid; v_rev bigint; o jsonb; v_action text; v_character uuid; v_anchor uuid; v_edge uuid; v_replace uuid; r jsonb;
begin
  if p_draft_id is null or p_request_id is null or p_expected_version is null or p_expected_version not between 1 and 9007199254740991
    or p_visibility is null or p_visibility not in ('private','public') then raise exception 'CR_INVALID_PAYLOAD'; end if;
  v_author:=public.cr_owner_v1(p_user_id,true);
  select * into receipt from public.character_relationship_workspace_receipts where author_id=v_author and request_id=p_request_id;
  if found then
    if receipt.draft_id<>p_draft_id or receipt.draft_version<>p_expected_version or receipt.visibility<>p_visibility then raise exception 'CR_REQUEST_CONFLICT'; end if;
    return jsonb_build_object('ok',true,'id',receipt.structure_id,'revision',receipt.revision,'replayed',true);
  end if;
  if exists(select 1 from public.character_relationship_workspace_receipts where author_id=v_author and draft_id=p_draft_id) then raise exception 'CR_DRAFT_PUBLISHED'; end if;
  select * into d from public.character_relationship_workspace_drafts where id=p_draft_id and author_id=v_author;
  if not found then raise exception 'CR_DRAFT_NOT_FOUND'; end if;
  if d.version<>p_expected_version then raise exception 'CR_DRAFT_CONFLICT'; end if;
  if char_length(btrim(d.name)) not between 1 and 200 then raise exception 'CR_INVALID_PAYLOAD'; end if;
  perform public.cr_workspace_validate_operations_v1(d.operations);
  perform public.cr_workspace_validate_cover_v1(v_author,d.cover_id,d.structure_id);
  if d.structure_id is null then
    -- A draft ID is also its creation request ID. Never replay old CRUD onto an existing map.
    if exists(select 1 from public.character_relationship_structures where author_id=v_author and request_id=d.id) then raise exception 'CR_REQUEST_CONFLICT'; end if;
    r:=public.cr_structures_v1(p_user_id,'create',null,d.id,btrim(d.name),p_visibility);
    v_id:=(r->>'id')::uuid; v_rev:=(r->>'revision')::bigint;
  else
    select * into s from public.character_relationship_structures where id=d.structure_id and author_id=v_author and deleted_at is null;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
    if s.revision is distinct from d.base_revision then raise exception 'CR_REVISION_CONFLICT'; end if;
    v_id:=s.id;v_rev:=s.revision;
    if s.name is distinct from btrim(d.name) or s.visibility is distinct from p_visibility then
      r:=public.cr_structures_v1(p_user_id,'update',v_id,null,btrim(d.name),p_visibility,v_rev);
      v_rev:=(r->>'revision')::bigint;
    end if;
  end if;
  -- SQL transaction means readers see the previous complete graph or the new complete graph.
  -- New edge IDs are assigned by existing RPCs; later actions resolve the ordered endpoints.
  for o in select value from jsonb_array_elements(d.operations) with ordinality as a(value,n) order by n loop
    v_action:=o->>'action';v_character:=(o->>'character_id')::uuid;v_anchor:=(o->>'anchor_id')::uuid;
    v_edge:=null;v_replace:=null;
    if v_action in ('edit_connection','disconnect') then
      select id into v_edge from public.character_relationship_connections
        where structure_id=v_id and source_id=v_anchor and target_id=v_character;
      if not found then raise exception 'CR_NOT_FOUND'; end if;
    elsif v_action='move' and o->>'replace_source_id' is not null then
      select id into v_replace from public.character_relationship_connections
        where structure_id=v_id and source_id=(o->>'replace_source_id')::uuid and target_id=v_character;
      if not found then raise exception 'CR_INVALID_CONNECTION'; end if;
    end if;
    if v_action='swap_order' then
      r:=public.cr_position_swap_v1(p_user_id,v_id,v_character,v_anchor,v_rev);
    elsif v_action='relocate' then
      r:=public.cr_position_relocate_v1(p_user_id,v_id,v_character,o->>'scope',(o->>'target_level')::integer,coalesce((o->>'allow_edge_changes')::boolean,false),v_rev);
    elsif v_action='move' then
      r:=public.cr_move_branch_v1(p_user_id,v_id,v_character,v_anchor,o->>'position',o->>'label',v_replace,v_rev,coalesce((o->>'include_branch')::boolean,true));
    else
      r:=public.cr_members_v1(p_user_id,v_id,v_action,v_character,v_anchor,o->>'display_name',o->>'position',o->>'label',v_edge,null,v_rev,1);
    end if;
    if r->>'ok' is distinct from 'true' then raise exception 'CR_SERVICE_UNAVAILABLE'; end if;
    v_rev:=(r->>'revision')::bigint;
  end loop;
  r:=public.cr_workspace_cover_set_v1(p_user_id,v_id,d.cover_id,v_rev);
  v_rev:=(r->>'revision')::bigint;
  insert into public.character_relationship_workspace_receipts(author_id,request_id,draft_id,draft_version,structure_id,revision,visibility)
    values(v_author,p_request_id,d.id,d.version,v_id,v_rev,p_visibility);
  delete from public.character_relationship_workspace_drafts where id=d.id and author_id=v_author;
  return jsonb_build_object('ok',true,'id',v_id,'revision',v_rev,'visibility',p_visibility);
end $$;
revoke all on function public.cr_workspace_publish_v1(text,uuid,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.cr_workspace_publish_v1(text,uuid,bigint,uuid,text) to service_role;
commit;
