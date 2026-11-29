WITH owners AS (
  SELECT id::text AS admin_id FROM public.admin_users
  WHERE lower(trim(role::text))='owner' AND lower(trim(COALESCE(status::text,'active')))='active'
), inbox AS (
  SELECT public.get_story_publish_admin_messages_v1(admin_id,1,false) AS data FROM owners
), sample AS (
  SELECT trace_id FROM public.story_publish_attempt_diagnostics_v1 ORDER BY recorded_at DESC LIMIT 1
), detail AS (
  SELECT public.get_story_publish_diagnostics_detail_v1(trace_id) AS data FROM sample
), report AS (
  SELECT public.get_story_publish_diagnostics_report_v1((now() AT TIME ZONE 'Asia/Phnom_Penh')::date,(now() AT TIME ZONE 'Asia/Phnom_Penh')::date,NULL,1) AS data
)
SELECT '01_FUNCTIONS' AS section,jsonb_build_object(
  'inbox_identity',pg_get_functiondef('public.get_story_publish_admin_messages_v1(text,integer,boolean)'::regprocedure) ILIKE '%author_name%',
  'report_identity',pg_get_functiondef('public.get_story_publish_diagnostics_report_v1(date,date,text,integer)'::regprocedure) ILIKE '%author_name%',
  'detail_identity',pg_get_functiondef('public.get_story_publish_diagnostics_detail_v1(uuid)'::regprocedure) ILIKE '%author_name%',
  'watchdog_preserved',pg_get_functiondef('public.get_story_publish_admin_messages_v1(text,integer,boolean)'::regprocedure) ILIKE '%publish_watchdog_incident%',
  'owner_condition_preserved',pg_get_functiondef('public.get_story_publish_admin_messages_v1(text,integer,boolean)'::regprocedure) ILIKE '%lower(trim(role::text))%') AS result
UNION ALL SELECT '02_OWNER_INBOX',jsonb_build_object('owners',(SELECT count(*) FROM owners),'valid_responses',count(*) FILTER(WHERE jsonb_typeof(data->'messages')='array'),'episode_messages_missing_identity_keys',(SELECT count(*) FROM inbox i CROSS JOIN LATERAL jsonb_array_elements(i.data->'messages') m WHERE m->>'type'='publish_recovery_failed' AND NOT (m ?& ARRAY['author_name','author_username','story_title','episode_title','author_id']))) FROM inbox
UNION ALL SELECT '03_REPORT',jsonb_build_object('valid_response',jsonb_typeof(data->'attempts')='array','rows',jsonb_array_length(data->'attempts'),'missing_identity_keys',(SELECT count(*) FROM jsonb_array_elements(data->'attempts') m WHERE NOT (m ?& ARRAY['author_name','author_username','story_title','episode_title','author_id']))) FROM report
UNION ALL SELECT '04_DETAIL',COALESCE((SELECT jsonb_build_object('tested',true,'identity_keys',(data->'selected_attempt') ?& ARRAY['author_name','author_username','story_title','episode_title','author_id']) FROM detail),jsonb_build_object('tested',false,'reason','NO_RECORDED_ATTEMPTS'))
UNION ALL SELECT '05_SECURITY',jsonb_build_object('unauthorized_rpc_grants',(SELECT count(*) FROM unnest(ARRAY['public.get_story_publish_admin_messages_v1(text,integer,boolean)','public.get_story_publish_diagnostics_report_v1(date,date,text,integer)','public.get_story_publish_diagnostics_detail_v1(uuid)']) AS f(signature) WHERE has_function_privilege('anon',f.signature,'EXECUTE') OR has_function_privilege('authenticated',f.signature,'EXECUTE')))
ORDER BY section;
