-- Read-only catalog. No payment or bank QR data is selected.
-- Review source for hardcoded secret values before sharing. Identify payment
-- profile lookup, payout rate, authorization, reservation and settlement APIs.
WITH funcs AS (
 SELECT p.oid,n.nspname,p.proname,p.prosrc,p.prosecdef,
 pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prokind='f' AND p.proname !~* '^shadow_referral_'
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid='pg_catalog.pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
), matches AS (
 SELECT f.* FROM funcs f WHERE f.proname ~* '(payout|withdraw|payment_method|bank_qr|exchange_rate|conversion_rate|diamond_to_usd|passkey|payment_confirm|settlement)'
 OR f.prosrc ~* '(author_payouts|withdrawal_requests|payment_method_snapshot|diamonds_per_usd|usd_per_diamond)'
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid WHERE t.tgfoid=f.oid AND NOT t.tgisinternal AND c.relname !~* '^shadow_referral_' AND c.relname ~* '(payout|withdraw|payment_method)')
)
SELECT nspname||'.'||proname||'('||args||')' AS signature,
 pg_catalog.pg_get_function_result(oid) AS returns,prosecdef AS security_definer,
 pg_catalog.has_function_privilege('service_role',oid,'EXECUTE') AS service_role_execute,
 pg_catalog.pg_get_functiondef(oid) AS definition
FROM matches ORDER BY signature;
