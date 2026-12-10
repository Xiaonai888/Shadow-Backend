-- Add layout_order to owner member listing. Keep old mutation logic intact.
begin;
create or replace function public.cr_members_v1(p_user_id text,p_structure_id uuid,p_action text,p_character_id uuid default null,p_anchor_id uuid default null,p_display_name text default null,p_position text default null,p_label text default null,p_connection_id uuid default null,p_level integer default null,p_revision bigint default null,p_page integer default 1)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_s public.character_relationship_structures%rowtype; v_m public.character_relationship_members%rowtype;
  v_anchor public.character_relationship_members%rowtype; v_edge public.character_relationship_connections%rowtype;
  v_used integer; v_level integer; v_items jsonb; v_offset integer := (least(500,greatest(1,coalesce(p_page,1)))-1)*20;
begin
  if p_action is null or p_action not in ('list','add','edit','remove','connect','edit_connection','disconnect','connections') then raise exception 'CR_INVALID_ACTION'; end if;
  v_author:=public.cr_owner_v1(p_user_id,p_action not in ('list','connections'));
  select * into v_s from public.character_relationship_structures where id=p_structure_id and author_id=v_author and deleted_at is null;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if p_action='list' then
    select count(*)::integer into v_used from public.character_relationship_members where structure_id=v_s.id;
    select coalesce(jsonb_agg(q.item order by q.level,q.layout_order nulls last,q.character_id),'[]'::jsonb) into v_items from (
      select m.level,m.layout_order,m.character_id,jsonb_build_object('character_id',m.character_id,'display_name',m.display_name,'level',m.level,'layout_order',m.layout_order,'available',c.deleted_at is null,'profile_url',case when c.deleted_at is null then media.url else null end) item
      from public.character_relationship_members m join public.author_registered_characters c on c.id=m.character_id and c.author_id=v_author
      left join public.author_character_media media on media.character_id=c.id and media.author_id=c.author_id and media.kind='profile' and media.state='attached' and media.url=c.payload->>'profile_url'
      where m.structure_id=v_s.id order by m.level,m.layout_order nulls last,m.character_id offset v_offset limit 20
    ) q;
    return jsonb_build_object('ok',true,'items',v_items,'has_more',v_used>v_offset+20,'revision',v_s.revision,'used',v_used,'limit',100+v_s.purchased_member_slots);
  end if;
  if p_action='connections' then
    -- Only edges incident to one requested node, max degree 100.
    if not exists(select 1 from public.character_relationship_members where structure_id=v_s.id and character_id=p_character_id) then raise exception 'CR_NOT_FOUND'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'source_id',e.source_id,'target_id',e.target_id,'position',e.position,'label',e.label) order by e.id),'[]'::jsonb) into v_items from public.character_relationship_connections e where e.structure_id=v_s.id and (e.source_id=p_character_id or e.target_id=p_character_id);
    return jsonb_build_object('ok',true,'items',v_items,'revision',v_s.revision);
  end if;
  if p_revision is distinct from v_s.revision then raise exception 'CR_REVISION_CONFLICT'; end if;
  if p_action in ('add','edit') and (p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 200) then raise exception 'CR_INVALID_PAYLOAD'; end if;
  if p_action in ('add','connect') and (p_action='connect' or p_anchor_id is not null) then
    if p_anchor_id=p_character_id or p_position is null or p_position not in ('same','below') or p_label is null or char_length(btrim(p_label)) not between 1 and 100 then raise exception 'CR_INVALID_CONNECTION'; end if;
    select * into v_anchor from public.character_relationship_members where structure_id=v_s.id and character_id=p_anchor_id;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
    if not exists(select 1 from public.author_registered_characters where id=p_anchor_id and author_id=v_author and deleted_at is null) then raise exception 'CR_CHARACTER_UNAVAILABLE'; end if;
    v_level:=v_anchor.level+case when p_position='below' then 1 else 0 end;
    if v_level>9999 then raise exception 'CR_LEVEL_LIMIT'; end if;
    if (select count(*) from public.character_relationship_connections where structure_id=v_s.id and (source_id=p_anchor_id or target_id=p_anchor_id))>=100 or (select count(*) from public.character_relationship_connections where structure_id=v_s.id and (source_id=p_character_id or target_id=p_character_id))>=100 or (select count(*) from public.character_relationship_connections where structure_id=v_s.id)>=30000 then raise exception 'CR_CONNECTION_LIMIT'; end if;
  end if;
  if p_action='add' then
    if not exists(select 1 from public.author_registered_characters where id=p_character_id and author_id=v_author and deleted_at is null) then raise exception 'CR_CHARACTER_UNAVAILABLE'; end if;
    if exists(select 1 from public.character_relationship_members where structure_id=v_s.id and character_id=p_character_id) then raise exception 'CR_DUPLICATE_MEMBER'; end if;
    select count(*)::integer into v_used from public.character_relationship_members where structure_id=v_s.id;
    if v_used>=100+v_s.purchased_member_slots then raise exception 'CR_QUOTA_FULL'; end if;
    if v_used=0 then
      if p_anchor_id is not null then raise exception 'CR_INVALID_CONNECTION'; end if;
      v_level:=0;
    elsif p_anchor_id is null then raise exception 'CR_ANCHOR_REQUIRED'; end if;
    insert into public.character_relationship_members(structure_id,character_id,display_name,level) values(v_s.id,p_character_id,btrim(p_display_name),v_level);
    if p_anchor_id is not null then insert into public.character_relationship_connections(structure_id,source_id,target_id,position,label) values(v_s.id,p_anchor_id,p_character_id,p_position,btrim(p_label)); end if;
  elsif p_action='edit' then
    select * into v_m from public.character_relationship_members where structure_id=v_s.id and character_id=p_character_id;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
    v_level:=coalesce(p_level,v_m.level);
    if v_level not between 0 and 9999 then raise exception 'CR_LEVEL_LIMIT'; end if;
    -- Reject contradictory layout constraints. Changing multiple related levels is a later atomic batch operation.
    if exists(select 1 from public.character_relationship_connections e join public.character_relationship_members m on m.structure_id=e.structure_id and m.character_id=case when e.source_id=p_character_id then e.target_id else e.source_id end where e.structure_id=v_s.id and (e.source_id=p_character_id or e.target_id=p_character_id) and (case when e.source_id=p_character_id then m.level-v_level else v_level-m.level end) <> case when e.position='below' then 1 else 0 end) then raise exception 'CR_LAYOUT_CONFLICT'; end if;
    update public.character_relationship_members set display_name=btrim(p_display_name),level=v_level where structure_id=v_s.id and character_id=p_character_id;
  elsif p_action='remove' then
    delete from public.character_relationship_members where structure_id=v_s.id and character_id=p_character_id;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
  elsif p_action='connect' then
    select * into v_m from public.character_relationship_members where structure_id=v_s.id and character_id=p_character_id;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
    if not exists(select 1 from public.author_registered_characters where id=p_character_id and author_id=v_author and deleted_at is null) then raise exception 'CR_CHARACTER_UNAVAILABLE'; end if;
    if v_m.level<>v_level then raise exception 'CR_LAYOUT_CONFLICT'; end if;
    if exists(select 1 from public.character_relationship_connections where structure_id=v_s.id and least(source_id,target_id)=least(p_anchor_id,p_character_id) and greatest(source_id,target_id)=greatest(p_anchor_id,p_character_id)) then raise exception 'CR_DUPLICATE_CONNECTION'; end if;
    insert into public.character_relationship_connections(structure_id,source_id,target_id,position,label) values(v_s.id,p_anchor_id,p_character_id,p_position,btrim(p_label));
  elsif p_action='edit_connection' then
    if p_label is null or char_length(btrim(p_label)) not between 1 and 100 then raise exception 'CR_INVALID_CONNECTION'; end if;
    update public.character_relationship_connections set label=btrim(p_label) where structure_id=v_s.id and id=p_connection_id;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
  elsif p_action='disconnect' then
    delete from public.character_relationship_connections where structure_id=v_s.id and id=p_connection_id;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
  end if;
  update public.character_relationship_structures set revision=revision+1,updated_at=now() where id=v_s.id returning * into v_s;
  return jsonb_build_object('ok',true,'revision',v_s.revision);
end $$;
revoke all on function public.cr_members_v1(text,uuid,text,uuid,uuid,text,text,text,uuid,integer,bigint,integer) from public,anon,authenticated;
grant execute on function public.cr_members_v1(text,uuid,text,uuid,uuid,text,text,text,uuid,integer,bigint,integer) to service_role;
commit;
