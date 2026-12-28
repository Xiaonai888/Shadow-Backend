begin;
alter table public.shadow_growth_daily_snapshots add column if not exists content_traffic jsonb;
alter table public.shadow_growth_daily_snapshots drop constraint if exists growth_content_traffic_size;
alter table public.shadow_growth_daily_snapshots add constraint growth_content_traffic_size check (content_traffic is null or (jsonb_typeof(content_traffic) = 'object' and pg_column_size(content_traffic) <= 2048));
commit;
