-- After migration 09. Notify only the trusted publisher; no HTTP or R2 calls in SQL.
begin;
do $$
begin
 if not exists(select 1 from pg_publication where pubname='supabase_realtime') then
   raise exception 'Missing supabase_realtime publication';
 end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='author_character_seo_dirty_shards') then
   alter publication supabase_realtime add table public.author_character_seo_dirty_shards;
 end if;
end $$;
-- Schedule retry precisely, including expired leases after a worker crash.
-- NULL means idle: no periodic refresh of actual SEO content is needed.
create or replace function public.author_character_seo_next_due_v1()
returns timestamptz language sql stable security invoker set search_path=public,pg_temp as $$
 select min(greatest(retry_after,coalesce(lease_until,retry_after)))
 from public.author_character_seo_dirty_shards where revision>published_revision;
$$;
revoke all on function public.author_character_seo_next_due_v1() from public,anon,authenticated;
grant execute on function public.author_character_seo_next_due_v1() to service_role;
commit;
