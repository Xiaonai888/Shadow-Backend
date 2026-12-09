-- Batch 01 / 5. Search existing characters; reusable author-only relationship labels.
begin;
create or replace function public.cr_search_characters_v1(p_user_id text,p_search text,p_structure_id uuid default null,p_page integer default 1)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_query text:=btrim(coalesce(p_search,'')); v_items jsonb;
  v_offset integer := (least(10000,greatest(1,coalesce(p_page,1)))-1)*10;
begin
  v_author:=public.cr_owner_v1(p_user_id,false);
  if p_structure_id is not null and not exists(select 1 from public.character_relationship_structures where id=p_structure_id and author_id=v_author and deleted_at is null) then raise exception 'CR_NOT_FOUND'; end if;
  if v_query='' then return jsonb_build_object('ok',true,'items','[]'::jsonb,'has_more',false); end if;
  if char_length(v_query)>200 then raise exception 'CR_INVALID_SEARCH'; end if;
  select coalesce(jsonb_agg(q.item order by q.sort_name,q.id),'[]'::jsonb) into v_items from (
    select c.id,lower(c.payload->>'name') sort_name,jsonb_build_object('character_id',c.id,'name',c.payload->>'name','profile_url',m.url,'visibility',c.payload->>'visibility') item
    from public.author_registered_characters c join public.author_character_media m on m.character_id=c.id and m.author_id=c.author_id and m.kind='profile' and m.state='attached' and m.url=c.payload->>'profile_url'
    where c.author_id=v_author and c.deleted_at is null and strpos(lower(c.payload->>'name'),lower(v_query))>0
    and (p_structure_id is null or not exists(select 1 from public.character_relationship_members cm where cm.structure_id=p_structure_id and cm.character_id=c.id))
    order by lower(c.payload->>'name'),c.id offset v_offset limit 11
  ) q;
  return jsonb_build_object('ok',true,'items',case when jsonb_array_length(v_items)>10 then v_items-10 else v_items end,'has_more',jsonb_array_length(v_items)>10);
end $$;

create or replace function public.cr_labels_v1(p_user_id text,p_action text,p_id uuid default null,p_label text default null,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_row public.character_relationship_labels%rowtype; v_items jsonb; v_used integer;
  v_search text:=btrim(coalesce(p_search,'')); v_offset integer := (least(10,greatest(1,coalesce(p_page,1)))-1)*10;
begin
  if p_action is null or p_action not in ('list','add','edit','delete') then raise exception 'CR_INVALID_ACTION'; end if;
  v_author:=public.cr_owner_v1(p_user_id,p_action<>'list');
  if p_action='list' then
    if char_length(v_search)>100 then raise exception 'CR_INVALID_SEARCH'; end if;
    select count(*)::integer into v_used from public.character_relationship_labels where author_id=v_author;
    select coalesce(jsonb_agg(q.item order by q.sort_label,q.id),'[]'::jsonb) into v_items from (
      select l.id,lower(l.label) sort_label,jsonb_build_object('id',l.id,'label',l.label) item from public.character_relationship_labels l
      where l.author_id=v_author and strpos(lower(l.label),lower(v_search))>0 order by lower(l.label),l.id offset v_offset limit 11
    ) q;
    return jsonb_build_object('ok',true,'items',case when jsonb_array_length(v_items)>10 then v_items-10 else v_items end,'has_more',jsonb_array_length(v_items)>10,'used',v_used,'limit',100);
  end if;
  if p_action='delete' then
    delete from public.character_relationship_labels where author_id=v_author and id=p_id;
    return jsonb_build_object('ok',true);
  end if;
  if p_label is null or char_length(btrim(p_label)) not between 1 and 100 then raise exception 'CR_INVALID_PAYLOAD'; end if;
  if p_action='add' then
    select * into v_row from public.character_relationship_labels where author_id=v_author and lower(label)=lower(btrim(p_label));
    if found then return jsonb_build_object('ok',true,'id',v_row.id,'label',v_row.label,'replayed',true); end if;
    if (select count(*) from public.character_relationship_labels where author_id=v_author)>=100 then raise exception 'CR_LABEL_LIMIT'; end if;
    insert into public.character_relationship_labels(author_id,label) values(v_author,btrim(p_label)) returning * into v_row;
  else
    if exists(select 1 from public.character_relationship_labels where author_id=v_author and id<>p_id and lower(label)=lower(btrim(p_label))) then raise exception 'CR_DUPLICATE_LABEL'; end if;
    update public.character_relationship_labels set label=btrim(p_label) where author_id=v_author and id=p_id returning * into v_row;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
  end if;
  -- Edges store their own label text. Library edits do not change existing edges.
  return jsonb_build_object('ok',true,'id',v_row.id,'label',v_row.label);
end $$;
revoke all on function public.cr_search_characters_v1(text,text,uuid,integer),public.cr_labels_v1(text,text,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.cr_search_characters_v1(text,text,uuid,integer),public.cr_labels_v1(text,text,uuid,text,text,integer) to service_role;
commit;
