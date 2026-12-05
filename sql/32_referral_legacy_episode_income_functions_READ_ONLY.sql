-- Read-only catalog. Review source for hardcoded secret values before sharing.
-- Identify canonical unlock, discount, author/platform allocation and refund paths.
-- Include trigger functions even if their names do not mention unlock/income.
WITH funcs AS (
 SELECT p.oid,n.nspname,p.proname,p.prosrc,p.prosecdef,
 pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prokind='f' AND p.proname !~* '^shadow_referral_'
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid='pg_catalog.pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
), matches AS (
 SELECT f.* FROM funcs f WHERE f.proname ~* '(unlock|episode|chapter|sale|earning|income|commission|revenue|refund|discount|promotion|share|payout_balance)'
 OR f.prosrc ~* '(author_share|author_income|author_earning|platform_share|episode_unlock|unlock_episode|paid_diamonds|actual_paid|commission|refund)'
 OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid WHERE t.tgfoid=f.oid AND NOT t.tgisinternal AND c.relname !~* '^shadow_referral_' AND c.relname ~* '(unlock|episode|sale|earning|income|refund)')
)
SELECT nspname||'.'||proname||'('||args||')' AS signature,
 pg_catalog.pg_get_function_result(oid) AS returns,prosecdef AS security_definer,
 pg_catalog.pg_get_functiondef(oid) AS definition
FROM matches ORDER BY signature;
