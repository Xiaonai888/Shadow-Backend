-- Prepared trigger FUNCTIONS only. Deliberately do NOT CREATE TRIGGER here.
-- Before attachment, verify actual mutation paths, permissions and performance.
begin;
create or replace function shadow_seo.capture_story_change()
returns trigger language plpgsql security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
begin
  if tg_op='DELETE' then
    perform shadow_seo.enqueue_dirty('story',old.id,true);
  elsif tg_op='INSERT' then
    if new.status='published' and new.deleted_at is null then
      perform shadow_seo.enqueue_dirty('story',new.id,false);
    end if;
  else
    if new.id is distinct from old.id then
      perform shadow_seo.enqueue_dirty('story',old.id,true);
      perform shadow_seo.enqueue_dirty('story',new.id,true);
    elsif (new.title,new.story_language,new.status,new.deleted_at,new.admin_visibility_status,
      new.ranking_visibility_status,new.is_adult,new.is_shadow_exclusive,new.exclusive_status,new.author_id,new.user_id)
      is distinct from
      (old.title,old.story_language,old.status,old.deleted_at,old.admin_visibility_status,
      old.ranking_visibility_status,old.is_adult,old.is_shadow_exclusive,old.exclusive_status,old.author_id,old.user_id) then
      -- Visibility/owner changes are urgent. Title and language alone can wait.
      perform shadow_seo.enqueue_dirty('story',new.id,
        (new.status,new.deleted_at,new.admin_visibility_status,new.ranking_visibility_status,
         new.is_adult,new.is_shadow_exclusive,new.exclusive_status,new.author_id,new.user_id)
        is distinct from
        (old.status,old.deleted_at,old.admin_visibility_status,old.ranking_visibility_status,
         old.is_adult,old.is_shadow_exclusive,old.exclusive_status,old.author_id,old.user_id));
    end if;
  end if;
  return null;
end $$;

create or replace function shadow_seo.capture_episode_change()
returns trigger language plpgsql security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare
  v_old_visible boolean := false;
  v_new_visible boolean := false;
  v_old_id uuid;
  v_new_id uuid;
begin
  if tg_op <> 'INSERT' then
    v_old_id:=old.story_id;
    v_old_visible:=coalesce(old.status='published' and old.deleted_at is null
      and (old.first_published_at is null or old.first_published_at<=now()),false);
  end if;
  if tg_op <> 'DELETE' then
    v_new_id:=new.story_id;
    v_new_visible:=coalesce(new.status='published' and new.deleted_at is null
      and (new.first_published_at is null or new.first_published_at<=now()),false);
  end if;
  if v_old_id is not distinct from v_new_id and v_old_visible=v_new_visible then return null; end if;
  -- On removal, always enqueue: concurrent deletion of the last two episodes
  -- must not be missed by an EXISTS check on remaining episodes.
  if v_old_visible then
    perform shadow_seo.enqueue_dirty('story',v_old_id,true);
  end if;
  -- Routine new episodes on an already catalogued story do not change the SEO
  -- projection. A first visible episode can make an absent title eligible.
  -- A concurrent removal or time-only scheduled publish is reconciled by a
  -- later bounded reconciliation; no full scan is done here.
  if v_new_visible and v_new_id is not null and not exists(
    select 1 from shadow_seo.catalog where id=v_new_id
  ) then
    perform shadow_seo.enqueue_dirty('story',v_new_id,false);
  end if;
  return null;
end $$;

create or replace function shadow_seo.capture_owner_change()
returns trigger language plpgsql security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare v_kind text;
begin
  if tg_table_schema<>'public' then raise exception 'SEO_INVALID_TRIGGER'; end if;
  if tg_table_name='author_pages' then
    v_kind:='author';
    if tg_op='UPDATE' then
      if (new.id,new.status,new.admin_status,new.user_id) is not distinct from
         (old.id,old.status,old.admin_status,old.user_id) then return null; end if;
    end if;
  elsif tg_table_name='users' then
    v_kind:='user';
    if tg_op='UPDATE' then
      if (new.id,new.is_active) is not distinct from (old.id,old.is_active) then return null; end if;
    end if;
  else raise exception 'SEO_INVALID_TRIGGER';
  end if;
  -- No fan-out inside the account mutation. The worker pages the affected IDs.
  if tg_op<>'INSERT' then perform shadow_seo.enqueue_dirty(v_kind,old.id,true); end if;
  if tg_op<>'DELETE' then
    if tg_op='INSERT' then perform shadow_seo.enqueue_dirty(v_kind,new.id,true);
    elsif new.id is distinct from old.id then perform shadow_seo.enqueue_dirty(v_kind,new.id,true);
    end if;
  end if;
  return null;
end $$;
revoke all on function shadow_seo.capture_story_change() from public,anon,authenticated,service_role;
revoke all on function shadow_seo.capture_episode_change() from public,anon,authenticated,service_role;
revoke all on function shadow_seo.capture_owner_change() from public,anon,authenticated,service_role;
commit;
