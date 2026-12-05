-- Additive, run after migrations 01-10. Manual admin diagnostics only.
-- Counts reflect DB references/queue acknowledgements, NOT actual R2 objects or billing.
begin;
create or replace function public.admin_character_pipeline_status_v1()
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
with queue as (
 select count(*) as tracked_shards,
 count(*) filter(where revision>published_revision) as pending_shards,
 count(*) filter(where revision>published_revision and lease_until>now()) as leased_shards,
 count(*) filter(where revision>published_revision and attempts>0) as retry_shards,
 count(*) filter(where revision>published_revision and retry_after<=now() and (lease_until is null or lease_until<=now())) as due_shards,
 min(changed_at) filter(where revision>published_revision) as oldest_pending_change_at,
 max(changed_at) as last_queue_change_at
 from public.author_character_seo_dirty_shards
), media as (
 select count(*) filter(where state in ('attached','staged') and url like 'https://character-media.invalid/author-characters/%') as private_active_refs,
 count(*) filter(where state in ('attached','staged') and url not like 'https://character-media.invalid/author-characters/%') as legacy_active_refs,
 coalesce(sum(bytes) filter(where state in ('attached','staged') and url not like 'https://character-media.invalid/author-characters/%'),0) as legacy_active_bytes,
 count(*) filter(where state='retired') as retired_refs,
 count(*) filter(where (state='staged' and created_at<now()-interval '24 hours') or (state='retired' and coalesce(retired_at,created_at)<now()-interval '1 hour' and coalesce(cleanup_after,'-infinity'::timestamptz)<=now())) as cleanup_due_refs
 from public.author_character_media
)
select jsonb_build_object('ok',true,'checked_at',now(),'seo',to_jsonb(queue),'media',to_jsonb(media)) from queue cross join media;
$$;
revoke all on function public.admin_character_pipeline_status_v1() from public,anon,authenticated;
grant execute on function public.admin_character_pipeline_status_v1() to service_role;
commit;
