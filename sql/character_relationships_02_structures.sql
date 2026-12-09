-- Batch 01 / 2. Owner resolution, structure CRUD and paginated list.
begin;
create or replace function public.cr_owner_v1(p_user_id text,p_write boolean default false)
returns text language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_author text;
begin
  if p_user_id is null or btrim(p_user_id)='' then raise exception 'CR_LOGIN_REQUIRED'; end if;
  select id::text into strict v_author from public.author_pages where user_id::text=p_user_id and status='active';
  if p_write then
    -- Same lock namespace for all mutations and purchases, across instances.
    perform pg_advisory_xact_lock(hashtextextended('character-relationships:'||v_author,0));
    insert into public.character_relationship_quotas(author_id) values(v_author) on conflict do nothing;
  end if;
  return v_author;
exception when no_data_found then raise exception 'CR_AUTHOR_REQUIRED';
  when too_many_rows then raise exception 'CR_ACCOUNT_CONFLICT';
end $$;

create or replace function public.cr_structures_v1(p_user_id text,p_action text,p_id uuid default null,p_request_id uuid default null,p_name text default null,p_visibility text default null,p_revision bigint default null,p_page integer default 1)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_used integer; v_slots integer; v_row public.character_relationship_structures%rowtype;
  v_items jsonb; v_offset integer := (least(1000,greatest(1,coalesce(p_page,1)))-1)*10; v_more boolean;
begin
  if p_action is null or p_action not in ('list','get','create','update','delete') then raise exception 'CR_INVALID_ACTION'; end if;
  v_author:=public.cr_owner_v1(p_user_id,p_action not in ('list','get'));
  if p_action='list' then
    select coalesce((select purchased_slots from public.character_relationship_quotas where author_id=v_author),0) into v_slots;
    select count(*)::integer into v_used from public.character_relationship_structures where author_id=v_author and deleted_at is null;
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id),'[]'::jsonb) into v_items from (
      select s.id,s.created_at,jsonb_build_object('id',s.id,'name',s.name,'visibility',s.visibility,'revision',s.revision,'member_count',(select count(*) from public.character_relationship_members m where m.structure_id=s.id),'member_limit',100+s.purchased_member_slots) item
      from public.character_relationship_structures s where s.author_id=v_author and s.deleted_at is null order by s.created_at desc,s.id offset v_offset limit 10
    ) q;
    v_more:=v_used>v_offset+10;
    return jsonb_build_object('ok',true,'items',v_items,'has_more',v_more,'quota',jsonb_build_object('used',v_used,'limit',100+v_slots,'purchased_slots',v_slots,'unit_price_diamonds',10));
  end if;
  if p_action in ('create','update') and (p_name is null or char_length(btrim(p_name)) not between 1 and 200 or p_visibility is null or p_visibility not in ('private','public')) then raise exception 'CR_INVALID_PAYLOAD'; end if;
  if p_action='create' then
    if p_request_id is null then raise exception 'CR_INVALID_REQUEST'; end if;
    select * into v_row from public.character_relationship_structures where author_id=v_author and request_id=p_request_id;
    if found then
      if v_row.deleted_at is not null then raise exception 'CR_NOT_FOUND'; end if;
      return jsonb_build_object('ok',true,'id',v_row.id,'revision',v_row.revision,'replayed',true);
    end if;
    select purchased_slots into strict v_slots from public.character_relationship_quotas where author_id=v_author;
    select count(*)::integer into v_used from public.character_relationship_structures where author_id=v_author and deleted_at is null;
    if v_used>=100+v_slots then raise exception 'CR_QUOTA_FULL'; end if;
    insert into public.character_relationship_structures(author_id,request_id,name,visibility) values(v_author,p_request_id,btrim(p_name),p_visibility) returning * into v_row;
    return jsonb_build_object('ok',true,'id',v_row.id,'revision',v_row.revision);
  end if;
  select * into v_row from public.character_relationship_structures where id=p_id and author_id=v_author;
  if not found then raise exception 'CR_NOT_FOUND'; end if;
  if v_row.deleted_at is not null then
    if p_action='delete' then return jsonb_build_object('ok',true,'replayed',true); end if;
    raise exception 'CR_NOT_FOUND';
  end if;
  if p_action='get' then
    select count(*)::integer into v_used from public.character_relationship_members where structure_id=v_row.id;
    return jsonb_build_object('ok',true,'structure',jsonb_build_object('id',v_row.id,'name',v_row.name,'visibility',v_row.visibility,'revision',v_row.revision,'member_count',v_used,'member_limit',100+v_row.purchased_member_slots,'purchased_member_slots',v_row.purchased_member_slots));
  end if;
  if p_revision is distinct from v_row.revision then raise exception 'CR_REVISION_CONFLICT'; end if;
  if p_action='delete' then
    -- Preserve purchase receipts and create idempotency, release author structure slot.
    delete from public.character_relationship_members where structure_id=v_row.id;
    update public.character_relationship_structures set deleted_at=now(),visibility='private',updated_at=now(),revision=revision+1 where id=v_row.id;
    return jsonb_build_object('ok',true);
  end if;
  update public.character_relationship_structures set name=btrim(p_name),visibility=p_visibility,updated_at=now(),revision=revision+1 where id=v_row.id returning * into v_row;
  return jsonb_build_object('ok',true,'id',v_row.id,'revision',v_row.revision);
end $$;
revoke all on function public.cr_owner_v1(text,boolean),public.cr_structures_v1(text,text,uuid,uuid,text,text,bigint,integer) from public,anon,authenticated;
grant execute on function public.cr_owner_v1(text,boolean),public.cr_structures_v1(text,text,uuid,uuid,text,text,bigint,integer) to service_role;
commit;
