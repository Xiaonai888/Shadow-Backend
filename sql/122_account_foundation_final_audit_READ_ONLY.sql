-- Batch 122. READ-ONLY audit: safe for staging; does NOT create accounts,
-- invoke Binance, modify trades, change RLS, or enable demo execution.
-- All PASS columns should be true. Functional concurrency and real Testnet
-- connection must still be verified separately in isolated staging.
WITH account_counts AS (
  SELECT count(*)::integer AS n FROM public.binance_bot_accounts
), selected AS (
  SELECT account_id FROM public.binance_bot_active_account WHERE singleton=true
), account_guard AS (
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid='public.binance_bot_accounts'::pg_catalog.regclass
      AND tgname='binance_guard_change' AND tgenabled IN ('O','A')
  ) AS enabled
), active_guard AS (
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid='public.binance_bot_active_account'::pg_catalog.regclass
      AND tgname='binance_guard_change' AND tgenabled IN ('O','A')
  ) AS enabled
)
SELECT
  (SELECT n <= 10 FROM account_counts) AS account_limit_preserved,
  (SELECT count(*) <= 1 FROM selected) AS single_active_row,
  NOT EXISTS (
    SELECT 1 FROM selected s LEFT JOIN public.binance_bot_accounts a ON a.id=s.account_id
    WHERE s.account_id IS NOT NULL AND (a.id IS NULL OR a.connected IS NOT TRUE OR a.credentials IS NULL)
  ) AS active_account_valid,
  (SELECT enabled FROM account_guard) AS account_change_guard_present,
  (SELECT enabled FROM active_guard) AS active_switch_guard_present,
  to_regprocedure('public.binance_bot_add_account(uuid,text,text)') IS NOT NULL AS atomic_add_rpc_present,
  to_regprocedure('public.binance_bot_select_account(uuid)') IS NOT NULL AS select_rpc_present,
  NOT has_function_privilege('anon','public.binance_bot_add_account(uuid,text,text)','EXECUTE') AS anon_add_denied,
  NOT has_function_privilege('authenticated','public.binance_bot_add_account(uuid,text,text)','EXECUTE') AS authenticated_add_denied,
  has_function_privilege('service_role','public.binance_bot_add_account(uuid,text,text)','EXECUTE') AS service_role_add_allowed;
