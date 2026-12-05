-- Dormant on first installation. Enable ONLY at reviewed staging cutover.
-- All existing balance decreases consume the verified lower bound first.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_paid_funding_debit_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
  RAISE EXCEPTION 'REFERRAL_WALLET_ID_CHANGED';
 END IF;
 UPDATE public.shadow_referral_paid_funding_v1
 SET verified_remaining=greatest(0,least(NEW.diamond_balance,verified_remaining-(OLD.diamond_balance-NEW.diamond_balance))),updated_at=clock_timestamp()
 WHERE user_id=OLD.user_id AND verified_remaining>0;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_paid_funding_debit_v1() FROM PUBLIC,anon,authenticated,service_role;
-- Do not silently reset an existing live trigger when rerunning a migration.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.user_wallets'::regclass AND tgname='trg_shadow_referral_paid_funding_debit_v1') THEN
  CREATE TRIGGER trg_shadow_referral_paid_funding_debit_v1 AFTER UPDATE OF diamond_balance ON public.user_wallets
  FOR EACH ROW WHEN (OLD.diamond_balance > NEW.diamond_balance)
  EXECUTE FUNCTION public.shadow_referral_paid_funding_debit_v1();
  ALTER TABLE public.user_wallets DISABLE TRIGGER trg_shadow_referral_paid_funding_debit_v1;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_require_funding_tracking_v1()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.user_wallets'::regclass
  AND tgname='trg_shadow_referral_paid_funding_debit_v1' AND tgenabled IN ('O','A')
  AND tgfoid='public.shadow_referral_paid_funding_debit_v1()'::regprocedure) THEN
  RAISE EXCEPTION 'REFERRAL_FUNDING_NOT_READY';
 END IF;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_require_funding_tracking_v1() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
