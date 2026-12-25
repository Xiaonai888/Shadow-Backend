SELECT to_regprocedure('public.binance_bot_demo_limit_budget_check(uuid,numeric,numeric,numeric)') IS NOT NULL AS budget_ready,
 to_regprocedure('public.binance_bot_demo_limit_preflight(uuid,text,text,numeric,numeric,numeric)') IS NOT NULL AS preflight_ready;
