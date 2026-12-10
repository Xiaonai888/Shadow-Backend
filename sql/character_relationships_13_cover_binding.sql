-- Workspace: bind verified optional cover to a structure; no R2 upload or signing here.
-- All writes share the existing per-author advisory lock. Do not expose a raw binding route.
begin;
create or replace function public.cr_workspace_validate_cover_v1(p_author_id text,p_cover_id uuid,p_structure_id uuid)
returns void language plpgsql stable security invoker set search_path=public,pg_temp as $$
begin
  if p_cover_id is null then return; end if;
  if not exists(select 1 from public.character_relationship_cover_uploads
    where id=p_cover_id and author_id=p_author_id and state='ready') then
    raise exception 'CR_COVER_NOT_FOUND';
  end if;
  if exists(select 1 from public.character_relationship_structures
    where cover_id=p_cover_id and id is distinct from p_structure_id) then
    raise exception 'CR_COVER_ALREADY_ATTACHED';
  end if;
end $$;

create or replace function public.cr_workspace_cover_set_v1(p_user_id text,p_structure_id uuid,p_cover_id uuid,p_revision bigint)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_author text; v_s public.character_relationship_structures%rowtype;
begin
  v_author:=public.cr_owner_v1(p_user_id,true);
  select * into v_s from public.character_relationship_structures
    where id=p_structure_id and author_id=v_author and deleted_at is null;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if p_revision is distinct from v_s.revision then raise exception 'CR_REVISION_CONFLICT'; end if;
  perform public.cr_workspace_validate_cover_v1(v_author,p_cover_id,v_s.id);
  if v_s.cover_id is distinct from p_cover_id then
    update public.character_relationship_structures set cover_id=p_cover_id,revision=revision+1,updated_at=now()
      where id=v_s.id returning * into v_s;
  end if;
  return jsonb_build_object('ok',true,'revision',v_s.revision,'cover_id',v_s.cover_id);
end $$;

-- Internal projection for the API. Caller must choose mode from the authenticated route.
-- No permanent URL is returned. Only sign IDs from this authorized result.
create or replace function public.cr_workspace_cover_refs_v1(p_user_id text,p_mode text,p_structure_ids uuid[])
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare v_author text; v_items jsonb;
begin
  if p_user_id is null or btrim(p_user_id)='' then raise exception 'CR_LOGIN_REQUIRED'; end if;
  if p_mode is null or p_mode not in ('owner','reader') or p_structure_ids is null
    or cardinality(p_structure_ids)>10 or array_ndims(p_structure_ids)>1
    or array_position(p_structure_ids,null::uuid) is not null then raise exception 'CR_INVALID_PAYLOAD'; end if;
  if p_mode='owner' then v_author:=public.cr_owner_v1(p_user_id,false); end if;
  select coalesce(jsonb_agg(jsonb_build_object('structure_id',s.id,'cover_id',c.id) order by s.id),'[]'::jsonb) into v_items
    from public.character_relationship_structures s
    join public.character_relationship_cover_uploads c on c.id=s.cover_id and c.author_id=s.author_id and c.state='ready'
    where s.id=any(p_structure_ids) and s.deleted_at is null and (
      (p_mode='owner' and s.author_id=v_author) or
      (p_mode='reader' and s.visibility='public' and exists(select 1 from public.cr_reader_members_v1 m where m.structure_id=s.id))
    );
  return jsonb_build_object('ok',true,'items',v_items);
end $$;
revoke all on function public.cr_workspace_validate_cover_v1(text,uuid,uuid),public.cr_workspace_cover_set_v1(text,uuid,uuid,bigint),public.cr_workspace_cover_refs_v1(text,text,uuid[]) from public,anon,authenticated;
grant execute on function public.cr_workspace_validate_cover_v1(text,uuid,uuid),public.cr_workspace_cover_set_v1(text,uuid,uuid,bigint),public.cr_workspace_cover_refs_v1(text,text,uuid[]) to service_role;
commit;
