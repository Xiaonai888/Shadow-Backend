begin;

create table if not exists public.author_auto_post_system_actions (
 admin_id text not null check(char_length(admin_id) between 1 and 128),
 request_id uuid not null,
 reason text not null check(char_length(reason) between 1 and 500),
 expected_revision timestamptz not null,
 requested jsonb not null check(jsonb_typeof(requested)='object'),
 previous_settings jsonb not null,
 resulting_settings jsonb not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(admin_id,request_id)
);
create index if not exists author_auto_post_system_actions_created_idx on public.author_auto_post_system_actions(created_at desc,request_id);
alter table public.author_auto_post_system_actions enable row level security;
revoke all on public.author_auto_post_system_actions from public,anon,authenticated;
grant select,insert on public.author_auto_post_system_actions to service_role;

create or replace function public.author_auto_post_global_settings_v1()
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce((select jsonb_build_object('state','ok','settings',to_jsonb(s)-'id') from public.author_auto_post_system s where s.id=true),jsonb_build_object('state','not_found'));
$$;

create or replace function public.author_auto_post_global_settings_save_v1(p_admin text,p_request uuid,p_revision timestamptz,p_reason text,p_enabled boolean,p_platforms text[],p_weekly integer,p_credits integer,p_credit_price integer,p_premium_price integer,p_premium_days integer,p_facebook_limit integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare prev public.author_auto_post_system%rowtype; next_row public.author_auto_post_system%rowtype; prior public.author_auto_post_system_actions%rowtype; payload jsonb; normalized text[];
begin
 if p_admin is null or char_length(trim(p_admin)) not between 1 and 128 or p_request is null or p_revision is null or p_reason is null or char_length(trim(p_reason)) not between 1 and 500 or p_enabled is null or p_platforms is null or cardinality(p_platforms)>5 or array_position(p_platforms,null) is not null or not (p_platforms <@ array['telegram','facebook','instagram','tiktok','threads']::text[]) or p_weekly is null or p_weekly not between 0 and 10000 or p_credits is null or p_credits not between 1 and 100000 or p_credit_price is null or p_credit_price not between 1 and 100000 or p_premium_price is null or p_premium_price not between 1 and 100000 or p_premium_days is null or p_premium_days not between 1 and 365 or p_facebook_limit is null or p_facebook_limit not between 1 and 5 then return jsonb_build_object('state','invalid'); end if;
 select coalesce(array_agg(distinct x order by x),'{}'::text[]) into normalized from unnest(p_platforms) x;
 if cardinality(normalized)<>cardinality(p_platforms) then return jsonb_build_object('state','invalid'); end if;
 payload:=jsonb_build_object('enabled',p_enabled,'enabled_platforms',normalized,'weekly_free_posts',p_weekly,'package_credits',p_credits,'package_diamonds',p_credit_price,'premium_diamonds',p_premium_price,'premium_days',p_premium_days,'premium_facebook_limit',p_facebook_limit);
 select * into prev from public.author_auto_post_system where id=true for update;
 if not found then return jsonb_build_object('state','not_found'); end if;
 select * into prior from public.author_auto_post_system_actions where admin_id=p_admin and request_id=p_request;
 if found then
  if prior.requested<>payload or prior.expected_revision<>p_revision or prior.reason<>trim(p_reason) then return jsonb_build_object('state','conflict'); end if;
  return jsonb_build_object('state','ok','duplicate',true,'settings',to_jsonb(prev)-'id');
 end if;
 if prev.updated_at<>p_revision then return jsonb_build_object('state','stale_settings'); end if;
 update public.author_auto_post_system set enabled=p_enabled,enabled_platforms=normalized,weekly_free_posts=p_weekly,package_credits=p_credits,package_diamonds=p_credit_price,premium_diamonds=p_premium_price,premium_days=p_premium_days,premium_facebook_limit=p_facebook_limit,updated_at=greatest(clock_timestamp(),prev.updated_at+interval '1 microsecond') where id=true returning * into next_row;
 insert into public.author_auto_post_system_actions(admin_id,request_id,reason,expected_revision,requested,previous_settings,resulting_settings) values(p_admin,p_request,trim(p_reason),p_revision,payload,to_jsonb(prev)-'id',to_jsonb(next_row)-'id');
 return jsonb_build_object('state','ok','duplicate',false,'settings',to_jsonb(next_row)-'id');
end;
$$;

revoke all on function public.author_auto_post_global_settings_v1(),public.author_auto_post_global_settings_save_v1(text,uuid,timestamptz,text,boolean,text[],integer,integer,integer,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.author_auto_post_global_settings_v1(),public.author_auto_post_global_settings_save_v1(text,uuid,timestamptz,text,boolean,text[],integer,integer,integer,integer,integer,integer) to service_role;
commit;
