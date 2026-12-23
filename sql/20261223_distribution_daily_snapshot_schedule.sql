begin;
select cron.schedule('shadow-distribution-daily-snapshot','30 20 * * *',$job$ select public.shadow_distribution_snapshot_daily(); select public.shadow_distribution_cleanup_jobs(); $job$);
commit;
