begin;

create or replace function public.author_auto_post_overview_v1(p_user_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 a uuid; snapshot jsonb; membership jsonb; summary jsonb;
 week_key date:=date_trunc('week',now() at time zone 'Asia/Phnom_Penh')::date;
begin
 if p_user_id is null then return jsonb_build_object('state','invalid'); end if;
 snapshot:=public.author_auto_post_get_settings_v1(p_user_id::text);
 if snapshot->>'state' is distinct from 'ok' then return snapshot; end if;
 membership:=public.author_auto_post_membership_v1(p_user_id);
 if membership->>'state' is distinct from 'ok' then return membership; end if;
 a:=(snapshot->>'author_id')::uuid;
 if membership->>'author_id' is distinct from a::text then return jsonb_build_object('state','not_found'); end if;
 membership:=membership||jsonb_build_object('remaining_days',case when membership->>'plan'='premium' then greatest(0,ceil(extract(epoch from ((membership->>'premium_expires_at')::timestamptz-now()))/86400)::integer) else 0 end);
 select jsonb_build_object('published',count(*) filter(where status in ('published','partial')),'queued',count(*) filter(where status in ('queued','publishing')),'failed',count(*) filter(where status='failed'),'needs_review',count(*) filter(where status='needs_review'),'partial',count(*) filter(where status='partial')) into summary
 from public.author_auto_post_groups where author_id=a and (week_start=week_key or status in ('queued','publishing','needs_review'));
 return jsonb_build_object('state','ok','snapshot',snapshot,'membership',membership,'summary',summary);
end;
$$;
revoke all on function public.author_auto_post_overview_v1(uuid) from public,anon,authenticated;
grant execute on function public.author_auto_post_overview_v1(uuid) to service_role;
commit;
