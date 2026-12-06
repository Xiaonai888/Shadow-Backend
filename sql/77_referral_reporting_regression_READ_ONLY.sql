-- Read-only, bounded to 7 days and a single page. Run after SQL 76.
-- Compare old vs new on real data before commission cutover. No synthetic writes.
WITH bounds AS (
 SELECT now()-interval '7 days' AS f,now() AS t
), reports AS MATERIALIZED (
 SELECT public.get_admin_income_summary_aggregates(f,t) old_total,
 public.get_admin_income_summary_aggregates_referral_v2(f,t) new_total,
 public.get_admin_episode_income_summary_v1(f,t) old_episode,
 public.get_admin_episode_income_summary_referral_v2(f,t) new_episode,
 public.get_admin_episode_sales_page_v1(f,t,'','all','latest_desc',1,20) old_page,
 public.get_admin_episode_sales_page_referral_v2(f,t,'','all','latest_desc',1,20) new_page
 FROM bounds
), perms(signature) AS (VALUES
 ('public.get_admin_episode_income_summary_referral_v2(timestamptz,timestamptz)'),
 ('public.get_admin_income_summary_aggregates_referral_v2(timestamptz,timestamptz)'),
 ('public.get_admin_episode_sales_page_referral_v2(timestamptz,timestamptz,text,text,text,integer,integer)')
), checks AS (
 SELECT 'RPC ACL: '||signature AS test,CASE WHEN has_function_privilege('service_role',signature,'EXECUTE') AND NOT has_function_privilege('anon',signature,'EXECUTE') AND NOT has_function_privilege('authenticated',signature,'EXECUTE') THEN 'PASS' ELSE 'FAIL' END status FROM perms
 UNION ALL SELECT 'Unchanged non-episode totals',CASE WHEN old_total-'episode'=new_total-'episode' THEN 'PASS' ELSE 'FAIL' END FROM reports
 UNION ALL SELECT 'Legacy episode aggregate compatibility',CASE WHEN NOT (new_total->'episode' ? 'referral_income_usd') THEN 'FAIL' WHEN coalesce((new_total->'episode'->>'referral_income_usd')::numeric,0)<>0 THEN 'MANUAL_REQUIRED' WHEN old_total->'episode'=(new_total->'episode')-'referral_income_usd' THEN 'PASS' ELSE 'FAIL' END FROM reports
 UNION ALL SELECT 'Legacy episode summary compatibility',CASE WHEN NOT (new_episode ? 'referral_income_usd') THEN 'FAIL' WHEN coalesce((new_episode->>'referral_income_usd')::numeric,0)<>0 THEN 'MANUAL_REQUIRED' WHEN old_episode=new_episode-'referral_income_usd' THEN 'PASS' ELSE 'FAIL' END FROM reports
 UNION ALL SELECT 'Page pagination unchanged',CASE WHEN old_page->'pagination'=new_page->'pagination' THEN 'PASS' ELSE 'FAIL' END FROM reports
 UNION ALL SELECT 'Page rows unchanged apart from referral fields',CASE WHEN old_page->'rows'=(SELECT coalesce(jsonb_agg(j-'referral_income_usd'-'referral_diamonds' ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(new_page->'rows') WITH ORDINALITY AS a(j,ord)) THEN 'PASS' ELSE 'FAIL' END FROM reports
 UNION ALL SELECT 'Page referral fields present',CASE WHEN jsonb_array_length(new_page->'rows')=0 THEN 'MANUAL_REQUIRED' WHEN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(new_page->'rows') AS a(j) WHERE jsonb_typeof(j->'referral_diamonds') IS DISTINCT FROM 'number' OR jsonb_typeof(j->'referral_income_usd') IS DISTINCT FROM 'number') THEN 'PASS' ELSE 'FAIL' END FROM reports
 UNION ALL SELECT 'Actual service role HTTP and live commission/refund reconciliation','MANUAL_REQUIRED'
) SELECT test,status FROM checks ORDER BY test;
