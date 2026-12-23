begin;
create or replace function public.shadow_distribution_cleanup()
returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 delete from public.story_distribution_exposure_events e where e.ctid in (
 select x.ctid from public.story_distribution_exposure_events x
 where x.event_date < (now() at time zone 'Asia/Phnom_Penh')::date - 29
 order by x.event_date limit 5000 for update skip locked);
 get diagnostics n = row_count;
 return n;
end; $$;
revoke all on function public.shadow_distribution_cleanup() from public,anon,authenticated;
grant execute on function public.shadow_distribution_cleanup() to service_role;
commit;
