begin;

create extension if not exists pg_cron;

do $$
declare
  existing_job record;
begin
  for existing_job in
    select jobid
    from cron.job
    where jobname = 'shadow-distribution-cleanup'
  loop
    perform cron.unschedule(existing_job.jobid);
  end loop;
end;
$$;

select cron.schedule(
  'shadow-distribution-cleanup',
  '0 20 * * *',
  $job$
    select public.shadow_distribution_cleanup();
  $job$
);

commit;
