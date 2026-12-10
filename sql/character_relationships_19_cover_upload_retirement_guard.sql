-- Preserve the existing RPC signature and service-only grants. Run after SQL 18.
begin;
create or replace function public.cr_cover_upload_v1(p_user_id text,p_action text,p_id uuid,p_bytes integer default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_author text; v_row public.character_relationship_cover_uploads%rowtype;
begin
  if p_action is null or p_action not in ('reserve','get','claim','complete') or p_id is null then raise exception 'CR_COVER_INVALID'; end if;
  v_author:=public.cr_owner_v1(p_user_id,p_action<>'get');
  select * into v_row from public.character_relationship_cover_uploads where id=p_id and author_id=v_author;
  -- A retired ID is permanent: never reissue PUT or permit a late completion.
  if found and v_row.state='retired' then raise exception 'CR_COVER_EXPIRED'; end if;
  if p_action='reserve' then
    if p_bytes is null or p_bytes not between 30 and 512000 then raise exception 'CR_COVER_SIZE'; end if;
    if not found then
      -- Retired tombstones do not consume the staging quota.
      if (select count(*) from public.character_relationship_cover_uploads c where c.author_id=v_author and c.state<>'retired' and not exists(select 1 from public.character_relationship_structures s where s.cover_id=c.id and s.deleted_at is null))>=20 then raise exception 'CR_COVER_STAGE_FULL'; end if;
      insert into public.character_relationship_cover_uploads(id,author_id,bytes) values(p_id,v_author,p_bytes) on conflict(id) do nothing returning * into v_row;
      if not found then raise exception 'CR_COVER_NOT_FOUND'; end if;
    elsif v_row.bytes<>p_bytes then raise exception 'CR_REQUEST_CONFLICT'; end if;
    if v_row.state='reserved' and v_row.created_at<now()-interval '10 minutes' then raise exception 'CR_COVER_EXPIRED'; end if;
  elsif not found then raise exception 'CR_COVER_NOT_FOUND';
  elsif p_action='claim' then
    if v_row.state='copying' then raise exception 'CR_COVER_IN_PROGRESS'; end if;
    if v_row.state='reserved' then
      if v_row.created_at<now()-interval '10 minutes' then raise exception 'CR_COVER_EXPIRED'; end if;
      update public.character_relationship_cover_uploads set state='copying',claimed_at=now() where id=p_id returning * into v_row;
    end if;
  elsif p_action='complete' then
    if v_row.state='reserved' then raise exception 'CR_COVER_INVALID'; end if;
    if v_row.state='copying' then
      update public.character_relationship_cover_uploads set state='ready',ready_at=now() where id=p_id returning * into v_row;
    end if;
  end if;
  return jsonb_build_object('ok',true,'id',v_row.id,'bytes',v_row.bytes,'state',v_row.state);
end $$;
revoke all on function public.cr_cover_upload_v1(text,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.cr_cover_upload_v1(text,text,uuid,integer) to service_role;
commit;
