SELECT public.binance_bot_demo_limit_budget_check(NULL,1,1,1) IS FALSE AS missing_account_denied,
 public.binance_bot_demo_limit_budget_check(NULL,1,2,1) IS FALSE AS underfunded_denied,
 public.binance_bot_demo_limit_preflight(NULL,'invalid','BTCUSDT',1,1,1) = '{"budgetPassed":false,"executionAllowed":false,"reservationCreated":false}'::jsonb AS invalid_scope_denied;
