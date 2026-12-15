-- READ ONLY. Verify installation of 03-08. Does not call either write RPC.
WITH expected(name,signature) AS (VALUES
 ('claim','public.shadow_referral_welcome_gift_claim_v1(uuid,uuid)'),
 ('issue','public.shadow_referral_welcome_gift_issue_v1(uuid,integer)'),
 ('bind','public.shadow_referral_bind_welcome_gift_v1(uuid,text,boolean)'),
 ('counts','public.shadow_reader_mail_counts_v2(uuid,timestamptz,timestamptz)')
), routines AS (SELECT name,to_regprocedure(signature) AS oid FROM expected)
SELECT name, oid IS NOT NULL AS installed,
  COALESCE(has_function_privilege('service_role',oid,'EXECUTE'),false) AS service_role_execute,
  COALESCE(has_function_privilege('anon',oid,'EXECUTE'),false) AS anon_execute,
  COALESCE(has_function_privilege('authenticated',oid,'EXECUTE'),false) AS authenticated_execute
FROM routines ORDER BY name;
