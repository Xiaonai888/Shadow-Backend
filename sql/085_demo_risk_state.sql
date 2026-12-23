BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_demo_control (
 account_id uuid PRIMARY KEY REFERENCES public.binance_bot_accounts(id),
 enabled boolean NOT NULL DEFAULT false,
 max_daily_loss numeric(32,16) NOT NULL CHECK(max_daily_loss > 0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.binance_bot_demo_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_demo_control FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.binance_bot_demo_control TO service_role;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_risk_state(p_account uuid,p_symbol text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('accountId',a.id,'symbol',p_symbol,'enabled',coalesce(c.enabled,false),
 'maxDailyLoss',c.max_daily_loss::text,'ownedBase',coalesce(p.quantity,0)::text,
 'costQuote',coalesce(p.cost_quote,0)::text,'base',p.base_asset,'quote',p.quote_asset,
 'dailyPnl',coalesce((SELECT sum(e.realized_pnl_quote) FROM public.binance_bot_position_events e JOIN public.binance_bot_positions q ON q.account_id=e.account_id AND q.symbol=e.symbol WHERE e.account_id=a.id AND q.quote_asset='USDT' AND e.executed_at >= date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND e.executed_at <= now()),0)::text,
 'pending',exists(SELECT 1 FROM public.binance_bot_order_reservations r WHERE r.state IN ('RESERVED','UNKNOWN')),
 'at',floor(extract(epoch FROM now())*1000)::bigint)
 FROM public.binance_bot_accounts a LEFT JOIN public.binance_bot_demo_control c ON c.account_id=a.id LEFT JOIN public.binance_bot_positions p ON p.account_id=a.id AND p.symbol=p_symbol
 WHERE a.id=p_account AND a.connected AND p_symbol ~ '^[A-Z0-9]{2,16}USDT$';
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_risk_state(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_risk_state(uuid,text) TO service_role;
COMMIT;
