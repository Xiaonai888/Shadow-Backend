WITH role_counts AS (
  SELECT role::text AS stored_role,status::text AS stored_status,count(*) AS accounts
  FROM public.admin_users GROUP BY role,status
), owner_account AS (
 SELECT id FROM public.admin_users WHERE lower(trim(role::text))='owner' AND lower(trim(COALESCE(status::text,'active')))='active' ORDER BY id LIMIT 1
), checks AS (
  SELECT '01_ACCOUNT_ROLES' AS section,COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY stored_role,stored_status) FROM role_counts r),'[]'::jsonb) AS result
  UNION ALL SELECT '02_OWNER_ACCESS',jsonb_build_object(
    'exact_active_owners',(SELECT count(*) FROM public.admin_users WHERE role='owner' AND COALESCE(status,'active')='active'),
    'normalized_active_owners',(SELECT count(*) FROM public.admin_users WHERE lower(trim(role::text))='owner' AND lower(trim(COALESCE(status::text,'active')))='active'),
    'active_admins',(SELECT count(*) FROM public.admin_users WHERE lower(trim(role::text))='admin' AND lower(trim(COALESCE(status::text,'active')))='active'))
  UNION ALL SELECT '03_WATCHDOG_INBOX',jsonb_build_object(
    'receipts_installed',to_regclass('public.story_publish_watchdog_receipts_v1') IS NOT NULL,
    'receipts_rls',COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.story_publish_watchdog_receipts_v1')),false),
    'inbox_includes_watchdog',pg_get_functiondef('public.get_story_publish_admin_messages_v1(text,integer,boolean)'::regprocedure) ILIKE '%publish_watchdog_incident%',
    'read_includes_watchdog',pg_get_functiondef('public.mark_story_publish_admin_message_read_v1(text,uuid)'::regprocedure) ILIKE '%story_publish_watchdog_receipts_v1%',
    'open_incidents',(SELECT count(*) FROM public.story_publish_watchdog_incidents_v1 WHERE resolved_at IS NULL))
  UNION ALL SELECT '04_OWNER_INBOX',COALESCE((SELECT jsonb_build_object('tested',true,'messages',jsonb_array_length(r.data->'messages'),'unread_count',r.data->'unread_count') FROM owner_account a CROSS JOIN LATERAL (SELECT public.get_story_publish_admin_messages_v1(a.id::text,1,false) AS data) r),jsonb_build_object('tested',false,'reason','NO_ACTIVE_OWNER'))
)
SELECT section,result FROM checks ORDER BY section;
