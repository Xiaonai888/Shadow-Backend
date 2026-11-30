CREATE INDEX CONCURRENTLY IF NOT EXISTS
shadow_cron_job_start_run_idx
ON cron.job_run_details
(jobid, start_time DESC, runid DESC);
