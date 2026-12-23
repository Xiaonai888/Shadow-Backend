begin;

create or replace function public.shadow_distribution_cleanup_jobs()
returns void
language sql
security invoker
set search_path = ''
as $$
  delete from public.story_distribution_job_runs
  where event_date <
    (now() at time zone 'Asia/Phnom_Penh')::date - 29
    and lease_until < now();
$$;

revoke all on function
public.shadow_distribution_cleanup_jobs()
from public, anon, authenticated;

grant execute on function
public.shadow_distribution_cleanup_jobs()
to service_role;

commit;
