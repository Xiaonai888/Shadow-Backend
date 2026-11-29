begin;

create table if not exists public.author_auto_post_facebook_accounts (
 author_id uuid primary key references public.author_pages(id) on delete restrict,
 external_account_id text not null check(external_account_id ~ '^[0-9]{1,40}$'),
 updated_at timestamptz not null default now()
);
create table if not exists public.author_auto_post_facebook_selections (
 author_id uuid primary key references public.author_pages(id) on delete restrict,
 selection_id uuid not null unique default gen_random_uuid(),
 session_hash text not null check(session_hash ~ '^[a-f0-9]{64}$'),
 external_account_id text not null check(external_account_id ~ '^[0-9]{1,40}$'),
 candidates jsonb not null check(jsonb_typeof(candidates)='array'),
 expires_at timestamptz not null
);
create index if not exists author_auto_post_facebook_selection_expiry_idx on public.author_auto_post_facebook_selections(expires_at);
alter table public.author_auto_post_facebook_accounts enable row level security;
alter table public.author_auto_post_facebook_selections enable row level security;
revoke all on public.author_auto_post_facebook_accounts,public.author_auto_post_facebook_selections from public,anon,authenticated;
grant select,insert,update,delete on public.author_auto_post_facebook_accounts,public.author_auto_post_facebook_selections to service_role;

