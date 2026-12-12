-- Safe even when the writer has not been installed. No financial writes.
BEGIN READ ONLY;
SELECT to_regclass('public.author_income_protection_totals_v1') IS NOT NULL AS counter_exists,
       to_regclass('public.author_income_protection_context_v1') IS NOT NULL AS context_exists,
       EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=to_regclass('public.author_earnings')
         AND tgname='trg_shadow_income_protection_ledger_delta_v1' AND tgenabled IN ('O','A')) AS trigger_enabled,
       p.oid IS NOT NULL AS writer_exists,
       COALESCE(has_function_privilege('service_role',p.oid,'EXECUTE'),false) AS service_can_execute,
       COALESCE(has_function_privilege('anon',p.oid,'EXECUTE'),false) AS anon_can_execute,
       COALESCE(has_function_privilege('authenticated',p.oid,'EXECUTE'),false) AS authenticated_can_execute
FROM (SELECT to_regprocedure('public.shadow_insert_protected_author_earnings_v1(jsonb,timestamptz)')::oid AS oid) x
LEFT JOIN pg_catalog.pg_proc p ON p.oid=x.oid;
COMMIT;
