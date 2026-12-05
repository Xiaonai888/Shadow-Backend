-- Targeted accounting review signals only, not a fraud verdict or automatic ban.
-- Requires exact reader UUID. No IP/device data, bank QR, story title or secrets.
-- Canonical fraud data and suspension/debt recovery enforcement are future integration.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_admin_risk_review_v1(p_reader uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE l public.shadow_referral_links_v1%ROWTYPE; v_result jsonb;
BEGIN
 IF p_reader IS NULL THEN RAISE EXCEPTION 'REFERRAL_ADMIN_READER_REQUIRED'; END IF;
 SELECT * INTO l FROM public.shadow_referral_links_v1 WHERE reader_id=p_reader;
 IF NOT FOUND THEN RETURN jsonb_build_object('found',false,'reader_id',p_reader); END IF;
 WITH events AS (
  SELECT c.id,c.author_id,c.unlocked_at,c.commission_diamonds,c.source_unlock_key,
   coalesce((SELECT sum(r.reversed_diamonds) FROM public.shadow_referral_commission_reversals_v1 r WHERE r.commission_id=c.id),0) reversed
  FROM public.shadow_referral_commissions_v1 c WHERE c.reader_id=p_reader
 ), stats AS (
  SELECT count(*) total,count(*) FILTER(WHERE reversed>0) refunded,count(*) FILTER(WHERE reversed>=commission_diamonds) fully_refunded,
   count(*) FILTER(WHERE reversed>commission_diamonds) over_reversed,
   count(*) FILTER(WHERE unlocked_at<l.linked_at OR unlocked_at>=l.expires_at) outside_binding,
   count(*) FILTER(WHERE author_id=l.referrer_id) own_author,
   count(*) FILTER(WHERE NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 e WHERE e.user_id=l.referrer_id AND e.event_kind='commission' AND e.source_key=events.source_unlock_key AND e.balance_delta=events.commission_diamonds AND e.reserved_delta=0)) missing_credit
  FROM events
 )
 SELECT jsonb_build_object('found',true,'reader_id',l.reader_id,'referrer_id',l.referrer_id,
  'qualified',EXISTS(SELECT 1 FROM public.shadow_referral_qualified_readers_v1 q WHERE q.reader_id=p_reader),
  'reciprocal_binding',EXISTS(SELECT 1 FROM public.shadow_referral_links_v1 b WHERE b.reader_id=l.referrer_id AND b.referrer_id=p_reader),
  'commission_events',s.total,'refunded_events',s.refunded,'fully_refunded_events',s.fully_refunded,
  'over_reversed_events',s.over_reversed,'outside_binding_events',s.outside_binding,'own_author_events',s.own_author,
  'missing_or_mismatched_credits',s.missing_credit,'reviewOnly',true) INTO v_result FROM stats s;
 RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_admin_risk_review_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
