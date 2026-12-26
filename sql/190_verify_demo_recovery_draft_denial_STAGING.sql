BEGIN;
SELECT public.binance_bot_demo_recovery_draft_save(NULL,NULL,NULL) IS FALSE AS null_denied,
 public.binance_bot_demo_recovery_draft_save(NULL,'invalid','{}'::jsonb) IS FALSE AS invalid_denied,
 public.binance_bot_demo_recovery_draft_read(NULL,NULL) IS NULL AS read_denied;
ROLLBACK;
