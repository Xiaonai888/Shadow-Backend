-- Apply after 16 and 17. No schedules, storage calls, or changes to old functions.
-- A later backend batch will invoke this bounded RPC from the existing media worker.
begin;
create or replace function public.author_character_trash_expire_v1(
  p_limit integer default 20
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $expire$
declare
  v_candidate record;
  v_row public.author_registered_characters%rowtype;
  v_now timestamptz:=clock_timestamp();
  v_count integer:=0;
  v_retired integer:=0;
  v_changed integer;
begin
  -- Stable indexed window. No author-wide scan, new worker or per-image API calls.
  for v_candidate in
    select c.id,c.author_id from public.author_registered_characters c
    where c.trash_expires_at<=v_now
    order by c.trash_expires_at,c.id
    limit least(20,greatest(1,coalesce(p_limit,20)))
  loop
    -- Lock in the same order as owner mutations. Skip busy authors instead of
    -- waiting; concurrent processes recheck the row after taking this lock.
    perform 1 from public.author_character_quotas q
      where q.author_id=v_candidate.author_id for update skip locked;
    if not found then continue; end if;
    select c.* into v_row from public.author_registered_characters c
      where c.id=v_candidate.id and c.author_id=v_candidate.author_id
        and c.deleted_at is not null and c.trash_expires_at<=v_now
      for update skip locked;
    if not found then continue; end if;

    update public.author_character_media m set state='retired',character_id=null,
      retired_at=v_now,cleanup_after=null
      where m.character_id=v_row.id and m.author_id=v_row.author_id and m.state='attached';
    get diagnostics v_changed=row_count;
    v_retired:=v_retired+v_changed;

    -- Match existing final deletion behavior while keeping the idempotent
    -- create-request tombstone and existing foreign-key references intact.
    delete from public.author_character_profile_relationships r
      where r.author_id=v_row.author_id
        and (r.source_character_id=v_row.id or r.target_character_id=v_row.id);
    update public.author_registered_characters c set payload='{}'::jsonb,
      related_story_id=null,seo_public_profile_key=null,updated_at=v_now,
      trash_expires_at=null,trash_author_hidden_at=null
      where c.id=v_row.id and c.author_id=v_row.author_id;
    v_count:=v_count+1;
  end loop;
  -- Existing lease-based R2 cleanup remains responsible for physical deletes.
  -- The existing one-hour retired-row grace and retries apply AFTER expiry.
  return jsonb_build_object('ok',true,'expired_characters',v_count,'retired_images',v_retired);
end;
$expire$;
revoke all on function public.author_character_trash_expire_v1(integer) from public,anon,authenticated;
grant execute on function public.author_character_trash_expire_v1(integer) to service_role;
commit;
