-- Catalog-only tests. Does not execute a write or change policy.
WITH routines AS (
 SELECT label,to_regprocedure(signature) AS oid FROM (VALUES
 ('IDENTITY_RPC','public.shadow_referral_identity_server_v1(uuid,text,text,boolean)'),
 ('PAYMENT_RPC','public.shadow_referral_reader_payment_server_v1(uuid,text,uuid,numeric,uuid)'),
 ('TRANSFER_RPC','public.shadow_referral_transfer_server_v1(uuid,uuid,numeric)')) v(label,signature)
), checks AS (
 SELECT label||'_EXISTS' AS test,oid IS NOT NULL AS ok FROM routines
 UNION ALL SELECT label||'_SECURITY_DEFINER',coalesce((SELECT prosecdef FROM pg_proc WHERE pg_proc.oid=r.oid),false) FROM routines r
 UNION ALL SELECT label||'_SERVICE_ROLE_ONLY',CASE WHEN oid IS NULL THEN false ELSE has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') END FROM routines
 UNION ALL SELECT 'POLICY_DISABLED',coalesce((SELECT NOT enabled FROM public.shadow_referral_policy_v1 WHERE id=1),false)
 UNION ALL SELECT 'CANONICAL_RATE_COLUMN',EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='author_revenue_settings' AND column_name='diamond_to_usd_rate')
 UNION ALL SELECT 'CANONICAL_IDENTITY_COLUMNS',count(*)=3 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name IN ('id','is_active','is_email_verified')
)
SELECT test,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END status FROM checks
UNION ALL SELECT 'AUTHENTICATED_HTTP / MUTATION_ROLLBACK / REPLAY','MANUAL_REQUIRED'
UNION ALL SELECT 'VERIFIED_QR / RISK / BANK_CONFIRM / RATE_CHANGE','MANUAL_REQUIRED' ORDER BY 1;
