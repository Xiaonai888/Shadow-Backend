-- Batch 73. Service-role only; no execution or scheduler. Run after 069 and 071.
BEGIN;

CREATE TABLE IF NOT EXISTS public.binance_bot_positions (
  account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
  symbol text NOT NULL CHECK (symbol ~ '^[A-Z0-9]{2,20}$'),
  base_asset text NOT NULL CHECK (base_asset ~ '^[A-Z0-9]{1,20}$'),
  quote_asset text NOT NULL CHECK (quote_asset ~ '^[A-Z0-9]{1,20}$'),
  quantity numeric(48,18) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  cost_quote numeric(48,18) NOT NULL DEFAULT 0 CHECK (cost_quote >= 0),
  last_executed_at timestamptz,
  last_trade_id numeric(20,0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id,symbol),
  CHECK (base_asset <> quote_asset),
  CHECK ((quantity = 0 AND cost_quote = 0) OR quantity > 0),
  CHECK ((last_executed_at IS NULL) = (last_trade_id IS NULL))
);

CREATE TABLE IF NOT EXISTS public.binance_bot_position_events (
  reservation_id text NOT NULL REFERENCES public.binance_bot_order_reservations(id),
  account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
  symbol text NOT NULL CHECK (symbol ~ '^[A-Z0-9]{2,20}$'),
  trade_id numeric(20,0) NOT NULL CHECK (trade_id >= 0),
  side text NOT NULL CHECK (side IN ('BUY','SELL')),
  executed_at timestamptz NOT NULL,
  quantity numeric(48,18) NOT NULL CHECK (quantity > 0),
  quote_quantity numeric(48,18) NOT NULL CHECK (quote_quantity > 0),
  commission_asset text NOT NULL CHECK (commission_asset ~ '^[A-Z0-9]{1,20}$'),
  commission numeric(48,18) NOT NULL CHECK (commission >= 0),
  realized_pnl_quote numeric(48,18) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id,symbol,trade_id)
);
CREATE INDEX IF NOT EXISTS binance_bot_position_daily_idx
 ON public.binance_bot_position_events(account_id,executed_at DESC);

ALTER TABLE public.binance_bot_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.binance_bot_position_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_positions, public.binance_bot_position_events
 FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.binance_bot_positions TO service_role;
GRANT SELECT,INSERT ON public.binance_bot_position_events TO service_role;

