-- Batch 02 / 9. Atomic move. Explicitly replace ONE incoming connection; never silently delete other edges.
-- Branch follows outgoing same/below edges. Other incident edges must remain layout-consistent.
begin;
create or replace function public.cr_move_branch_v1(p_user_id text,p_structure_id uuid,p_character_id uuid,
  p_anchor_id uuid,p_position text,p_label text,p_replace_connection_id uuid,p_revision bigint,p_include_branch boolean default true)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_s public.character_relationship_structures%rowtype; v_old_level integer; v_anchor_level integer;
  v_delta integer; v_ids uuid[]; v_edge public.character_relationship_connections%rowtype; v_new_id uuid;
begin
  if p_character_id is null or p_anchor_id is null or p_anchor_id=p_character_id or p_position is null
    or p_position not in ('same','below') or p_label is null or char_length(btrim(p_label)) not between 1 and 100
    or p_include_branch is null then raise exception 'CR_INVALID_CONNECTION'; end if;
  v_author:=public.cr_owner_v1(p_user_id,true);
  select * into v_s from public.character_relationship_structures where id=p_structure_id and author_id=v_author and deleted_at is null;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if p_revision is distinct from v_s.revision then raise exception 'CR_REVISION_CONFLICT'; end if;
  select level into v_old_level from public.character_relationship_members where structure_id=v_s.id and character_id=p_character_id;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  select level into v_anchor_level from public.character_relationship_members where structure_id=v_s.id and character_id=p_anchor_id;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if (select count(*) from public.author_registered_characters where id in (p_character_id,p_anchor_id) and author_id=v_author and deleted_at is null)<>2 then raise exception 'CR_CHARACTER_UNAVAILABLE'; end if;
  if p_replace_connection_id is not null then
    select * into v_edge from public.character_relationship_connections where structure_id=v_s.id and id=p_replace_connection_id and target_id=p_character_id;
    if not found then raise exception 'CR_INVALID_CONNECTION'; end if;
    delete from public.character_relationship_connections where id=v_edge.id and structure_id=v_s.id;
  end if;
  if p_include_branch then
    with recursive branch(id) as (
      select p_character_id union
      select e.target_id from branch b join public.character_relationship_connections e
        on e.structure_id=v_s.id and e.source_id=b.id
    ) select array_agg(id) into v_ids from branch;
  else v_ids:=array[p_character_id]; end if;
  if p_anchor_id=any(v_ids) then raise exception 'CR_LAYOUT_CONFLICT'; end if;
  v_delta:=v_anchor_level+case when p_position='below' then 1 else 0 end-v_old_level;
  if exists(select 1 from public.character_relationship_members where structure_id=v_s.id and character_id=any(v_ids) and level+v_delta not between 0 and 9999) then raise exception 'CR_LEVEL_LIMIT'; end if;
  if exists(select 1 from public.character_relationship_connections where structure_id=v_s.id and least(source_id,target_id)=least(p_anchor_id,p_character_id) and greatest(source_id,target_id)=greatest(p_anchor_id,p_character_id)) then raise exception 'CR_DUPLICATE_CONNECTION'; end if;
  if (select count(*) from public.character_relationship_connections where structure_id=v_s.id)>=30000
    or (select count(*) from public.character_relationship_connections where structure_id=v_s.id and (source_id=p_anchor_id or target_id=p_anchor_id))>=100
    or (select count(*) from public.character_relationship_connections where structure_id=v_s.id and (source_id=p_character_id or target_id=p_character_id))>=100 then raise exception 'CR_CONNECTION_LIMIT'; end if;
  update public.character_relationship_members set level=level+v_delta where structure_id=v_s.id and character_id=any(v_ids);
  -- Failure rolls back both level updates and the earlier explicit edge deletion.
  if exists(select 1 from public.character_relationship_connections e
    join public.character_relationship_members a on a.structure_id=e.structure_id and a.character_id=e.source_id
    join public.character_relationship_members b on b.structure_id=e.structure_id and b.character_id=e.target_id
    where e.structure_id=v_s.id and b.level-a.level<>case when e.position='below' then 1 else 0 end) then raise exception 'CR_LAYOUT_CONFLICT'; end if;
  insert into public.character_relationship_connections(structure_id,source_id,target_id,position,label)
    values(v_s.id,p_anchor_id,p_character_id,p_position,btrim(p_label)) returning id into v_new_id;
  update public.character_relationship_structures set revision=revision+1,updated_at=now() where id=v_s.id returning * into v_s;
  return jsonb_build_object('ok',true,'revision',v_s.revision,'connection_id',v_new_id,'moved_count',cardinality(v_ids));
end $$;
revoke all on function public.cr_move_branch_v1(text,uuid,uuid,uuid,text,text,uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public.cr_move_branch_v1(text,uuid,uuid,uuid,text,text,uuid,bigint,boolean) to service_role;
commit;
