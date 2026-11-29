begin;
create table if not exists public.author_auto_post_tiktok_drafts (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null unique,
 author_id uuid not null,
 connection_id uuid not null,
 external_id text not null,
 connection_revision timestamptz not null,
 payload jsonb not null check(octet_length(payload::text)<=200000),
 payload_hash text not null check(payload_hash ~ '^[0-9a-f]{64}$'),
 status text not null default 'awaiting_consent' check(status in ('awaiting_consent','submitting','submitted','processing','awaiting_author','published','failed','needs_review','cancelled')),
 expires_at timestamptz not null default (clock_timestamp()+interval '24 hours'),
 consent_at timestamptz,
 publish_id text check(publish_id ~ '^[A-Za-z0-9_.~:-]{1,128}$'),
 last_poll_at timestamptz,
 error_code text check(error_code ~ '^[A-Z0-9_]{1,100}$'),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 foreign key(group_id,author_id) references public.author_auto_post_groups(id,author_id) on delete restrict
);
create index if not exists author_auto_post_tiktok_draft_author_idx on public.author_auto_post_tiktok_drafts(author_id,created_at desc,id);
alter table public.author_auto_post_tiktok_drafts enable row level security;
revoke all on public.author_auto_post_tiktok_drafts from public,anon,authenticated;
grant select,insert,update on public.author_auto_post_tiktok_drafts to service_role;

