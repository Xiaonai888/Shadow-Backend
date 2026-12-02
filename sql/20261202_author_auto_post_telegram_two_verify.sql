-- Read-only final checks. No Telegram requests, purchases or data changes.
-- Structural checks are not a substitute for a real end-to-end delivery test.
with defs as (
 select
  pg_get_functiondef(to_regprocedure('public.author_auto_post_entitled_connections_v1(uuid)')) as entitlement,
  pg_get_functiondef(to_regprocedure('public.author_auto_post_connection_cap_v2()')) as cap,
  pg_get_functiondef(to_regprocedure('public.author_auto_post_other_save_v1(uuid,uuid,text,text,text,text,timestamptz)')) as save,
  pg_get_functiondef(to_regprocedure('public.author_auto_post_enqueue_v2(uuid,uuid,uuid,text,timestamptz)')) as enqueue,
  pg_get_functiondef(to_regprocedure('public.author_auto_post_claim_v2()')) as claim,
  pg_get_functiondef(to_regprocedure('public.author_auto_post_dispatch_guard_v2(uuid,uuid,jsonb)')) as guard,
  pg_get_functiondef(to_regprocedure('public.author_auto_post_purchase_v1(uuid,uuid,text,integer,integer)')) as purchase,
  pg_get_functiondef(to_regprocedure('public.author_auto_post_telegram_link_v1(text,uuid,uuid,text,text,integer,text,text,text,text)')) as link
), sample as (
 select a.id,a.user_id from public.author_pages a
 left join public.author_auto_post_memberships m on m.author_id=a.id
 where a.status='active' and not coalesce(m.premium_expires_at>now(),false)
 and not exists(select 1 from public.author_auto_post_settings s where s.author_id=a.id and s.suspended_at is not null and (s.suspended_until is null or s.suspended_until>now()))
 limit 1
), telegram_counts as (
 select owner_id,count(*) n from public.social_media_connections
 where owner_type='author' and platform='telegram' and status<>'revoked' group by owner_id
), results as (
 select '01_telegram_only' test,case when exists(select 1 from public.author_auto_post_system where id=true and enabled_platforms=array['telegram']::text[]) then 'PASS' else 'FAIL' end result
 union all select '02_old_single_slot_index_removed',case when to_regclass('public.author_social_one_non_facebook_v2') is null and to_regclass('public.author_social_one_platform_v1') is null then 'PASS' else 'FAIL' end
 union all select '03_other_platform_unique_index',case when exists(select 1 from pg_index where indexrelid=to_regclass('public.author_social_one_non_facebook_non_telegram_v3') and indisunique and indisvalid) then 'PASS' else 'FAIL' end
 union all select '04_entitlement_max_two_definition',case when entitlement is null then 'MISSING' when entitlement ~* 'limit[[:space:]]+2' and entitlement ~* 'platform[[:space:]]*=[[:space:]]*''telegram''' then 'PASS' else 'FAIL' end from defs
 union all select '05_cap_trigger_max_two',case when cap is null then 'MISSING' when cap ~* 'total[[:space:]]*>=[[:space:]]*2' and exists(select 1 from pg_trigger where tgrelid='public.social_media_connections'::regclass and tgname='author_auto_post_connection_cap_v2' and tgenabled in ('O','A') and not tgisinternal) then 'PASS' else 'FAIL' end from defs
 union all select '06_save_cap_and_cross_author_guard',case when save is null then 'MISSING' when save ~* 'author_auto_post_telegram_chat:' and save ~* 'owner_id<>p_author' and save ~* '\)>=[[:space:]]*2' then 'PASS' else 'FAIL' end from defs
 union all select '07_no_author_over_two',case when exists(select 1 from telegram_counts where n>2) then 'FAIL' else 'PASS' end
 union all select '08_free_membership_telegram',coalesce((select case when public.author_auto_post_membership_v1(user_id)->'allowed_platforms'='["telegram"]'::jsonb then 'PASS' else 'FAIL' end from sample),'SKIP_NO_FREE_AUTHOR')
 union all select '09_free_telegram_access',coalesce((select case when not exists(select 1 from public.author_auto_post_system where id=true and enabled) then 'SKIP_SYSTEM_PAUSED' when public.author_auto_post_other_access_v1(user_id,'telegram')->>'state'='ok' then 'PASS' else 'FAIL' end from sample),'SKIP_NO_FREE_AUTHOR')
 union all select '10_enqueue_grouped_credit_definition',case when enqueue is null then 'MISSING' when enqueue like '%author_auto_post_entitled_connections_v1%' and enqueue like '%reserved=reserved+1%' and enqueue like '%available=available-1%' and enqueue like '%c.id=any(targets)%' then 'PASS' else 'FAIL' end from defs
 union all select '11_claim_and_guard_check_entitlement',case when claim is null or guard is null then 'MISSING' when claim like '%author_auto_post_entitled_connections_v1%' and guard like '%author_auto_post_entitled_connections_v1%' then 'PASS' else 'FAIL' end from defs
 union all select '12_premium_purchase_disabled_definition',case when purchase is null then 'MISSING' when purchase like '%if p_product=''premium'' then return jsonb_build_object(''state'',''disabled''); end if;%' then 'PASS' else 'FAIL' end from defs
 union all select '13_managed_link_uses_shared_save',case when link is null then 'MISSING' when link like '%author_auto_post_other_save_v1%' then 'PASS' else 'FAIL' end from defs
 union all select '14_two_existing_connections_entitled',case when not exists(select 1 from telegram_counts where n=2) then 'SKIP_NO_TWO_CONNECTION_AUTHOR' when exists(select 1 from telegram_counts c where c.n=2 and (select count(*) from public.author_auto_post_entitled_connections_v1(c.owner_id::uuid))<>2) then 'FAIL' else 'PASS' end
)
select test,result from results order by test;
