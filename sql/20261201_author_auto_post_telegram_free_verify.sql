-- Read-only checks, except the Premium rejection test (rolled back by this transaction).
-- No user identity or token data is returned.
begin;
with sample as (
 select a.id,a.user_id from public.author_pages a
 left join public.author_auto_post_memberships m on m.author_id=a.id
 where a.status='active' and not coalesce(m.premium_expires_at>now(),false)
 and not exists(select 1 from public.author_auto_post_settings s where s.author_id=a.id and s.suspended_at is not null and (s.suspended_until is null or s.suspended_until>now()))
 limit 1
), results as (
 select '01_only_telegram_configured' as test,case when exists(select 1 from public.author_auto_post_system where id=true and enabled_platforms=array['telegram']::text[]) then 'PASS' else 'FAIL' end as result
 union all
 select '02_release_constraint_present',case when exists(select 1 from pg_constraint where conrelid='public.author_auto_post_system'::regclass and conname='author_auto_post_telegram_only_release_v1' and convalidated) then 'PASS' else 'FAIL' end
 union all
 select '03_free_membership_telegram',coalesce((select case when public.author_auto_post_membership_v1(user_id)->'allowed_platforms'='["telegram"]'::jsonb then 'PASS' else 'FAIL' end from sample),'SKIP_NO_FREE_AUTHOR')
 union all
 select '04_free_telegram_access',coalesce((select case when not exists(select 1 from public.author_auto_post_system where id=true and enabled) then 'SKIP_SYSTEM_PAUSED' when public.author_auto_post_other_access_v1(user_id,'telegram')->>'state'='ok' then 'PASS' else 'FAIL' end from sample),'SKIP_NO_FREE_AUTHOR')
 union all
 select '05_other_platforms_denied',coalesce((select case when bool_and(public.author_auto_post_other_access_v1(user_id,p)->>'state'='disabled') then 'PASS' else 'FAIL' end from sample cross join unnest(array['instagram','threads','tiktok']) as x(p)),'SKIP_NO_FREE_AUTHOR')
 union all
 select '06_no_other_entitled_connections',case when not exists(select 1 from public.author_pages a cross join lateral public.author_auto_post_entitled_connections_v1(a.id) e where a.status='active' and e.platform<>'telegram') then 'PASS' else 'FAIL' end
 union all
 select '07_connection_cap_trigger_active',case when exists(select 1 from pg_trigger where tgrelid='public.social_media_connections'::regclass and tgname='author_auto_post_connection_cap_v2' and tgenabled in ('O','A') and not tgisinternal) then 'PASS' else 'FAIL' end
 union all
 select '08_new_premium_purchase_denied',coalesce((select case when public.author_auto_post_purchase_v1(user_id,gen_random_uuid(),'premium',s.premium_diamonds,s.premium_days)->>'state'='disabled' then 'PASS' else 'FAIL' end from sample cross join public.author_auto_post_system s where s.id=true),'SKIP_NO_FREE_AUTHOR')
)
select * from results order by test;
rollback;