-- Each trade must already be part of a terminal, exchange-verified fill summary.
-- Atomic event + cost update, replay safe, rejects missing/out-of-order trades.
CREATE OR REPLACE FUNCTION public.binance_bot_apply_position_trade(
 p_reservation text, p_trade_id text, p_executed_at timestamptz,
 p_base text, p_quote text, p_quantity numeric, p_quote_quantity numeric,
 p_commission_asset text, p_commission numeric
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
 r record; old_event record; pos record;
 v_trade_id numeric(20,0); v_q numeric(48,18); v_cost numeric(48,18);
 v_base_fee numeric(48,18) := 0; v_quote_fee numeric(48,18) := 0;
 v_sold numeric(48,18); v_allocated numeric(48,18);
 v_realized numeric(48,18) := 0;
BEGIN
 IF p_reservation !~ '^shd_[0-9a-f]{32}$'
  OR p_trade_id IS NULL OR p_trade_id !~ '^(0|[1-9][0-9]{0,19})$'
  OR p_executed_at IS NULL OR p_executed_at < '2020-01-01'::timestamptz
  OR p_executed_at > now() + interval '5 minutes'
  OR p_base IS NULL OR p_base !~ '^[A-Z0-9]{1,20}$'
  OR p_quote IS NULL OR p_quote !~ '^[A-Z0-9]{1,20}$'
  OR p_base = p_quote
  OR p_quantity IS NULL OR p_quantity <= 0
  OR p_quote_quantity IS NULL OR p_quote_quantity <= 0
  OR p_commission_asset IS NULL OR p_commission_asset !~ '^[A-Z0-9]{1,20}$'
  OR p_commission IS NULL OR p_commission < 0
  OR p_commission_asset NOT IN (p_base,p_quote)
 THEN RETURN false; END IF;

 -- One deliberately global short transaction lock: no cross-worker double accounting.
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT x.id,x.account_id,x.symbol,x.side,s.summary
 INTO r FROM public.binance_bot_order_reservations x
 JOIN public.binance_bot_fill_summaries s
   ON s.reservation_id=x.id AND s.account_id=x.account_id
 WHERE x.id=p_reservation AND x.state IN ('RESERVED','UNKNOWN','RECONCILED');
 IF NOT FOUND OR COALESCE(r.summary->>'status','') NOT IN
  ('FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED')
  OR NOT COALESCE(r.summary->'tradeIds' @> jsonb_build_array(p_trade_id),false)
 THEN RETURN false; END IF;

 v_trade_id := p_trade_id::numeric(20,0);
 SELECT * INTO old_event FROM public.binance_bot_position_events e
 WHERE e.account_id=r.account_id AND e.symbol=r.symbol AND e.trade_id=v_trade_id;
 IF FOUND THEN
  RETURN old_event.reservation_id=p_reservation
   AND old_event.executed_at=p_executed_at AND old_event.quantity=p_quantity
   AND old_event.quote_quantity=p_quote_quantity
   AND old_event.commission_asset=p_commission_asset
   AND old_event.commission=p_commission;
 END IF;

 INSERT INTO public.binance_bot_positions(account_id,symbol,base_asset,quote_asset)
 VALUES(r.account_id,r.symbol,p_base,p_quote)
 ON CONFLICT(account_id,symbol) DO NOTHING;
 SELECT * INTO pos FROM public.binance_bot_positions
 WHERE account_id=r.account_id AND symbol=r.symbol FOR UPDATE;
 IF pos.base_asset<>p_base OR pos.quote_asset<>p_quote THEN RAISE EXCEPTION 'INVALID_POSITION_MARKET'; END IF;
 IF pos.last_executed_at IS NOT NULL AND
   (p_executed_at,v_trade_id) <= (pos.last_executed_at,pos.last_trade_id)
 THEN RAISE EXCEPTION 'OUT_OF_ORDER_POSITION_TRADE'; END IF;

 v_q := pos.quantity; v_cost := pos.cost_quote;
 IF p_commission_asset=p_base THEN v_base_fee:=p_commission;
 ELSE v_quote_fee:=p_commission; END IF;
 IF r.side='BUY' THEN
  IF v_base_fee>=p_quantity THEN RAISE EXCEPTION 'INVALID_BASE_FEE'; END IF;
  v_q := v_q+p_quantity-v_base_fee;
  v_cost := v_cost+p_quote_quantity+v_quote_fee;
 ELSIF r.side='SELL' THEN
  v_sold := p_quantity+v_base_fee;
  IF v_sold>v_q OR v_quote_fee>p_quote_quantity OR v_q=0 THEN RAISE EXCEPTION 'INSUFFICIENT_POSITION'; END IF;
  IF v_sold=v_q THEN v_allocated:=v_cost;
  ELSE v_allocated:=round(v_cost*v_sold/v_q,18); END IF;
  v_q:=v_q-v_sold;
  v_cost:=CASE WHEN v_q=0 THEN 0 ELSE v_cost-v_allocated END;
  v_realized:=p_quote_quantity-v_quote_fee-v_allocated;
 ELSE RETURN false; END IF;

 INSERT INTO public.binance_bot_position_events
  (reservation_id,account_id,symbol,trade_id,side,executed_at,quantity,
   quote_quantity,commission_asset,commission,realized_pnl_quote)
 VALUES(p_reservation,r.account_id,r.symbol,v_trade_id,r.side,p_executed_at,
  p_quantity,p_quote_quantity,p_commission_asset,p_commission,v_realized);
 UPDATE public.binance_bot_positions SET quantity=v_q,cost_quote=v_cost,
  last_executed_at=p_executed_at,last_trade_id=v_trade_id,updated_at=now()
 WHERE account_id=r.account_id AND symbol=r.symbol;
 RETURN true;
END; $$;

-- A daily report is separated by quote asset: USDT and USDC are never added together.
CREATE OR REPLACE FUNCTION public.binance_bot_daily_position_pnl(
 p_account uuid, p_limit integer DEFAULT 10, p_before date DEFAULT NULL
) RETURNS TABLE(day_utc date,quote_asset text,realized_pnl_quote numeric,trade_count bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT (e.executed_at AT TIME ZONE 'UTC')::date AS day_utc,
  p.quote_asset,SUM(e.realized_pnl_quote)::numeric AS realized_pnl_quote,
  COUNT(*)::bigint AS trade_count
 FROM public.binance_bot_position_events e
 JOIN public.binance_bot_positions p
 ON p.account_id=e.account_id AND p.symbol=e.symbol
 WHERE e.account_id=p_account
  AND (p_before IS NULL OR (e.executed_at AT TIME ZONE 'UTC')::date<p_before)
 GROUP BY 1,2 ORDER BY 1 DESC,2
 LIMIT LEAST(GREATEST(COALESCE(p_limit,10),1),10);
$$;

CREATE OR REPLACE FUNCTION public.binance_bot_position_snapshot(
 p_account uuid, p_limit integer DEFAULT 10
) RETURNS TABLE(symbol text,base_asset text,quote_asset text,quantity numeric,cost_quote numeric,last_executed_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT p.symbol,p.base_asset,p.quote_asset,p.quantity,p.cost_quote,p.last_executed_at
 FROM public.binance_bot_positions p WHERE p.account_id=p_account
 ORDER BY p.symbol LIMIT LEAST(GREATEST(COALESCE(p_limit,10),1),10);
$$;

REVOKE ALL ON FUNCTION
 public.binance_bot_apply_position_trade(text,text,timestamptz,text,text,numeric,numeric,text,numeric),
 public.binance_bot_daily_position_pnl(uuid,integer,date),
 public.binance_bot_position_snapshot(uuid,integer)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION
 public.binance_bot_apply_position_trade(text,text,timestamptz,text,text,numeric,numeric,text,numeric),
 public.binance_bot_daily_position_pnl(uuid,integer,date),
 public.binance_bot_position_snapshot(uuid,integer)
 TO service_role;
COMMIT;
