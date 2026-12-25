-- Phase 5–7 Batch 06. NEW read-only RPC, staging verification required.
-- Requires 060/063/069/073/085. No table changes or data writes.
BEGIN;
CREATE FUNCTION public.binance_bot_research_account_ledger_snapshot(p_account uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $body$
  WITH selected AS (
    SELECT a.id, c.enabled, c.max_daily_loss
    FROM public.binance_bot_active_account x
    JOIN public.binance_bot_accounts a ON a.id=x.account_id
    LEFT JOIN public.binance_bot_demo_control c ON c.account_id=a.id
    WHERE x.singleton=true AND a.id=p_account AND a.connected=true
      AND a.credentials IS NOT NULL
  ), positions AS (
    SELECT p.symbol, p.base_asset, p.quote_asset, p.quantity, p.cost_quote
    FROM public.binance_bot_positions p
    JOIN selected s ON s.id=p.account_id
    WHERE p.quantity<>0 OR p.cost_quote<>0
    ORDER BY p.symbol LIMIT 11
  ), daily AS (
    SELECT COALESCE(sum(e.realized_pnl_quote) FILTER (
             WHERE p.quote_asset='USDT' AND e.executed_at<=pg_catalog.statement_timestamp()),0) AS pnl,
           COALESCE(bool_or(p.quote_asset IS DISTINCT FROM 'USDT'
             OR e.executed_at>pg_catalog.statement_timestamp()
             OR NOT pg_catalog.isfinite(e.executed_at)),false) AS unsupported
    FROM public.binance_bot_position_events e
    JOIN selected s ON s.id=e.account_id
    LEFT JOIN public.binance_bot_positions p ON p.account_id=e.account_id AND p.symbol=e.symbol
    WHERE e.executed_at >= (
      pg_catalog.date_trunc('day',pg_catalog.statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    )
  ), checks AS (
    SELECT CASE
      WHEN p_account IS NULL THEN 'INVALID_SCOPE'
      WHEN NOT EXISTS (SELECT 1 FROM selected) THEN 'ACCOUNT_NOT_ACTIVE'
      WHEN NOT EXISTS (SELECT 1 FROM selected WHERE enabled IS TRUE AND max_daily_loss>0
              AND max_daily_loss<=1000000) THEN 'CONTROL_BLOCKED'
      WHEN EXISTS (SELECT 1 FROM public.binance_bot_order_reservations r
              WHERE r.state IN ('RESERVED','UNKNOWN')) THEN 'PENDING_ORDER'
      WHEN (SELECT count(*) FROM positions)>10 THEN 'POSITION_LIMIT'
      WHEN EXISTS (SELECT 1 FROM positions p WHERE p.quote_asset<>'USDT'
          OR p.base_asset='USDT' OR p.symbol<>p.base_asset||p.quote_asset
          OR p.symbol !~ '^[A-Z0-9]{2,16}USDT$' OR p.quantity<=0 OR p.cost_quote<0)
        OR (SELECT unsupported FROM daily) THEN 'UNSUPPORTED_LEDGER'
      WHEN (SELECT pnl FROM daily)<=-(SELECT max_daily_loss FROM selected) THEN 'DAILY_LOSS_BLOCKED'
      ELSE 'LEDGER_READY' END AS status
  )
  SELECT pg_catalog.jsonb_build_object(
    'accountId',p_account::text,'mode','SPOT_DEMO','status',checks.status,
    'at',pg_catalog.floor(extract(epoch FROM pg_catalog.statement_timestamp())*1000)::bigint,
    'researchOnly',true,'executionAllowed',false
  ) || CASE WHEN checks.status='LEDGER_READY' THEN pg_catalog.jsonb_build_object(
    'databaseEnabled',true,'pending',false,
    'maxDailyLoss',(SELECT max_daily_loss::text FROM selected),
    'dailyPnl',(SELECT pnl::text FROM daily),
    'positions',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'symbol',symbol,'base',base_asset,'quote',quote_asset,
      'quantity',quantity::text,'costQuote',cost_quote::text
    ) ORDER BY symbol) FROM positions),'[]'::jsonb)
  ) ELSE '{}'::jsonb END
  FROM checks;
$body$;
REVOKE ALL ON FUNCTION public.binance_bot_research_account_ledger_snapshot(uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.binance_bot_research_account_ledger_snapshot(uuid) TO service_role;
COMMIT;
-- Rollback this isolated addition only: DROP FUNCTION public.binance_bot_research_account_ledger_snapshot(uuid);
