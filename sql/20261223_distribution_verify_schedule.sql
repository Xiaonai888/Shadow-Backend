-- Requires pg_cron installed. Read only; latest 10 executions.
select jobid, jobname, schedule, active from cron.job where jobname='shadow-distribution-cleanup';
select d.jobid,d.status,d.start_time,d.end_time,d.return_message from cron.job_run_details d join cron.job j on j.jobid=d.jobid where j.jobname='shadow-distribution-cleanup' order by d.start_time desc limit 10;
