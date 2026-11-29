begin;

create or replace function public.author_auto_post_dispatch_guard_v1(p_group uuid,p_claim uuid,p_targets jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; allowed jsonb;
begin
 if p_group is null or p_claim is null or p_targets is null or jsonb_typeof(p_targets)<>'array' then return jsonb_build_object('state','invalid'); end if;
 if jsonb_array_length(p_targets) not between 1 and 5 then return jsonb_build_object('state','invalid'); end if;
 select * into g from public.author_auto_post_groups where id=p_group and claim_id=p_claim and status='publishing' and claimed_at>clock_timestamp()-interval '25 minutes';
 if not found then return jsonb_build_object('state','stale','platforms','[]'::jsonb); end if;
 if not exists(select 1 from public.author_auto_post_settings where author_id=g.author_id and updated_at=g.settings_revision) or not public.author_auto_post_eligible_v1(g.author_id,g.story_id,g.episode_id,g.posting_mode,g.scheduled_at) then return jsonb_build_object('state','stale','platforms','[]'::jsonb); end if;
 select coalesce(jsonb_agg(d.platform order by d.platform),'[]'::jsonb) into allowed
 from public.author_auto_post_deliveries d
 join public.social_media_connections c on c.id=d.connection_id and c.owner_type='author' and c.owner_id=g.author_id::text and c.platform=d.platform
 join public.author_auto_post_system sys on sys.id=true and sys.enabled and c.platform=any(sys.enabled_platforms)
 where d.group_id=g.id and d.status='publishing' and c.status='connected' and not c.author_paused and not c.author_admin_paused and c.token_ciphertext is not null and (c.token_expires_at is null or c.token_expires_at>now())
 and exists(select 1 from jsonb_to_recordset(p_targets) x(platform text,connection_id uuid,connection_revision timestamptz) where x.platform=d.platform and x.connection_id=c.id and x.connection_revision=c.updated_at);
 return jsonb_build_object('state','ok','platforms',allowed);
end;
$$;
revoke all on function public.author_auto_post_dispatch_guard_v1(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.author_auto_post_dispatch_guard_v1(uuid,uuid,jsonb) to service_role;
commit;
