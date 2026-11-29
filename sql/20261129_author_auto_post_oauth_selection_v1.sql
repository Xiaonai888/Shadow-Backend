begin;
set local lock_timeout='5s';
create table if not exists public.author_auto_post_instagram_selections (
 id uuid primary key default gen_random_uuid(),
 author_id uuid not null references public.author_pages(id) on delete cascade,
 session_hash text not null check(session_hash ~ '^[0-9a-f]{64}$'),
 candidates jsonb not null check(jsonb_typeof(candidates)='array' and jsonb_array_length(candidates) between 1 and 100),
 token_expires_at timestamptz not null,
 expires_at timestamptz not null,
 unique(author_id,session_hash)
);
create index if not exists author_auto_post_ig_selection_expiry_idx on public.author_auto_post_instagram_selections(expires_at);
create table if not exists public.author_auto_post_tiktok_refresh (
 connection_id uuid primary key references public.social_media_connections(id) on delete cascade,
 refresh_ciphertext text not null check(char_length(refresh_ciphertext)<=100000 and refresh_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
 refresh_expires_at timestamptz not null,
 updated_at timestamptz not null default clock_timestamp()
);
alter table public.author_auto_post_instagram_selections enable row level security;
alter table public.author_auto_post_tiktok_refresh enable row level security;
revoke all on public.author_auto_post_instagram_selections,public.author_auto_post_tiktok_refresh from public,anon,authenticated;
grant select,insert,update,delete on public.author_auto_post_instagram_selections,public.author_auto_post_tiktok_refresh to service_role;
create or replace function public.author_auto_post_ig_stage_v1(p_user uuid,p_author uuid,p_session text,p_candidates jsonb,p_expires timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a jsonb; sid uuid; deadline timestamptz; safe jsonb;
begin
 if p_session is null or p_session !~ '^[0-9a-f]{64}$' or p_candidates is null or jsonb_typeof(p_candidates)<>'array' or p_expires is null or p_expires<=clock_timestamp()+interval '10 minutes' then return jsonb_build_object('state','invalid'); end if;
 if jsonb_array_length(p_candidates) not between 1 and 100 or exists(select 1 from jsonb_array_elements(p_candidates) e where jsonb_typeof(e)<>'object' or coalesce(e->>'external_id','') !~ '^[0-9]{1,40}$' or char_length(trim(coalesce(e->>'display_name',''))) not between 1 and 300 or char_length(coalesce(e->>'token_ciphertext',''))>100000 or coalesce(e->>'token_ciphertext','') !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') or (select count(distinct e->>'external_id') from jsonb_array_elements(p_candidates) e)<>jsonb_array_length(p_candidates) then return jsonb_build_object('state','invalid'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
 a:=public.author_auto_post_other_access_v1(p_user,'instagram');
 if a->>'state'<>'ok' then return a; end if;
 if a->>'author_id' is distinct from p_author::text then return jsonb_build_object('state','not_found'); end if;
 delete from public.author_auto_post_instagram_selections where id in(select id from public.author_auto_post_instagram_selections where expires_at<=clock_timestamp() order by expires_at limit 100 for update skip locked);
 delete from public.author_auto_post_instagram_selections where author_id=p_author and session_hash=p_session;
 deadline:=clock_timestamp()+interval '10 minutes';
 insert into public.author_auto_post_instagram_selections(author_id,session_hash,candidates,token_expires_at,expires_at) values(p_author,p_session,p_candidates,p_expires,deadline) returning id into sid;
 select jsonb_agg(jsonb_build_object('externalId',e->>'external_id','displayName',e->>'display_name')) into safe from jsonb_array_elements(p_candidates) e;
 return jsonb_build_object('state','ok','selectionId',sid,'expiresAt',deadline,'accounts',safe);
end; $$;
create or replace function public.author_auto_post_ig_select_v1(p_user uuid,p_author uuid,p_session text,p_selection uuid,p_external text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.author_auto_post_instagram_selections%rowtype; candidate jsonb; result jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
 select * into s from public.author_auto_post_instagram_selections where id=p_selection and author_id=p_author and session_hash=p_session and expires_at>clock_timestamp() for update;
 if not found then return jsonb_build_object('state','conflict'); end if;
 select e into candidate from jsonb_array_elements(s.candidates) e where e->>'external_id'=p_external;
 if not found then return jsonb_build_object('state','invalid'); end if;
 result:=public.author_auto_post_other_save_v1(p_user,p_author,'instagram',p_external,candidate->>'display_name',candidate->>'token_ciphertext',s.token_expires_at);
 if result->>'state'='ok' then delete from public.author_auto_post_instagram_selections where id=s.id; end if;
 return result;
end; $$;
create or replace function public.author_auto_post_tiktok_save_v1(p_user uuid,p_author uuid,p_external text,p_name text,p_cipher text,p_expires timestamptz,p_refresh_cipher text,p_refresh_expires timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb; cid uuid;
begin
 if p_refresh_cipher is null or char_length(p_refresh_cipher)>100000 or p_refresh_cipher !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or p_refresh_expires is null or p_refresh_expires<=clock_timestamp() then return jsonb_build_object('state','invalid'); end if;
 result:=public.author_auto_post_other_save_v1(p_user,p_author,'tiktok',p_external,p_name,p_cipher,p_expires);
 if result->>'state'<>'ok' then return result; end if;
 cid:=(result->>'connection_id')::uuid;
 insert into public.author_auto_post_tiktok_refresh(connection_id,refresh_ciphertext,refresh_expires_at) values(cid,p_refresh_cipher,p_refresh_expires) on conflict(connection_id) do update set refresh_ciphertext=excluded.refresh_ciphertext,refresh_expires_at=excluded.refresh_expires_at,updated_at=clock_timestamp();
 return result;
end; $$;
revoke all on function public.author_auto_post_ig_stage_v1(uuid,uuid,text,jsonb,timestamptz),public.author_auto_post_ig_select_v1(uuid,uuid,text,uuid,text),public.author_auto_post_tiktok_save_v1(uuid,uuid,text,text,text,timestamptz,text,timestamptz) from public,anon,authenticated;
grant execute on function public.author_auto_post_ig_stage_v1(uuid,uuid,text,jsonb,timestamptz),public.author_auto_post_ig_select_v1(uuid,uuid,text,uuid,text),public.author_auto_post_tiktok_save_v1(uuid,uuid,text,text,text,timestamptz,text,timestamptz) to service_role;
commit;
