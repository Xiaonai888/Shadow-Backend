-- Catalog source only, not execution. Review output for any hardcoded secrets
-- and redact secret values before sharing CSV. No customer rows are queried.
-- Goal: identify canonical credit functions, transaction/idempotency conventions,
-- and provenance for diamonds, coins and vouchers. Overloads are distinct.
WITH funcs AS (
 SELECT p.oid,n.nspname,p.proname,p.prosecdef,p.proconfig,p.prosrc,
 pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prokind='f' AND p.proname !~* '^shadow_referral_'
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid='pg_catalog.pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
), matches AS (
 SELECT * FROM funcs WHERE proname ~* '(wallet|diamond|coin|voucher|balance|credit|reward|top.?up|ledger)'
 OR prosrc ~* '((insert[[:space:]]+into|update)[[:space:]]+([[:alnum:]_]+\.)?[[:alnum:]_]*(wallet|diamond|coin|voucher|balance|reward|ledger)[[:alnum:]_]*)'
)
SELECT nspname||'.'||proname||'('||args||')' AS signature,
 pg_catalog.pg_get_function_result(oid) AS returns,prosecdef AS security_definer,
 array_to_string(proconfig,'; ') AS function_settings,
 pg_catalog.has_function_privilege('anon',oid,'EXECUTE') AS anon_execute,
 pg_catalog.has_function_privilege('authenticated',oid,'EXECUTE') AS authenticated_execute,
 pg_catalog.has_function_privilege('service_role',oid,'EXECUTE') AS service_role_execute,
 pg_catalog.pg_get_functiondef(oid) AS definition
FROM matches ORDER BY signature;
