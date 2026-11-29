WITH functions(signature) AS (
  VALUES ('public.social_tiktok_post_enqueue_v14(text,jsonb)'),
         ('public.social_tiktok_post_claim_v14(text)'),
         ('public.social_tiktok_post_finish_v14(text,uuid,uuid,text,text,text,text,text,text,integer)'),
         ('public.social_tiktok_post_history_v14(text,text,text,text,integer,integer)')
), resolved AS (
  SELECT signature,to_regprocedure(signature) AS oid FROM functions
), checks AS (
  SELECT 'queue table exists' AS test,to_regclass('public.social_tiktok_post_jobs') IS NOT NULL AS passed
  UNION ALL SELECT 'queue row level security',coalesce((SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.social_tiktok_post_jobs')),false)
  UNION ALL SELECT 'queue restricted to backend',coalesce(NOT has_table_privilege('anon',to_regclass('public.social_tiktok_post_jobs'),'SELECT') AND NOT has_table_privilege('authenticated',to_regclass('public.social_tiktok_post_jobs'),'SELECT') AND has_table_privilege('service_role',to_regclass('public.social_tiktok_post_jobs'),'SELECT,INSERT,UPDATE,DELETE'),false)
  UNION ALL SELECT signature||' exists',oid IS NOT NULL FROM resolved
  UNION ALL SELECT signature||' service role only',coalesce(has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE'),false) FROM resolved
  UNION ALL SELECT 'due index',to_regclass('public.social_tiktok_post_due_v14_idx') IS NOT NULL
  UNION ALL SELECT 'lease index',to_regclass('public.social_tiktok_post_lease_v14_idx') IS NOT NULL
  UNION ALL SELECT 'unique provider publish id index',coalesce((SELECT indisunique FROM pg_index WHERE indexrelid=to_regclass('public.social_tiktok_post_provider_id_v14_idx')),false)
  UNION ALL SELECT 'duplicate index',to_regclass('public.social_tiktok_post_duplicate_v14_idx') IS NOT NULL
  UNION ALL SELECT 'history index',to_regclass('public.social_tiktok_post_history_v14_idx') IS NOT NULL
  UNION ALL SELECT 'no credential columns',NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='social_tiktok_post_jobs' AND column_name ~ '(token|cipher|secret)')
)
SELECT test,CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY test;
