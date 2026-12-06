-- Apply ONLY after 01-10 checks pass and owner approves activation in staging.
-- Installs capture triggers only. Does not scan stories, run jobs, or enable reads.
-- All eight triggers belong exclusively to Shadow SEO. Rollback: drop these eight
-- named triggers, not existing content-version or application triggers.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
do $$
begin
  if not exists(select 1 from shadow_seo.catalog_state where singleton and not ready)
     or not exists(select 1 from shadow_seo.reconcile_state where singleton and phase='idle') then
    raise exception 'SEO_CAPTURE_REQUIRES_INACTIVE_CATALOG';
  end if;
end $$;

-- No UPDATE trigger on views, likes, counts, content, descriptions or updated_at.
create trigger shadow_seo_story_insert_delete_v1 after insert or delete on public.stories
for each row execute function shadow_seo.capture_story_change();
create trigger shadow_seo_story_update_v1 after update of id,title,story_language,status,deleted_at,
  admin_visibility_status,ranking_visibility_status,is_adult,is_shadow_exclusive,exclusive_status,author_id,user_id on public.stories
for each row execute function shadow_seo.capture_story_change();
create trigger shadow_seo_episode_insert_delete_v1 after insert or delete on public.episodes
for each row execute function shadow_seo.capture_episode_change();
create trigger shadow_seo_episode_update_v1 after update of story_id,status,deleted_at,first_published_at on public.episodes
for each row execute function shadow_seo.capture_episode_change();
create trigger shadow_seo_author_insert_delete_v1 after insert or delete on public.author_pages
for each row execute function shadow_seo.capture_owner_change();
create trigger shadow_seo_author_update_v1 after update of id,status,admin_status,user_id on public.author_pages
for each row execute function shadow_seo.capture_owner_change();
create trigger shadow_seo_user_insert_delete_v1 after insert or delete on public.users
for each row execute function shadow_seo.capture_owner_change();
create trigger shadow_seo_user_update_v1 after update of id,is_active on public.users
for each row execute function shadow_seo.capture_owner_change();
commit;
