-- Run as database owner. No credentials, balances, or writes returned.
SELECT public.binance_bot_demo_attestation_diagnostics(
 (SELECT account_id FROM public.binance_bot_active_account WHERE singleton=true)
) AS diagnostic;
