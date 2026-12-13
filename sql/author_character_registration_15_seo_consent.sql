-- Run after 13/14 and before the new backend. Existing v3 remains untouched.
-- No extra HTTP endpoint, job, public grants, or table. No existing profile is opted in.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
begin
 if to_regprocedure('public.author_character_action_v3(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text)') is null
 or not exists(select 1 from pg_proc where oid=to_regprocedure('public.author_character_action_v3(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text)') and proargnames[1:12]=array['p_user_id','p_action','p_id','p_request_id','p_payload','p_search','p_page','p_limit','p_related_story_set','p_related_story_id','p_story_title_set','p_story_title'])
 or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='author_registered_characters' and column_name='seo_public_profile_key')
 or not exists(select 1 from pg_trigger where tgrelid='public.author_registered_characters'::regclass and tgname='author_character_seo_clear_profile_consent' and tgenabled in ('O','A'))
 or not exists(select 1 from pg_trigger where tgrelid='public.author_registered_characters'::regclass and tgname='author_character_seo_change' and tgenabled in ('O','A'))
 then raise exception 'CHARACTER_SEO_CONSENT_PREREQUISITES_MISSING'; end if;
end $$;

create or replace function public.author_character_action_v4(
 p_user_id text,p_action text,p_id uuid default null,p_request_id uuid default null,
 p_payload jsonb default null,p_search text default '',p_page integer default 1,p_limit integer default 20,
 p_related_story_set boolean default false,p_related_story_id text default null,
 p_story_title_set boolean default false,p_story_title text default null,
 p_seo_profile_consent boolean default null,p_seo_expected_updated_at timestamptz default null
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
 v_author text; v_existing uuid; v_result jsonb; v_id uuid; v_items jsonb;
 v_ref text; v_key text; v_updated timestamptz; v_enabled boolean;
begin
 if p_action is null or p_action not in ('list','create','update','delete') then raise exception 'CHARACTER_INVALID_ACTION'; end if;
 -- Only explicit permission changes need an additional pre-save lock/check.
 -- The existing v3/v2/v1 path already serializes writes using this same author quota row.
 if p_seo_profile_consent is not null then
  if p_action not in ('create','update') then raise exception 'CHARACTER_SEO_CONSENT_INVALID'; end if;
  select a.id::text into strict v_author from public.author_pages a
    where a.user_id::text=p_user_id and a.status='active';
  insert into public.author_character_quotas(author_id) values(v_author) on conflict do nothing;
  perform 1 from public.author_character_quotas where author_id=v_author for update;
  if p_action='create' then
   select c.id into v_existing from public.author_registered_characters c where c.author_id=v_author and c.create_request_id=p_request_id;
  elsif p_seo_profile_consent then
   -- A delayed/stale offline job cannot re-grant consent after a newer edit or revocation.
   select c.updated_at into v_updated from public.author_registered_characters c
    where c.id=p_id and c.author_id=v_author and c.deleted_at is null for update;
   if not found then raise exception 'CHARACTER_NOT_FOUND'; end if;
   if p_seo_expected_updated_at is null or v_updated is distinct from p_seo_expected_updated_at then
     raise exception 'CHARACTER_SEO_CONSENT_STALE';
   end if;
  end if;
  if p_seo_profile_consent and v_existing is null then
   if p_payload->>'visibility' is distinct from 'public' or not exists(
     select 1 from public.author_pages a join public.users u on u.id=a.user_id
     where a.id::text=v_author and a.status='active' and coalesce(a.admin_status,'active')='active' and u.is_active is true
   ) then raise exception 'CHARACTER_SEO_CONSENT_INVALID'; end if;
  end if;
 end if;

 -- Keep quota, media ownership, story links, title and registration behavior in v3.
 v_result:=public.author_character_action_v3(p_user_id=>p_user_id,p_action=>p_action,p_id=>p_id,p_request_id=>p_request_id,
   p_payload=>p_payload,p_search=>p_search,p_page=>p_page,p_limit=>p_limit,
   p_related_story_set=>p_related_story_set,p_related_story_id=>p_related_story_id,
   p_story_title_set=>p_story_title_set,p_story_title=>p_story_title);
 if v_result->>'ok' is distinct from 'true' then return v_result; end if;
 if p_action='delete' then return v_result; end if;
 if v_author is null then
  select a.id::text into strict v_author from public.author_pages a where a.user_id::text=p_user_id and a.status='active';
 end if;
 if p_action='list' then
  -- Join only the <=20 rows v3 already selected; no new HTTP/RPC or full scan.
  select coalesce(jsonb_agg((x.item-'seo_public_profile_key')||jsonb_build_object(
   'seo_profile_enabled',coalesce(c.seo_public_profile_key is not null and c.payload->>'visibility'='public'
    and c.payload->>'profile_url'='https://character-media.invalid/'||c.seo_public_profile_key,false),
   'updated_at',c.updated_at) order by x.ord),'[]'::jsonb) into v_items
  from jsonb_array_elements(v_result->'items') with ordinality x(item,ord)
  join public.author_registered_characters c on c.id=(x.item->>'id')::uuid and c.author_id=v_author and c.deleted_at is null;
  return jsonb_set(v_result,'{items}',v_items);
 end if;
 v_id:=(v_result->'character'->>'id')::uuid;
 -- A replayed create never reapplies a consent decision to an existing character.
 if p_seo_profile_consent is not null and v_existing is null then
  v_key:=null;
  if p_seo_profile_consent then
   select c.payload->>'profile_url' into strict v_ref from public.author_registered_characters c
    where c.id=v_id and c.author_id=v_author and c.deleted_at is null and c.payload->>'visibility'='public';
   -- Consent applies only to the exact private, attached profile selected in this save.
   if v_ref is distinct from p_payload->>'profile_url' then raise exception 'CHARACTER_SEO_CONSENT_INVALID'; end if;
   select m.object_key into v_key from public.author_character_media m
    where m.character_id=v_id and m.author_id=v_author and m.kind='profile' and m.state='attached'
    and m.url=v_ref and m.bytes between 16 and 204800
    and m.object_key ~ '^author-characters/profile/[a-zA-Z0-9_-]{1,128}/[0-9]{10,17}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'
    and split_part(m.object_key,'/',3)=v_author and v_ref='https://character-media.invalid/'||m.object_key;
   if v_key is null then raise exception 'CHARACTER_SEO_PROFILE_NOT_READY'; end if;
  end if;
  -- No extra write or queue work if the decision is unchanged. Existing trigger handles publication.
  update public.author_registered_characters c set seo_public_profile_key=v_key,updated_at=clock_timestamp()
   where c.id=v_id and c.author_id=v_author and c.deleted_at is null and c.seo_public_profile_key is distinct from v_key;
 end if;
 select coalesce(c.seo_public_profile_key is not null and c.payload->>'visibility'='public'
   and c.payload->>'profile_url'='https://character-media.invalid/'||c.seo_public_profile_key,false),c.updated_at
 into strict v_enabled,v_updated from public.author_registered_characters c where c.id=v_id and c.author_id=v_author and c.deleted_at is null;
 return jsonb_set(v_result,'{character}',(v_result->'character'-'seo_public_profile_key')||jsonb_build_object('seo_profile_enabled',v_enabled,'updated_at',v_updated));
exception when no_data_found then raise exception 'CHARACTER_AUTHOR_REQUIRED'; when too_many_rows then raise exception 'CHARACTER_ACCOUNT_CONFLICT';
end $$;
revoke all on function public.author_character_action_v4(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.author_character_action_v4(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz) to service_role;
commit;
