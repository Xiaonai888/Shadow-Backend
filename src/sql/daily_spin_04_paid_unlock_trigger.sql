BEGIN;
-- Execute only AFTER Batch 03 SQL 01, 02, 03 and Batch 05 revised SQL 02.
-- This trigger runs INSIDE the existing atomic paid episode purchase transaction.
-- On purchase rollback, the earned-spin event rolls back too.
CREATE OR REPLACE FUNCTION public.daily_spin_after_diamond_transaction_v1()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  paid_price text;
BEGIN
  -- Exclude coins, vouchers, gifts, free episodes, refunds and unrelated ledger rows.
  IF NEW.currency IS DISTINCT FROM 'diamond'
     OR NEW.transaction_type IS DISTINCT FROM 'unlock'
     OR NEW.user_id IS NULL OR NEW.episode_id IS NULL
     OR NEW.metadata IS NULL
     OR nullif(NEW.metadata ->> 'purchase_key', '') IS NULL
  THEN
    RETURN NEW;
  END IF;

  -- A package is a paid purchase even if its allocation to one episode is zero.
  -- Purchase RPC supplies final_price in trusted metadata for new paid requests.
  paid_price := NEW.metadata ->> 'final_price';
  IF paid_price IS NOT NULL AND paid_price ~ '^[0-9]+([.][0-9]+)?$' THEN
    IF paid_price::numeric <= 0 THEN RETURN NEW; END IF;
  ELSIF coalesce(NEW.amount, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  -- UNIQUE(user_id,event_id) prevents the same episode granting credit twice.
  PERFORM public.daily_spin_record_unlock_v1(
    NEW.user_id,
    'paid-episode:' || NEW.episode_id::text
  );
  RETURN NEW;
END;
$$;

-- Idempotently replace the exact named trigger; keep all existing purchase triggers.
DROP TRIGGER IF EXISTS daily_spin_diamond_purchase_insert_v1
  ON public.episode_unlock_transactions;
CREATE TRIGGER daily_spin_diamond_purchase_insert_v1
AFTER INSERT ON public.episode_unlock_transactions
FOR EACH ROW
EXECUTE FUNCTION public.daily_spin_after_diamond_transaction_v1();

REVOKE ALL ON FUNCTION public.daily_spin_after_diamond_transaction_v1()
  FROM PUBLIC, anon, authenticated;
COMMIT;
