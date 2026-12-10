-- A ready cover must remain continuously unreferenced for 7 days before retirement.
-- Any attachment resets the observation clock. No cover IDs are deleted here.
begin;
create or replace function public.cr_cover_reference_touch_v1()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if new.cover_id is not null then
    -- Published/draft write RPCs already hold the per-author advisory lock.
    -- Refuse even an accidental direct attachment to a retired or unverified row.
    update public.character_relationship_cover_uploads
      set unreferenced_since=null
      where id=new.cover_id and author_id=new.author_id and state='ready';
    if not found then raise exception 'CR_COVER_NOT_FOUND'; end if;
  end if;
  return new;
end $$;
drop trigger if exists cr_structure_cover_touch_v1 on public.character_relationship_structures;
create trigger cr_structure_cover_touch_v1 before insert or update of cover_id
on public.character_relationship_structures for each row execute function public.cr_cover_reference_touch_v1();
drop trigger if exists cr_draft_cover_touch_v1 on public.character_relationship_workspace_drafts;
create trigger cr_draft_cover_touch_v1 before insert or update of cover_id
on public.character_relationship_workspace_drafts for each row execute function public.cr_cover_reference_touch_v1();

create or replace function public.cr_cover_cleanup_observe_v1(p_limit integer default 100)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare c record; v_count integer:=0; v_limit integer:=least(200,greatest(1,coalesce(p_limit,100)));
begin
  for c in select u.id,u.author_id from public.character_relationship_cover_uploads u
    where u.state='ready' and u.unreferenced_since is null
      and not exists(select 1 from public.character_relationship_structures s where s.cover_id=u.id and s.deleted_at is null)
      and not exists(select 1 from public.character_relationship_workspace_drafts d where d.cover_id=u.id)
    order by u.ready_at,u.id limit v_limit*2
  loop
    exit when v_count>=v_limit;
    -- Same lock namespace as upload, publish, delete and draft sync.
    if not pg_try_advisory_xact_lock(hashtextextended('character-relationships:'||c.author_id,0)) then continue; end if;
    update public.character_relationship_cover_uploads u set unreferenced_since=now()
      where u.id=c.id and u.author_id=c.author_id and u.state='ready' and u.unreferenced_since is null
        and not exists(select 1 from public.character_relationship_structures s where s.cover_id=u.id and s.deleted_at is null)
        and not exists(select 1 from public.character_relationship_workspace_drafts d where d.cover_id=u.id);
    if found then v_count:=v_count+1; end if;
  end loop;
  return jsonb_build_object('ok',true,'observed',v_count);
end $$;
revoke all on function public.cr_cover_reference_touch_v1(),public.cr_cover_cleanup_observe_v1(integer) from public,anon,authenticated;
grant execute on function public.cr_cover_reference_touch_v1(),public.cr_cover_cleanup_observe_v1(integer) to service_role;
commit;
