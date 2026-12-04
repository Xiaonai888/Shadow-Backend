-- Internal read routines. Trusted adapters must bind p_user to the authenticated
-- identity; admin authorization is mandatory for the admin queue. No public RPC.
-- 10 rows per page at the database; no fetching the full list in the browser.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_page_offset_v1(p_page integer)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF p_page IS NULL OR p_page<1 OR p_page>1000000 THEN RAISE EXCEPTION 'REFERRAL_INVALID_PAGE'; END IF;
 RETURN (p_page::bigint-1)*10;
END; $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_overview_v1(p_user uuid)
RETURNS TABLE(referral_code text,ever_bound boolean,balance_diamonds numeric,reserved_diamonds numeric,
 available_diamonds numeric,total_referrals bigint,active_referrals bigint,expired_referrals bigint,
 reward_slots bigint,milestone_granted boolean,net_earned_diamonds numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT (SELECT c.code FROM public.shadow_referral_codes_v1 c WHERE c.user_id=p_user),
 EXISTS(SELECT 1 FROM public.shadow_referral_links_v1 b WHERE b.reader_id=p_user),
 coalesce(w.balance_diamonds,0),coalesce(w.reserved_diamonds,0),coalesce(w.balance_diamonds-w.reserved_diamonds,0),
 s.total,s.active,s.expired,r.slots,r.milestone,e.net_earned
 FROM (SELECT p_user AS uid) u
 LEFT JOIN public.shadow_referral_wallets_v1 w ON w.user_id=u.uid
 CROSS JOIN LATERAL (SELECT count(*) total,count(*) FILTER(WHERE l.linked_at<=statement_timestamp() AND l.expires_at>statement_timestamp()) active,
 count(*) FILTER(WHERE l.expires_at<=statement_timestamp()) expired FROM public.shadow_referral_links_v1 l WHERE l.referrer_id=u.uid) s
 CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE g.reward_kind='reader') slots,
 coalesce(bool_or(g.reward_kind='milestone'),false) milestone FROM public.shadow_referral_reward_grants_v1 g WHERE g.referrer_id=u.uid) r
 CROSS JOIN LATERAL (SELECT coalesce(sum(x.balance_delta),0) net_earned FROM public.shadow_referral_ledger_v1 x WHERE x.user_id=u.uid AND x.event_kind IN ('commission','commission_reversal')) e;
$$;
CREATE OR REPLACE FUNCTION public.shadow_referral_readers_page_v1(p_user uuid,p_page integer DEFAULT 1)
RETURNS TABLE(reader_id uuid,linked_at timestamptz,expires_at timestamptz,status text,qualified boolean,net_commission_diamonds numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH page AS MATERIALIZED (
 SELECT l.reader_id,l.linked_at,l.expires_at FROM public.shadow_referral_links_v1 l WHERE l.referrer_id=p_user
 ORDER BY l.linked_at DESC,l.reader_id LIMIT 10 OFFSET public.shadow_referral_page_offset_v1(p_page)
 )
 SELECT p.reader_id,p.linked_at,p.expires_at,CASE WHEN p.expires_at<=statement_timestamp() THEN 'expired' WHEN p.linked_at>statement_timestamp() THEN 'scheduled' ELSE 'active' END,
 EXISTS(SELECT 1 FROM public.shadow_referral_qualified_readers_v1 q WHERE q.reader_id=p.reader_id),
 coalesce((SELECT sum(c.commission_diamonds-coalesce((SELECT sum(r.reversed_diamonds) FROM public.shadow_referral_commission_reversals_v1 r WHERE r.commission_id=c.id),0))
 FROM public.shadow_referral_commissions_v1 c WHERE c.reader_id=p.reader_id),0)
 FROM page p ORDER BY p.linked_at DESC,p.reader_id;
$$;
CREATE OR REPLACE FUNCTION public.shadow_referral_history_page_v1(p_user uuid,p_page integer DEFAULT 1,p_kind text DEFAULT NULL)
RETURNS TABLE(id uuid,event_kind text,balance_delta numeric,reserved_delta numeric,created_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT e.id,e.event_kind,e.balance_delta,e.reserved_delta,e.created_at FROM public.shadow_referral_ledger_v1 e
 WHERE e.user_id=p_user AND (p_kind IS NULL OR e.event_kind=p_kind)
 ORDER BY e.created_at DESC,e.id DESC LIMIT 10 OFFSET public.shadow_referral_page_offset_v1(p_page);
$$;
CREATE OR REPLACE FUNCTION public.shadow_referral_rewards_page_v1(p_user uuid,p_page integer DEFAULT 1)
RETURNS TABLE(id uuid,reward_kind text,reward_slot smallint,coins bigint,vouchers bigint,created_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT g.id,g.reward_kind,g.reward_slot,g.coins,g.vouchers,g.created_at FROM public.shadow_referral_reward_grants_v1 g
 WHERE g.referrer_id=p_user ORDER BY g.created_at DESC,g.id DESC LIMIT 10 OFFSET public.shadow_referral_page_offset_v1(p_page);
$$;
CREATE OR REPLACE FUNCTION public.shadow_referral_withdrawals_page_v1(p_user uuid,p_page integer DEFAULT 1)
RETURNS TABLE(id uuid,diamonds numeric,amount_usd numeric,status text,requested_at timestamptz,resolved_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT w.id,w.diamonds,w.amount_usd,w.status,w.requested_at,w.resolved_at FROM public.shadow_referral_withdrawal_requests_v1 w
 WHERE w.user_id=p_user ORDER BY w.requested_at DESC,w.id DESC LIMIT 10 OFFSET public.shadow_referral_page_offset_v1(p_page);
$$;
CREATE OR REPLACE FUNCTION public.shadow_referral_admin_withdrawals_page_v1(p_page integer DEFAULT 1,p_status text DEFAULT 'open')
RETURNS TABLE(id uuid,user_id uuid,diamonds numeric,amount_usd numeric,status text,requested_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 -- Requests only. Never query wallet balances as an admin payment queue.
 -- Bank profile is omitted; a separate authorized detail endpoint is required.
 SELECT w.id,w.user_id,w.diamonds,w.amount_usd,w.status,w.requested_at FROM public.shadow_referral_withdrawal_requests_v1 w
 WHERE w.amount_usd>=10 AND ((p_status='open' AND w.status IN ('pending','processing')) OR w.status=p_status OR p_status='all')
 ORDER BY w.requested_at DESC,w.id DESC LIMIT 10 OFFSET public.shadow_referral_page_offset_v1(p_page);
$$;
REVOKE ALL ON FUNCTION public.shadow_referral_page_offset_v1(integer),public.shadow_referral_overview_v1(uuid),
 public.shadow_referral_readers_page_v1(uuid,integer),public.shadow_referral_history_page_v1(uuid,integer,text),
 public.shadow_referral_rewards_page_v1(uuid,integer),public.shadow_referral_withdrawals_page_v1(uuid,integer),
 public.shadow_referral_admin_withdrawals_page_v1(integer,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