create or replace function public.author_auto_post_facebook_stage_v1(p_user uuid,p_author uuid,p_session text,p_account text,p_candidates jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare sid uuid; n integer; expiry timestamptz;
begin
 if p_user is null or p_author is null or p_session is null or p_session !~ '^[a-f0-9]{64}$' or p_account is null or p_account !~ '^[0-9]{1,40}$' or p_candidates is null or jsonb_typeof(p_candidates)<>'array' then return jsonb_build_object('state','invalid'); end if;
 n:=jsonb_array_length(p_candidates);
 if n>100 or exists(select 1 from jsonb_to_recordset(p_candidates) x(external_id text,display_name text,token_ciphertext text) where external_id is null or external_id !~ '^[0-9]{1,40}$' or display_name is null or char_length(trim(display_name)) not between 1 and 300 or token_ciphertext is null or char_length(token_ciphertext)>100000 or token_ciphertext !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') or (select count(distinct x->>'external_id') from jsonb_array_elements(p_candidates) x)<>n then return jsonb_build_object('state','invalid'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
 if not exists(select 1 from public.author_pages where id=p_author and user_id=p_user and status='active') then return jsonb_build_object('state','not_found'); end if;
 if not exists(select 1 from public.author_auto_post_system where id=true and enabled and 'facebook'=any(enabled_platforms)) then return jsonb_build_object('state','disabled'); end if;
 if exists(select 1 from public.author_auto_post_settings where author_id=p_author and suspended_at is not null and (suspended_until is null or suspended_until>now())) then return jsonb_build_object('state','suspended'); end if;
 if exists(select 1 from public.social_media_connections where owner_type='author' and owner_id=p_author::text and platform='facebook' and status<>'revoked') and not exists(select 1 from public.author_auto_post_facebook_accounts where author_id=p_author and external_account_id=p_account) then return jsonb_build_object('state','account_conflict'); end if;
 delete from public.author_auto_post_facebook_selections where author_id in (select author_id from public.author_auto_post_facebook_selections where expires_at<=now() order by expires_at limit 100 for update skip locked);
 expiry:=clock_timestamp()+interval '10 minutes';
 insert into public.author_auto_post_facebook_selections as old(author_id,session_hash,external_account_id,candidates,expires_at) values(p_author,p_session,p_account,p_candidates,expiry)
 on conflict(author_id) do update set selection_id=gen_random_uuid(),session_hash=excluded.session_hash,external_account_id=excluded.external_account_id,candidates=excluded.candidates,expires_at=excluded.expires_at returning selection_id into sid;
 return jsonb_build_object('state','ok','selection_id',sid,'expires_at',expiry,'pages',coalesce((select jsonb_agg(jsonb_build_object('external_id',x->>'external_id','display_name',x->>'display_name')) from jsonb_array_elements(p_candidates) x),'[]'::jsonb));
end;
$$;

create or replace function public.author_auto_post_facebook_select_v1(p_user uuid,p_author uuid,p_session text,p_selection uuid,p_pages text[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare staged public.author_auto_post_facebook_selections%rowtype; cap integer; premium boolean; existing_count integer; new_count integer; x record; cid uuid; first_id uuid; primary_id uuid; selected_ids uuid[]:='{}';
begin
 if p_user is null or p_author is null or p_selection is null or p_session is null or p_session !~ '^[a-f0-9]{64}$' or p_pages is null or cardinality(p_pages) not between 1 and 5 or exists(select 1 from unnest(p_pages) p where p is null or p !~ '^[0-9]{1,40}$') or (select count(distinct p) from unnest(p_pages) p)<>cardinality(p_pages) then return jsonb_build_object('state','invalid'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
 if not exists(select 1 from public.author_pages where id=p_author and user_id=p_user and status='active') then return jsonb_build_object('state','not_found'); end if;
 select * into staged from public.author_auto_post_facebook_selections where author_id=p_author and selection_id=p_selection and session_hash=p_session and expires_at>clock_timestamp() for update;
 if not found then return jsonb_build_object('state','selection_expired'); end if;
 if exists(select 1 from public.author_auto_post_settings where author_id=p_author and suspended_at is not null and (suspended_until is null or suspended_until>now())) then return jsonb_build_object('state','suspended'); end if;
 select coalesce(m.premium_expires_at>clock_timestamp(),false),s.premium_facebook_limit,m.primary_facebook_connection_id into premium,cap,primary_id from public.author_auto_post_system s left join public.author_auto_post_memberships m on m.author_id=p_author where s.id=true and s.enabled and 'facebook'=any(s.enabled_platforms);
 if not found then return jsonb_build_object('state','disabled'); end if;
 cap:=case when premium then cap else 1 end;
 if cardinality(p_pages)>cap then return jsonb_build_object('state','connection_limit'); end if;
 if (select count(*) from jsonb_to_recordset(staged.candidates) c(external_id text) where external_id=any(p_pages))<>cardinality(p_pages) then return jsonb_build_object('state','invalid'); end if;
 select count(*) into existing_count from public.social_media_connections where owner_type='author' and owner_id=p_author::text and platform='facebook' and status<>'revoked';
 if existing_count>0 and not exists(select 1 from public.author_auto_post_facebook_accounts where author_id=p_author and external_account_id=staged.external_account_id) then return jsonb_build_object('state','account_conflict'); end if;
 select count(*) into new_count from unnest(p_pages) p where not exists(select 1 from public.social_media_connections c where c.owner_type='author' and c.owner_id=p_author::text and c.platform='facebook' and c.external_id=p and c.status<>'revoked');
 if new_count>0 and existing_count+new_count>cap then return jsonb_build_object('state','connection_limit'); end if;
 if existing_count>cap and exists(select 1 from unnest(p_pages) p where not exists(select 1 from public.social_media_connections c join public.author_auto_post_entitled_connections_v1(p_author) e on e.connection_id=c.id where c.owner_type='author' and c.owner_id=p_author::text and c.platform='facebook' and c.external_id=p)) then return jsonb_build_object('state','connection_limit'); end if;
 insert into public.author_auto_post_facebook_accounts(author_id,external_account_id) values(p_author,staged.external_account_id) on conflict(author_id) do update set external_account_id=excluded.external_account_id,updated_at=clock_timestamp();
 for x in select c.* from jsonb_to_recordset(staged.candidates) c(external_id text,display_name text,token_ciphertext text) where c.external_id=any(p_pages) order by array_position(p_pages,c.external_id) loop
  update public.social_media_connections set display_name=trim(x.display_name),token_ciphertext=x.token_ciphertext,token_expires_at=null,status='connected',oauth_refresh_after=null,updated_at=clock_timestamp() where owner_type='author' and owner_id=p_author::text and platform='facebook' and external_id=x.external_id returning id into cid;
  if not found then insert into public.social_media_connections(owner_type,owner_id,platform,external_id,display_name,token_ciphertext,status) values('author',p_author::text,'facebook',x.external_id,trim(x.display_name),x.token_ciphertext,'connected') returning id into cid; end if;
  if first_id is null then first_id:=cid; end if;
  selected_ids:=array_append(selected_ids,cid);
 end loop;
 if primary_id is null or not exists(select 1 from public.social_media_connections where id=primary_id and owner_type='author' and owner_id=p_author::text and platform='facebook' and status<>'revoked') then
  insert into public.author_auto_post_memberships(author_id,primary_facebook_connection_id) values(p_author,first_id) on conflict(author_id) do update set primary_facebook_connection_id=excluded.primary_facebook_connection_id,updated_at=clock_timestamp();
 end if;
 delete from public.author_auto_post_facebook_selections where author_id=p_author and selection_id=p_selection;
 return jsonb_build_object('state','ok','connection_ids',selected_ids);
end;
$$;

create or replace function public.author_auto_post_connection_action_v1(p_user uuid,p_connection uuid,p_action text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a uuid; c public.social_media_connections%rowtype; next_primary uuid;
begin
 if p_user is null or p_connection is null or p_action is null or p_action not in ('pause','resume','disconnect') then return jsonb_build_object('state','invalid'); end if;
 select id into a from public.author_pages where user_id=p_user and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||a::text,0));
 select * into c from public.social_media_connections where id=p_connection and owner_type='author' and owner_id=a::text and status<>'revoked' for update;
 if not found then return jsonb_build_object('state','not_found'); end if;
 if p_action='disconnect' then
  update public.social_media_connections set status='revoked',token_ciphertext=null,token_expires_at=null,oauth_refresh_after=null,updated_at=clock_timestamp() where id=c.id;
  if c.platform='facebook' then
   delete from public.author_auto_post_facebook_selections where author_id=a;
   select id into next_primary from public.social_media_connections where owner_type='author' and owner_id=a::text and platform='facebook' and status<>'revoked' order by created_at,id limit 1;
   update public.author_auto_post_memberships set primary_facebook_connection_id=next_primary,updated_at=clock_timestamp() where author_id=a and primary_facebook_connection_id=c.id;
   if next_primary is null then delete from public.author_auto_post_facebook_accounts where author_id=a; end if;
  end if;
 else
  update public.social_media_connections set author_paused=(p_action='pause'),updated_at=clock_timestamp() where id=c.id;
 end if;
 return jsonb_build_object('state','ok','connection_id',c.id);
end;
$$;
revoke all on function public.author_auto_post_facebook_stage_v1(uuid,uuid,text,text,jsonb),public.author_auto_post_facebook_select_v1(uuid,uuid,text,uuid,text[]),public.author_auto_post_connection_action_v1(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.author_auto_post_facebook_stage_v1(uuid,uuid,text,text,jsonb),public.author_auto_post_facebook_select_v1(uuid,uuid,text,uuid,text[]),public.author_auto_post_connection_action_v1(uuid,uuid,text) to service_role;
commit;
