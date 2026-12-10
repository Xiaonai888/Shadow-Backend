-- Position Update 02 / 25. Adjacent left/right swap within the same level.
-- Uses the exact complete row, not the 30/120-node visible window. No edge or wallet changes.
begin;
create or replace function public.cr_position_swap_v1(p_user_id text,p_structure_id uuid,
  p_character_id uuid,p_neighbor_id uuid,p_revision bigint)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_s public.character_relationship_structures%rowtype;
  v_level integer; v_neighbor_level integer; v_order uuid[]; v_a integer; v_b integer; v_tmp uuid;
begin
  if p_structure_id is null or p_character_id is null or p_neighbor_id is null or p_character_id=p_neighbor_id
    or p_revision is null then raise exception 'CR_INVALID_PAYLOAD'; end if;
  v_author:=public.cr_owner_v1(p_user_id,true);
  select * into v_s from public.character_relationship_structures where id=p_structure_id
    and author_id=v_author and deleted_at is null for update;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if v_s.revision is distinct from p_revision then raise exception 'CR_REVISION_CONFLICT'; end if;
  select level into v_level from public.character_relationship_members where structure_id=v_s.id and character_id=p_character_id;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  select level into v_neighbor_level from public.character_relationship_members where structure_id=v_s.id and character_id=p_neighbor_id;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if v_level<>v_neighbor_level then raise exception 'CR_LAYOUT_CONFLICT'; end if;
  if (select count(*) from public.author_registered_characters where id in (p_character_id,p_neighbor_id)
    and author_id=v_author and deleted_at is null)<>2 then raise exception 'CR_CHARACTER_UNAVAILABLE'; end if;
  select array_agg(character_id order by layout_order nulls last,character_id) into v_order
    from public.character_relationship_members where structure_id=v_s.id and level=v_level;
  v_a:=array_position(v_order,p_character_id); v_b:=array_position(v_order,p_neighbor_id);
  if v_a is null or v_b is null or abs(v_a-v_b)<>1 or cardinality(v_order)>10000 then
    raise exception 'CR_LAYOUT_CONFLICT';
  end if;
  v_tmp:=v_order[v_a]; v_order[v_a]:=v_order[v_b]; v_order[v_b]:=v_tmp;
  update public.character_relationship_members m set layout_order=o.rank::integer
    from unnest(v_order) with ordinality as o(character_id,rank)
    where m.structure_id=v_s.id and m.level=v_level and m.character_id=o.character_id
      and m.layout_order is distinct from o.rank::integer;
  update public.character_relationship_structures set revision=revision+1,updated_at=now()
    where id=v_s.id returning * into v_s;
  return jsonb_build_object('ok',true,'revision',v_s.revision,'character_id',p_character_id,'neighbor_id',p_neighbor_id,'level',v_level);
end $$;
revoke all on function public.cr_position_swap_v1(text,uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.cr_position_swap_v1(text,uuid,uuid,uuid,bigint) to service_role;
commit;
