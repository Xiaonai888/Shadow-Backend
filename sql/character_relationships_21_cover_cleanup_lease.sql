-- Service-only deletion queue. A cover is retired under its owner lock BEFORE any R2 deletion.
-- Active structures (including private) and every server draft are always protected.
-- The worker deletes only deterministic temp/final object keys for returned UUIDs.
begin;
create or replace function public.cr_cover_cleanup_claim_v1(p_lease_id uuid,p_limit integer default 10)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare c record; u public.character_relationship_cover_uploads%rowtype;
  v_items jsonb:='[]'::jsonb; v_limit integer:=least(10,greatest(1,coalesce(p_limit,10)));
begin
  if p_lease_id is null then raise exception 'CR_INVALID_REQUEST'; end if;
  for c in select x.id,x.author_id from public.character_relationship_cover_uploads x
    where ((x.state='retired' and x.cleanup_done_at is null and x.cleanup_next_at<=now()
       and (x.cleanup_lease_until is null or x.cleanup_lease_until<=now()))
      or (x.state='reserved' and x.created_at<=now()-interval '24 hours')
      or (x.state='copying' and x.claimed_at<=now()-interval '24 hours')
      or (x.state='ready' and x.unreferenced_since<=now()-interval '7 days'))
      and not exists(select 1 from public.character_relationship_structures s where s.cover_id=x.id and s.deleted_at is null)
      and not exists(select 1 from public.character_relationship_workspace_drafts d where d.cover_id=x.id)
    order by case when x.state='retired' then 0 else 1 end,coalesce(x.cleanup_next_at,x.unreferenced_since,x.claimed_at,x.created_at),x.id
    limit v_limit*10
  loop
    exit when jsonb_array_length(v_items)>=v_limit;
    if not pg_try_advisory_xact_lock(hashtextextended('character-relationships:'||c.author_id,0)) then continue; end if;
    select * into u from public.character_relationship_cover_uploads where id=c.id and author_id=c.author_id for update;
    if not found then continue; end if;
    if exists(select 1 from public.character_relationship_structures s where s.cover_id=u.id and s.deleted_at is null)
      or exists(select 1 from public.character_relationship_workspace_drafts d where d.cover_id=u.id) then continue; end if;
    if u.state='retired' then
      if u.cleanup_done_at is not null or u.cleanup_next_at is null or u.cleanup_next_at>now()
        or (u.cleanup_lease_until is not null and u.cleanup_lease_until>now()) then continue; end if;
    elsif not coalesce((u.state='reserved' and u.created_at<=now()-interval '24 hours')
      or (u.state='copying' and u.claimed_at<=now()-interval '24 hours')
      or (u.state='ready' and u.unreferenced_since<=now()-interval '7 days'),false) then continue;
    end if;
    -- Only retired/deleted structures are detached. Live structure revisions stay unchanged.
    update public.character_relationship_structures set cover_id=null
      where cover_id=u.id and author_id=u.author_id and deleted_at is not null;
    update public.character_relationship_cover_uploads set state='retired',retired_at=coalesce(retired_at,now()),
      cleanup_lease_id=p_lease_id,cleanup_lease_until=now()+interval '10 minutes',cleanup_next_at=now(),
      cleanup_attempts=least(cleanup_attempts,1000000)+1
      where id=u.id and author_id=u.author_id;
    v_items:=v_items||jsonb_build_array(jsonb_build_object('cover_id',u.id));
  end loop;
  return jsonb_build_object('ok',true,'lease_id',p_lease_id,'items',v_items);
end $$;

create or replace function public.cr_cover_cleanup_finish_v1(p_cover_id uuid,p_lease_id uuid,p_success boolean)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare u public.character_relationship_cover_uploads%rowtype;
begin
  if p_cover_id is null or p_lease_id is null or p_success is null then raise exception 'CR_INVALID_PAYLOAD'; end if;
  select * into u from public.character_relationship_cover_uploads where id=p_cover_id and state='retired' for update;
  if not found then raise exception 'CR_COVER_NOT_FOUND'; end if;
  if u.cleanup_done_at is not null then return jsonb_build_object('ok',true,'done',true,'replayed',true); end if;
  if u.cleanup_lease_id is distinct from p_lease_id then return jsonb_build_object('ok',true,'done',false,'stale_lease',true); end if;
  -- Completion acknowledges both R2 objects were deleted (or already absent).
  -- Failures are retried; never re-enable a retired cover or recycle its ID.
  update public.character_relationship_cover_uploads set cleanup_lease_id=null,cleanup_lease_until=null,
    cleanup_done_at=case when p_success then now() else null end,
    cleanup_next_at=case when p_success then null else now()+make_interval(hours=>least(24,(power(2,least(5,greatest(0,u.cleanup_attempts-1))))::integer)) end
    where id=p_cover_id;
  return jsonb_build_object('ok',true,'done',p_success);
end $$;
revoke all on function public.cr_cover_cleanup_claim_v1(uuid,integer),public.cr_cover_cleanup_finish_v1(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.cr_cover_cleanup_claim_v1(uuid,integer),public.cr_cover_cleanup_finish_v1(uuid,uuid,boolean) to service_role;
commit;
