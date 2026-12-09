-- Batch 11. Focused reader branch includes its authorized anchor, even if outside initial page.
-- Replaces the existing RPC without changing its signature or grants.
-- 30 first page, 20 next or branch page, 10 manual search. Known IDs <=120.
-- A response contains edges incident to new nodes with both endpoints authorized.
-- Client must discard old cached nodes/edges absent from retained_ids and reload on revision change.
begin;
create or replace function public.cr_graph_v1(p_user_id text,p_structure_id uuid,p_mode text default 'reader',
  p_anchor_id uuid default null,p_page integer default 1,p_known_ids uuid[] default '{}',p_search text default '')
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare
  v_s public.character_relationship_structures%rowtype; v_author text; v_result jsonb;
  v_page integer:=least(1000,greatest(1,coalesce(p_page,1))); v_take integer; v_offset integer;
  v_search text:=btrim(coalesce(p_search,'')); v_known uuid[]:=coalesce(p_known_ids,'{}'::uuid[]);
begin
  if p_user_id is null or btrim(p_user_id)='' then raise exception 'CR_LOGIN_REQUIRED'; end if;
  if p_mode is null or p_mode not in ('owner','reader') or p_structure_id is null or cardinality(v_known)>120
    or array_ndims(v_known)>1 or array_position(v_known,null::uuid) is not null or char_length(v_search)>100
    or (p_anchor_id is not null and v_search<>'') then raise exception 'CR_INVALID_PAYLOAD'; end if;
  if p_mode='owner' then
    v_author:=public.cr_owner_v1(p_user_id,false);
    select * into v_s from public.character_relationship_structures where id=p_structure_id and author_id=v_author and deleted_at is null;
  else
    select s.* into v_s from public.character_relationship_structures s
      join public.author_pages a on a.id::text=s.author_id and a.status='active'
      where s.id=p_structure_id and s.deleted_at is null and s.visibility='public';
  end if;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if p_anchor_id is not null then
    if p_mode='reader' and not exists(select 1 from public.cr_reader_members_v1 where structure_id=v_s.id and character_id=p_anchor_id) then raise exception 'CR_NOT_FOUND'; end if;
    if p_mode='owner' and not exists(select 1 from public.character_relationship_members where structure_id=v_s.id and character_id=p_anchor_id) then raise exception 'CR_NOT_FOUND'; end if;
    v_take:=20; v_offset:=(v_page-1)*20;
  elsif v_search<>'' then
    v_take:=10; v_offset:=(v_page-1)*10;
  else
    v_take:=case when v_page=1 then 30 else 20 end;
    v_offset:=case when v_page=1 then 0 else 30+(v_page-2)*20 end;
  end if;
  with eligible as materialized (
    select r.character_id,r.display_name,r.level,r.profile_url,true as available
    from public.cr_reader_members_v1 r where p_mode='reader' and r.structure_id=v_s.id
    union all
    select m.character_id,m.display_name,m.level,media.url,(c.deleted_at is null and media.url is not null) as available
    from public.character_relationship_members m
    join public.author_registered_characters c on c.id=m.character_id and c.author_id=v_s.author_id
    left join public.author_character_media media on media.url=c.payload->>'profile_url' and media.character_id=c.id
      and media.author_id=c.author_id and media.kind='profile' and media.state='attached' and c.deleted_at is null
    where p_mode='owner' and m.structure_id=v_s.id
  ), candidates as (
    select e.* from eligible e where
      (v_search='' or strpos(lower(e.display_name),lower(v_search))>0)
      and (p_anchor_id is null or (p_mode='reader' and e.character_id=p_anchor_id) or exists(select 1 from public.character_relationship_connections x
        where x.structure_id=v_s.id and ((x.source_id=p_anchor_id and x.target_id=e.character_id)
          or (x.target_id=p_anchor_id and x.source_id=e.character_id))))
    order by case when p_mode='reader' and e.character_id=p_anchor_id then 0 else 1 end,e.level,e.character_id offset v_offset limit v_take+1
  ), numbered as (
    select c.*,row_number() over(order by case when p_mode='reader' and c.character_id=p_anchor_id then 0 else 1 end,c.level,c.character_id) rn from candidates c
  ), fresh as materialized (select * from numbered where rn<=v_take),
  retained as materialized (select e.character_id from eligible e where e.character_id=any(v_known)),
  visible_ids as (select character_id from fresh union select character_id from retained),
  edges as (
    select x.id,x.source_id,x.target_id,x.position,x.label from public.character_relationship_connections x
    join visible_ids a on a.character_id=x.source_id join visible_ids b on b.character_id=x.target_id
    where x.structure_id=v_s.id and (exists(select 1 from fresh f where f.character_id=x.source_id)
      or exists(select 1 from fresh f where f.character_id=x.target_id))
  )
  select jsonb_build_object('ok',true,'structure',jsonb_build_object('id',v_s.id,'name',v_s.name,'revision',v_s.revision),
    'items',coalesce((select jsonb_agg(jsonb_build_object('character_id',f.character_id,'display_name',f.display_name,
      'level',f.level,'profile_url',f.profile_url,'available',f.available) order by f.rn) from fresh f),'[]'::jsonb),
    'connections',coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from edges x),'[]'::jsonb),
    'retained_ids',coalesce((select jsonb_agg(r.character_id order by r.character_id) from retained r),'[]'::jsonb),
    'has_more',(select count(*)>v_take from candidates)) into v_result;
  -- Do not expose a private/empty public map through a guessed structure ID.
  if p_mode='reader' and not exists(select 1 from public.cr_reader_members_v1 where structure_id=v_s.id) then raise exception 'CR_NOT_FOUND'; end if;
  return v_result;
end $$;
revoke all on function public.cr_graph_v1(text,uuid,text,uuid,integer,uuid[],text) from public,anon,authenticated;
grant execute on function public.cr_graph_v1(text,uuid,text,uuid,integer,uuid[],text) to service_role;
commit;
