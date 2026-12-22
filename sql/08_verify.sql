SELECT jobname,schedule,active,command FROM cron.job WHERE jobname='episode_view_integrity_receipts_daily_v1';
SELECT report_day,checked_at,report FROM public.episode_view_integrity_daily_reports ORDER BY report_day DESC LIMIT 1;
