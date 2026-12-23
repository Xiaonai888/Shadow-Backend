begin;
select cron.schedule('shadow-distribution-daily-snapshot','30 20 * * *', $job$ select public.shadow_distribution_snapshot_daily(); $job$);
commit;
