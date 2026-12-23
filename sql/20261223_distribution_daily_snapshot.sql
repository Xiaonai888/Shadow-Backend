begin;
create table if not exists public.story_distribution_daily_snapshots (
 event_date date primary key,
 report jsonb not null check (jsonb_typeof(report)='array'),
 created_at timestamptz not null default now()
);
alter table public.story_distribution_daily_snapshots enable row level security;
revoke all on public.story_distribution_daily_snapshots from public, anon, authenticated;
grant select,insert,update,delete on public.story_distribution_daily_snapshots to service_role;
create or replace function public.shadow_distribution_snapshot_daily()
returns void language plpgsql security invoker set search_path='' as $$
declare d date := (now() at time zone 'Asia/Phnom_Penh')::date - 1;
begin
 if not exists(select 1 from public.story_distribution_daily_snapshots where event_date=d) then
 insert into public.story_distribution_daily_snapshots(event_date,report)
 select d,coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
 from public.shadow_distribution_daily_report(d) r
 on conflict(event_date) do nothing;
 end if;
 delete from public.story_distribution_daily_snapshots where event_date < d-29;
end;
$$;
revoke all on function public.shadow_distribution_snapshot_daily() from public,anon,authenticated;
grant execute on function public.shadow_distribution_snapshot_daily() to service_role;
commit;