create or replace function public.author_auto_post_tiktok_stage_v1(p_group uuid,p_claim uuid,p_connection uuid,p_revision timestamptz,p_payload jsonb,p_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; c public.social_media_connections%rowtype; draft_id uuid;
begin
 if p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>200000 or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return jsonb_build_object('state','invalid'); end if;
 select * into g from public.author_auto_post_groups where id=p_group and claim_id=p_claim and status='publishing' and claimed_at>clock_timestamp()-interval '25 minutes';
 if not found then return jsonb_build_object('state','conflict'); end if;
 select * into c from public.social_media_connections where id=p_connection and owner_type='author' and owner_id=g.author_id::text and platform='tiktok' and updated_at=p_revision and status='connected';
 if not found or not exists(select 1 from public.author_auto_post_deliveries where group_id=g.id and connection_id=p_connection and platform='tiktok' and status='publishing') then return jsonb_build_object('state','conflict'); end if;
 insert into public.author_auto_post_tiktok_drafts(group_id,author_id,connection_id,external_id,connection_revision,payload,payload_hash) values(g.id,g.author_id,c.id,c.external_id,c.updated_at,p_payload,p_hash) on conflict(group_id) do nothing returning id into draft_id;
 if draft_id is null then select id into draft_id from public.author_auto_post_tiktok_drafts where group_id=g.id and connection_id=c.id and payload_hash=p_hash and status='awaiting_consent'; end if;
 if draft_id is null then return jsonb_build_object('state','conflict'); end if;
 return jsonb_build_object('state','ok','draft_id',draft_id);
end;
$$;

create or replace function public.author_auto_post_tiktok_read_v1(p_user uuid,p_group uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
select coalesce((select jsonb_build_object('state','ok','id',d.id,'group_id',d.group_id,'author_id',d.author_id,'connection_id',d.connection_id,'display_name',c.display_name,'payload',d.payload,'payload_hash',d.payload_hash,'status',d.status,'expires_at',d.expires_at,'error_code',d.error_code) from public.author_auto_post_tiktok_drafts d join public.author_pages a on a.id=d.author_id and a.user_id=p_user join public.social_media_connections c on c.id=d.connection_id where d.group_id=p_group),' {"state":"not_found"}'::jsonb);
$$;

create or replace function public.author_auto_post_tiktok_begin_v1(p_user uuid,p_id uuid,p_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d public.author_auto_post_tiktok_drafts%rowtype; g public.author_auto_post_groups%rowtype; c public.social_media_connections%rowtype; a uuid;
begin
 select x.author_id into a from public.author_auto_post_tiktok_drafts x join public.author_pages p on p.id=x.author_id and p.user_id=p_user where x.id=p_id;
 if not found then return jsonb_build_object('state','not_found'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||a::text,0));
 select * into d from public.author_auto_post_tiktok_drafts where id=p_id for update;
 if d.status<>'awaiting_consent' or d.payload_hash is distinct from p_hash or d.expires_at<=clock_timestamp() then return jsonb_build_object('state','conflict'); end if;
 select * into g from public.author_auto_post_groups where id=d.group_id and status='needs_review';
 if not found or not exists(select 1 from public.author_auto_post_deliveries where group_id=d.group_id and connection_id=d.connection_id and platform='tiktok' and status='needs_review' and error_code in ('AUTHOR_AUTO_POST_TIKTOK_AWAITING_CONSENT','AUTHOR_AUTO_POST_TIKTOK_STAGE_UNKNOWN')) then return jsonb_build_object('state','conflict'); end if;
 if not exists(select 1 from public.author_auto_post_system where id=true and enabled and 'tiktok'=any(enabled_platforms)) or not exists(select 1 from public.author_auto_post_settings where author_id=a and updated_at=g.settings_revision) or not public.author_auto_post_eligible_v1(a,g.story_id,g.episode_id,g.posting_mode,g.scheduled_at) then return jsonb_build_object('state','disabled'); end if;
 select * into c from public.social_media_connections where id=d.connection_id and owner_type='author' and owner_id=a::text and platform='tiktok' and external_id=d.external_id and updated_at=d.connection_revision and status='connected' and not author_paused and not author_admin_paused and token_ciphertext is not null and (token_expires_at is null or token_expires_at>now());
 if not found or not exists(select 1 from public.author_auto_post_entitled_connections_v1(a) e where e.connection_id=d.connection_id) then return jsonb_build_object('state','conflict'); end if;
 update public.author_auto_post_tiktok_drafts set status='submitting',consent_at=clock_timestamp(),updated_at=clock_timestamp() where id=d.id;
 return jsonb_build_object('state','ok','id',d.id,'author_id',a,'group_id',d.group_id,'connection_id',d.connection_id,'external_id',d.external_id,'token_ciphertext',c.token_ciphertext,'expires_at',d.expires_at,'payload',d.payload,'payload_hash',d.payload_hash);
end;
$$;

create or replace function public.author_auto_post_tiktok_poll_v1(p_user uuid,p_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d public.author_auto_post_tiktok_drafts%rowtype; c public.social_media_connections%rowtype;
begin
 select x.* into d from public.author_auto_post_tiktok_drafts x join public.author_pages a on a.id=x.author_id and a.user_id=p_user where x.id=p_id for update of x;
 if not found then return jsonb_build_object('state','not_found'); end if;
 if d.status not in ('submitted','processing','awaiting_author') or d.publish_id is null or (d.last_poll_at is not null and d.last_poll_at>clock_timestamp()-interval '60 seconds') then return jsonb_build_object('state','conflict'); end if;
 select * into c from public.social_media_connections where id=d.connection_id and owner_type='author' and owner_id=d.author_id::text and platform='tiktok' and external_id=d.external_id and status='connected' and token_ciphertext is not null and (token_expires_at is null or token_expires_at>now());
 if not found then return jsonb_build_object('state','conflict'); end if;
 update public.author_auto_post_tiktok_drafts set last_poll_at=clock_timestamp() where id=d.id;
 return jsonb_build_object('state','ok','id',d.id,'author_id',d.author_id,'external_id',d.external_id,'token_ciphertext',c.token_ciphertext,'publish_id',d.publish_id);
end;
$$;

create or replace function public.author_auto_post_tiktok_result_v1(p_user uuid,p_id uuid,p_status text,p_publish text,p_post text,p_error text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d public.author_auto_post_tiktok_drafts%rowtype; a uuid; delivery_state text;
begin
 select x.author_id into a from public.author_auto_post_tiktok_drafts x join public.author_pages p on p.id=x.author_id and p.user_id=p_user where x.id=p_id;
 if not found then return jsonb_build_object('state','not_found'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||a::text,0));
 select * into d from public.author_auto_post_tiktok_drafts where id=p_id for update;
 if p_status is null or p_status not in ('submitted','processing','awaiting_author','published','failed','needs_review','cancelled') or (p_error is not null and p_error !~ '^[A-Z0-9_]{1,100}$') then return jsonb_build_object('state','invalid'); end if;
 if not exists(select 1 from public.author_auto_post_groups where id=d.group_id and status='needs_review') or not exists(select 1 from public.author_auto_post_deliveries where group_id=d.group_id and connection_id=d.connection_id and platform='tiktok' and status='needs_review') then return jsonb_build_object('state','conflict'); end if;
 if d.status='awaiting_consent' then
  if p_status<>'cancelled' then return jsonb_build_object('state','conflict'); end if;
 elsif d.status='submitting' then
  if p_status not in ('submitted','failed','needs_review') then return jsonb_build_object('state','conflict'); end if;
 elsif d.status in ('submitted','processing','awaiting_author') then
  if p_status not in ('processing','awaiting_author','published','failed') or p_publish is distinct from d.publish_id or (d.status='awaiting_author' and p_status='processing') then return jsonb_build_object('state','conflict'); end if;
 else return jsonb_build_object('state','conflict'); end if;
 if p_status in ('submitted','processing','awaiting_author','published') and (p_publish is null or p_publish !~ '^[A-Za-z0-9_.~:-]{1,128}$') then return jsonb_build_object('state','invalid'); end if;
 if p_status='published' and (p_post is null or (p_post !~ '^[0-9]{1,40}$' and p_post<>('tiktok-publish:'||p_publish))) then return jsonb_build_object('state','invalid'); end if;
 if p_status<>'published' and p_post is not null then return jsonb_build_object('state','invalid'); end if;
 update public.author_auto_post_tiktok_drafts set status=p_status,publish_id=coalesce(p_publish,publish_id),error_code=p_error,updated_at=clock_timestamp() where id=d.id;
 if p_status in ('published','failed','cancelled') then
  delivery_state:=p_status;
  update public.author_auto_post_deliveries set status=delivery_state,external_post_id=p_post,error_code=case when p_status='published' then null else coalesce(p_error,'AUTHOR_AUTO_POST_TIKTOK_CANCELLED') end,updated_at=clock_timestamp() where group_id=d.group_id and connection_id=d.connection_id and platform='tiktok';
  perform public.author_auto_post_settle_v1(d.group_id);
 end if;
 return jsonb_build_object('state','ok','status',p_status);
end;
$$;
create or replace function public.author_auto_post_tiktok_expire_v1()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare selected_id uuid; selected_user uuid; outcome jsonb;
begin
 select d.id,a.user_id into selected_id,selected_user from public.author_auto_post_tiktok_drafts d join public.author_pages a on a.id=d.author_id join public.author_auto_post_groups g on g.id=d.group_id and g.status='needs_review' where d.status='awaiting_consent' and d.expires_at<=clock_timestamp() order by d.expires_at,d.id limit 1;
 if not found then return jsonb_build_object('state','idle'); end if;
 outcome:=public.author_auto_post_tiktok_result_v1(selected_user,selected_id,'cancelled',null,null,'AUTHOR_AUTO_POST_TIKTOK_CONSENT_EXPIRED');
 return outcome;
end;
$$;
create index if not exists author_auto_post_tiktok_consent_expiry_idx on public.author_auto_post_tiktok_drafts(expires_at,id) where status='awaiting_consent';
revoke all on function public.author_auto_post_tiktok_expire_v1() from public,anon,authenticated;
grant execute on function public.author_auto_post_tiktok_expire_v1() to service_role;
revoke all on function public.author_auto_post_tiktok_stage_v1(uuid,uuid,uuid,timestamptz,jsonb,text),public.author_auto_post_tiktok_read_v1(uuid,uuid),public.author_auto_post_tiktok_begin_v1(uuid,uuid,text),public.author_auto_post_tiktok_poll_v1(uuid,uuid),public.author_auto_post_tiktok_result_v1(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.author_auto_post_tiktok_stage_v1(uuid,uuid,uuid,timestamptz,jsonb,text),public.author_auto_post_tiktok_read_v1(uuid,uuid),public.author_auto_post_tiktok_begin_v1(uuid,uuid,text),public.author_auto_post_tiktok_poll_v1(uuid,uuid),public.author_auto_post_tiktok_result_v1(uuid,uuid,text,text,text,text) to service_role;
commit;
