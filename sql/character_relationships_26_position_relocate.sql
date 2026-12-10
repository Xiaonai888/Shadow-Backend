-- Position Update 02 / 26. Atomic relocation of one character, its outgoing branch,
-- or all members on its current level. Target must be an existing different level.
-- Never deletes, creates or reverses edges. An explicit flag permits only same<->below
-- conversions. Larger gaps/reversed edges are rejected; use explicit connection editing.
begin;
create or replace function public.cr_position_relocate_v1(p_user_id text,p_structure_id uuid,
  p_character_id uuid,p_scope text,p_target_level integer,p_allow_edge_changes boolean,p_revision bigint)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_s public.character_relationship_structures%rowtype; v_level integer;
  v_delta integer; v_ids uuid[]; v_invalid integer; v_changed integer; v_count integer;
begin
  if p_structure_id is null or p_character_id is null or p_scope is null
    or p_scope not in ('character','branch','level') or p_target_level is null
    or p_target_level not between 0 and 9999 or p_allow_edge_changes is null or p_revision is null then
    raise exception 'CR_INVALID_PAYLOAD';
  end if;
  v_author:=public.cr_owner_v1(p_user_id,true);
  select * into v_s from public.character_relationship_structures where id=p_structure_id
    and author_id=v_author and deleted_at is null for update;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if v_s.revision is distinct from p_revision then raise exception 'CR_REVISION_CONFLICT'; end if;
  select level into v_level from public.character_relationship_members where structure_id=v_s.id and character_id=p_character_id;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if p_target_level=v_level or not exists(select 1 from public.character_relationship_members
    where structure_id=v_s.id and level=p_target_level) then raise exception 'CR_LAYOUT_CONFLICT'; end if;
  if p_scope='character' then v_ids:=array[p_character_id];
  elsif p_scope='level' then
    select array_agg(character_id order by character_id) into v_ids from public.character_relationship_members
      where structure_id=v_s.id and level=v_level;
  else
    with recursive branch(id) as (
      select p_character_id union
      select e.target_id from branch b join public.character_relationship_connections e
        on e.structure_id=v_s.id and e.source_id=b.id
    ) select array_agg(id order by id) into v_ids from branch;
  end if;
  v_count:=cardinality(v_ids);
  if v_count is null or v_count<1 or v_count>10000 then raise exception 'CR_LAYOUT_CONFLICT'; end if;
  if exists(select 1 from unnest(v_ids) i(id) left join public.author_registered_characters c
    on c.id=i.id and c.author_id=v_author and c.deleted_at is null where c.id is null) then
    raise exception 'CR_CHARACTER_UNAVAILABLE';
  end if;
  v_delta:=p_target_level-v_level;
  if exists(select 1 from public.character_relationship_members where structure_id=v_s.id and character_id=any(v_ids)
    and level+v_delta not between 0 and 9999) then raise exception 'CR_LEVEL_LIMIT'; end if;
  -- Inspect all incident edges BEFORE any mutation, using the proposed levels.
  with proposed as (
    select e.position,
      (b.level+case when b.character_id=any(v_ids) then v_delta else 0 end)-
      (a.level+case when a.character_id=any(v_ids) then v_delta else 0 end) as gap
    from public.character_relationship_connections e
    join public.character_relationship_members a on a.structure_id=e.structure_id and a.character_id=e.source_id
    join public.character_relationship_members b on b.structure_id=e.structure_id and b.character_id=e.target_id
    where e.structure_id=v_s.id and (e.source_id=any(v_ids) or e.target_id=any(v_ids))
  ) select count(*) filter(where gap not in (0,1)),
    count(*) filter(where gap in (0,1) and position<>case when gap=0 then 'same' else 'below' end)
    into v_invalid,v_changed from proposed;
  if v_invalid>0 then raise exception 'CR_LAYOUT_CONFLICT'; end if;
  if v_changed>0 and not p_allow_edge_changes then raise exception 'CR_LAYOUT_CONFLICT'; end if;
  -- Keep the relative order inside each moved row. Existing destination
  -- members retain their relative order; moved members append to that row.
  -- All ranks are calculated from the same pre-update snapshot, including
  -- when moving a branch whose destination overlaps another source row.
  with moving as materialized (
    select character_id,level+v_delta as destination,
      row_number() over(partition by level order by layout_order nulls last,character_id) as rank
    from public.character_relationship_members
    where structure_id=v_s.id and character_id=any(v_ids)
  ), stationary as materialized (
    select character_id,level as destination,
      row_number() over(partition by level order by layout_order nulls last,character_id) as rank
    from public.character_relationship_members
    where structure_id=v_s.id and not(character_id=any(v_ids))
      and level in (select destination from moving)
  ), sizes as (
    select destination,count(*) as n from stationary group by destination
  ), final_order as (
    select character_id,destination,rank from stationary
    union all
    select m.character_id,m.destination,m.rank+coalesce(s.n,0)
    from moving m left join sizes s on s.destination=m.destination
  )
  update public.character_relationship_members m
    set level=o.destination,layout_order=o.rank::integer
    from final_order o
    where m.structure_id=v_s.id and m.character_id=o.character_id
      and (m.level is distinct from o.destination or m.layout_order is distinct from o.rank::integer);
  if v_changed>0 then
    update public.character_relationship_connections e
      set position=case when b.level=a.level then 'same' else 'below' end
      from public.character_relationship_members a,public.character_relationship_members b
      where e.structure_id=v_s.id and a.structure_id=e.structure_id and b.structure_id=e.structure_id
        and a.character_id=e.source_id and b.character_id=e.target_id
        and (e.source_id=any(v_ids) or e.target_id=any(v_ids))
        and e.position is distinct from (case when b.level=a.level then 'same' else 'below' end);
  end if;
  -- Defensive invariant over all edges: fail the transaction if any is inconsistent.
  if exists(select 1 from public.character_relationship_connections e
    join public.character_relationship_members a on a.structure_id=e.structure_id and a.character_id=e.source_id
    join public.character_relationship_members b on b.structure_id=e.structure_id and b.character_id=e.target_id
    where e.structure_id=v_s.id and b.level-a.level<>case when e.position='below' then 1 else 0 end) then
    raise exception 'CR_LAYOUT_CONFLICT';
  end if;
  update public.character_relationship_structures set revision=revision+1,updated_at=now()
    where id=v_s.id returning * into v_s;
  return jsonb_build_object('ok',true,'revision',v_s.revision,'character_id',p_character_id,
    'from_level',v_level,'target_level',p_target_level,'moved_count',v_count,'changed_edges',v_changed);
end $$;
revoke all on function public.cr_position_relocate_v1(text,uuid,uuid,text,integer,boolean,bigint) from public,anon,authenticated;
grant execute on function public.cr_position_relocate_v1(text,uuid,uuid,text,integer,boolean,bigint) to service_role;
commit;
