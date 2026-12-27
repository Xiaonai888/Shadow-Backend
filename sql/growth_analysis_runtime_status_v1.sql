-- Read-only, bounded, no tokens, advice, or personal data.
SELECT run_day,status,started_at,finished_at FROM public.shadow_growth_job_checkpoint ORDER BY run_day DESC LIMIT 7;
SELECT target_day,status,source,attempted_at,finished_at FROM public.shadow_growth_ai_reports ORDER BY target_day DESC LIMIT 7;
