-- Shadow Binance Spot Demo: READ-ONLY post-migration verification.
-- Run AFTER 139. This SQL does not INSERT, UPDATE, DELETE or submit orders.
-- The main success conditions: installed=true, grants=false/false/true,
-- partial_accepted=0, and no existing reconciled partial orders.
WITH definition AS (
  SELECT pg_get_functiondef(
    to_regprocedure('public.binance_bot_verify_position_order(uuid,text)')
  ) AS source
), checks AS (
  SELECT
    (SELECT position('FULL_FILL_STRICT_V1' in source)>0 FROM definition) AS installed,
    has_function_privilege('anon',
      'public.binance_bot_verify_position_order(uuid,text)','EXECUTE') AS anon_execute,
    has_function_privilege('authenticated',
      'public.binance_bot_verify_position_order(uuid,text)','EXECUTE') AS authenticated_execute,
    has_function_privilege('service_role',
      'public.binance_bot_verify_position_order(uuid,text)','EXECUTE') AS service_execute,
    (SELECT count(*) FROM public.binance_bot_order_reservations r
     JOIN public.binance_bot_fill_summaries s
       ON s.reservation_id=r.id AND s.account_id=r.account_id
     WHERE s.summary->>'status' IS DISTINCT FROM 'FILLED'
       AND public.binance_bot_verify_position_order(r.account_id,r.id))
      AS partial_accepted,
    (SELECT count(*) FROM public.binance_bot_order_reservations r
     JOIN public.binance_bot_fill_summaries s
       ON s.reservation_id=r.id AND s.account_id=r.account_id
     WHERE r.state='RECONCILED'
       AND s.summary->>'status' IS DISTINCT FROM 'FILLED')
      AS historical_partial_releases,
    (SELECT count(*) FROM public.binance_bot_order_reservations r
     JOIN public.binance_bot_fill_summaries s
       ON s.reservation_id=r.id AND s.account_id=r.account_id
     WHERE s.summary->>'status'='FILLED'
       AND s.summary->>'quantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
       AND (s.summary->>'quantity')::numeric IS DISTINCT FROM r.quantity)
      AS full_fill_reservation_mismatches
)
SELECT *,
  (installed IS TRUE AND anon_execute IS FALSE
     AND authenticated_execute IS FALSE AND service_execute IS TRUE
     AND partial_accepted=0 AND historical_partial_releases=0
     AND full_fill_reservation_mismatches=0) AS audit_passed
FROM checks;
