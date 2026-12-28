-- NO.08: draft only. Apply after schema review; this migration intentionally
-- does NOT grant the runtime role permission to invoke the authorization RPC.
-- SQL 192's CLAIMED_HELD function remains inspection/staging-only and is NOT
-- a substitute for this stricter one-shot authorization.
BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_authorize_demo_limit_dispatch(
 p_account uuid,p_id text,p_symbol text,p_quantity numeric,p_price numeric,
 p_reserved numeric,p_stop numeric,p_target numeric
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = '' AS $$
DECLARE
 s jsonb;
BEGIN
 -- The existing reservation and dispatch-claim writers share this lock.
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);

 IF NOT coalesce(
   p_id ~ '^shd_[0-9a-f]{32}$' AND
   p_symbol ~ '^[A-Z0-9]{2,16}USDT$' AND
   p_quantity > 0 AND p_quantity < 1e16 AND
   p_price > 0 AND p_price < 1e16 AND
   p_reserved >= p_quantity * p_price AND p_reserved < 1e16 AND
   p_stop > 0 AND p_stop < p_price AND
   p_target > p_price AND p_target < 1e16 AND
   p_quantity = round(p_quantity,16) AND
   p_price = round(p_price,16) AND
   p_reserved = round(p_reserved,16) AND
   p_stop = round(p_stop,16) AND
   p_target = round(p_target,16), false
 ) THEN RETURN false; END IF;

 -- Enforce active account, demo LIMIT BUY, unresolved reservation and exact
 -- database-side financial/protection geometry in a single locked transaction.
 IF NOT EXISTS (
   SELECT 1 FROM public.binance_bot_order_reservations r
   JOIN public.binance_bot_protective_drafts d
     ON d.reservation_id=r.id AND d.account_id=r.account_id AND d.symbol=r.symbol
   JOIN public.binance_bot_active_account a
     ON a.singleton AND a.account_id=r.account_id
   JOIN public.binance_bot_accounts b
     ON b.id=r.account_id AND b.connected AND b.credentials IS NOT NULL
   WHERE r.id=p_id AND r.account_id=p_account
     AND r.symbol=p_symbol AND r.side='BUY'
     AND r.state='RESERVED' AND r.order_type='LIMIT'
     AND r.quantity=p_quantity AND r.limit_price=p_price
     AND r.reserved_quote=p_reserved
     AND d.entry_price=p_price AND d.stop_price=p_stop
     AND d.target_price=p_target
 ) THEN RETURN false; END IF;

 s := public.binance_bot_demo_risk_state(p_account,p_symbol);
 IF s->>'enabled' IS DISTINCT FROM 'true' OR
    s->>'pending' IS DISTINCT FROM 'true' OR
    NOT coalesce((s->>'maxDailyLoss')::numeric>0,false) OR
    NOT coalesce((s->>'dailyPnl')::numeric > -(s->>'maxDailyLoss')::numeric,false)
 THEN RETURN false; END IF;

 -- One shot even when an ACK is lost. Never delete/reset the claim to retry.
 INSERT INTO public.binance_bot_demo_dispatch_claim(order_id,account_id)
 VALUES(p_id,p_account) ON CONFLICT DO NOTHING;
 RETURN FOUND;
EXCEPTION WHEN OTHERS THEN
 -- No exception may be mistaken for a guaranteed non-commit after a timeout.
 RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_authorize_demo_limit_dispatch(
 uuid,text,text,numeric,numeric,numeric,numeric,numeric
) FROM PUBLIC,anon,authenticated,service_role;
-- Deliberately NO GRANT to service_role in this staging batch.
-- Do not enable dispatch until independent SQL, Testnet and recovery review.
COMMIT;
