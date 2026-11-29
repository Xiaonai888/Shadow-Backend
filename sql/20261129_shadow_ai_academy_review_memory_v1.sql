begin;

create table public.shadow_ai_academy_review_events (
  id uuid primary key default gen_random_uuid(),
  objective_id text not null references public.shadow_ai_academy_learning_queue(objective_id),
  action text not null check(action in ('approve','reject','retry','revoke')),
  previous_status text not null,
  next_status text not null,
  run_day date,
  lesson jsonb,
  profiles jsonb not null default '[]'::jsonb check(jsonb_typeof(profiles)='array' and jsonb_array_length(profiles)<=5 and octet_length(profiles::text)<=20000),
  admin_id text not null check(char_length(admin_id) between 1 and 128),
  created_at timestamptz not null default now()
);
create index shadow_ai_academy_review_events_objective_idx on public.shadow_ai_academy_review_events(objective_id,created_at desc);

create table public.shadow_ai_academy_reader_profiles (
  language text primary key check(language in ('km','en','zh','ko','ja')),
  objective_id text not null references public.shadow_ai_academy_learning_queue(objective_id) check(objective_id in ('communication.natural_reply','communication.adaptive_tone')),
  version integer not null check(version>=1),
  patterns jsonb not null check(jsonb_typeof(patterns)='array' and jsonb_array_length(patterns) between 2 and 4 and octet_length(patterns::text)<=4000),
  updated_at timestamptz not null default now()
);

create table public.shadow_ai_academy_story_memory (
  story_id uuid primary key,
  source_version text not null check(source_version ~ '^[a-f0-9]{64}$'),
  language text not null check(char_length(language) between 1 and 40),
  summary text check(summary is null or char_length(trim(summary)) between 1 and 600),
  revision integer not null check(revision>=1),
  admin_id text not null check(char_length(admin_id) between 1 and 128),
  updated_at timestamptz not null default now()
);
alter table public.shadow_ai_academy_review_events enable row level security;
alter table public.shadow_ai_academy_reader_profiles enable row level security;
alter table public.shadow_ai_academy_story_memory enable row level security;
revoke all on public.shadow_ai_academy_review_events,public.shadow_ai_academy_reader_profiles,public.shadow_ai_academy_story_memory from public,anon,authenticated,service_role;

create function public.shadow_ai_academy_review_list_v1(p_status text default 'pending_review',p_after text default null,p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb;
begin
  if p_status is null or p_status not in ('pending_review','approved','rejected') or p_limit is null or p_limit not between 1 and 10 or (p_after is not null and char_length(p_after)>121) then raise exception 'Invalid Academy review page' using errcode='22023'; end if;
  with candidates as materialized (
    select objective_id,status,run_day,lesson,updated_at from public.shadow_ai_academy_learning_queue where status=p_status and (p_after is null or objective_id>p_after) order by objective_id limit p_limit+1
  ), page_rows as (select * from candidates order by objective_id limit p_limit)
  select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(p) order by objective_id) from page_rows p),'[]'::jsonb),'has_more',(select count(*)>p_limit from candidates),'next_after',case when (select count(*)>p_limit from candidates) then (select max(objective_id) from page_rows) else null end) into v_result;
  return v_result;
end;
$$;

create function public.shadow_ai_academy_review_v1(p_objective_id text,p_expected_status text,p_expected_day date,p_expected_lesson jsonb,p_action text,p_profiles jsonb,p_admin_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_row public.shadow_ai_academy_learning_queue%rowtype;
  v_status text;
  v_profile jsonb;
  v_lang text;
  v_previous jsonb;
  v_version integer;
begin
  if p_objective_id is null or p_expected_status is null or p_action is null or p_action not in ('approve','reject','retry','revoke') or p_admin_id is null or char_length(trim(p_admin_id)) not between 1 and 128 or p_profiles is null or jsonb_typeof(p_profiles)<>'array' then raise exception 'Invalid Academy review' using errcode='22023'; end if;
  if jsonb_array_length(p_profiles)>5 or octet_length(p_profiles::text)>20000 or (p_action<>'approve' and jsonb_array_length(p_profiles)>0) then raise exception 'Invalid Academy profiles' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(193612606,404);
  select * into v_row from public.shadow_ai_academy_learning_queue where objective_id=p_objective_id for update;
  if not found then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_NOT_FOUND'); end if;
  if v_row.status is distinct from p_expected_status or v_row.run_day is distinct from p_expected_day or v_row.lesson is distinct from p_expected_lesson then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_CONFLICT'); end if;
  v_status:=case when p_action='approve' and v_row.status='pending_review' then 'approved' when p_action='reject' and v_row.status='pending_review' then 'rejected' when p_action='revoke' and v_row.status='approved' then 'rejected' when p_action='retry' and v_row.status='rejected' then 'retry_allowed' else null end;
  if v_status is null then raise exception 'Invalid Academy review transition' using errcode='22023'; end if;
  if jsonb_array_length(p_profiles)>0 and p_objective_id not in ('communication.natural_reply','communication.adaptive_tone') then raise exception 'Unsupported Academy profile' using errcode='22023'; end if;
  if (select count(distinct value->>'language') from jsonb_array_elements(p_profiles))<>jsonb_array_length(p_profiles) then raise exception 'Invalid Academy profile languages' using errcode='22023'; end if;
  for v_profile in select value from jsonb_array_elements(p_profiles) loop
    v_lang:=v_profile->>'language';
    if v_lang is null or v_lang not in ('km','en','zh','ko','ja') or jsonb_typeof(v_profile->'patterns') is distinct from 'array' then raise exception 'Invalid Academy profile' using errcode='22023'; end if;
    if jsonb_array_length(v_profile->'patterns') not between 2 and 4 or exists(select 1 from jsonb_array_elements(v_profile->'patterns') as p(value) where jsonb_typeof(p.value)<>'string' or char_length(trim(p.value#>>'{}')) not between 1 and 200) then raise exception 'Invalid Academy patterns' using errcode='22023'; end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('language',language,'patterns',patterns,'version',version) order by language),'[]'::jsonb) into v_previous from public.shadow_ai_academy_reader_profiles where objective_id=p_objective_id;
  if p_action='revoke' then delete from public.shadow_ai_academy_reader_profiles where objective_id=p_objective_id; end if;
  if p_action='approve' then
    select count(*)+1 into v_version from public.shadow_ai_academy_review_events where objective_id=p_objective_id;
    for v_profile in select value from jsonb_array_elements(p_profiles) loop
      if exists(select 1 from public.shadow_ai_academy_reader_profiles where language=v_profile->>'language') then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_PROFILE_CONFLICT'); end if;
    end loop;
    for v_profile in select value from jsonb_array_elements(p_profiles) loop
      insert into public.shadow_ai_academy_reader_profiles(language,objective_id,version,patterns) values(v_profile->>'language',p_objective_id,v_version,v_profile->'patterns');
    end loop;
  end if;
  update public.shadow_ai_academy_learning_queue set status=v_status,updated_at=now() where objective_id=p_objective_id;
  insert into public.shadow_ai_academy_review_events(objective_id,action,previous_status,next_status,run_day,lesson,profiles,admin_id) values(p_objective_id,p_action,v_row.status,v_status,v_row.run_day,v_row.lesson,case when p_action='revoke' then v_previous else p_profiles end,trim(p_admin_id));
  return jsonb_build_object('ok',true,'objective_id',p_objective_id,'status',v_status);
end;
$$;

create function public.shadow_ai_academy_reader_profiles_v1()
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select coalesce(jsonb_agg(jsonb_build_object('objective_id',p.objective_id,'status','approved','reviewed_for_reader',true,'version',p.version,'language',p.language,'intent','greeting','patterns',p.patterns,'lesson',q.lesson) order by p.language),'[]'::jsonb)
  from public.shadow_ai_academy_reader_profiles p join public.shadow_ai_academy_learning_queue q on q.objective_id=p.objective_id and q.status='approved';
$$;

create function public.shadow_ai_academy_story_memory_read_v1(p_story_id uuid,p_source_version text)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('story_id',story_id,'source_version',source_version,'language',language,'summary',summary,'revision',revision,'status','approved','reviewed_for_reader',true,'spoiler_free',true,'source_kind','public_description') from public.shadow_ai_academy_story_memory where story_id=p_story_id and source_version=p_source_version and summary is not null;
$$;

create function public.shadow_ai_academy_story_memory_write_v1(p_story_id uuid,p_source_version text,p_language text,p_summary text,p_expected_revision integer,p_admin_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_revision integer;
begin
  if p_story_id is null or p_source_version is null or p_source_version !~ '^[a-f0-9]{64}$' or p_language is null or char_length(p_language) not between 1 and 40 or p_summary is null or char_length(trim(p_summary)) not between 1 and 600 or p_expected_revision is null or p_expected_revision not between 0 and 2147483646 or p_admin_id is null or char_length(trim(p_admin_id)) not between 1 and 128 then raise exception 'Invalid Academy story memory' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(193612607,hashtext(p_story_id::text));
  select revision into v_revision from public.shadow_ai_academy_story_memory where story_id=p_story_id for update;
  if coalesce(v_revision,0)<>p_expected_revision then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_CONFLICT'); end if;
  insert into public.shadow_ai_academy_story_memory(story_id,source_version,language,summary,revision,admin_id) values(p_story_id,p_source_version,p_language,trim(p_summary),p_expected_revision+1,trim(p_admin_id)) on conflict(story_id) do update set source_version=excluded.source_version,language=excluded.language,summary=excluded.summary,revision=excluded.revision,admin_id=excluded.admin_id,updated_at=now();
  return jsonb_build_object('ok',true,'story_id',p_story_id,'revision',p_expected_revision+1);
end;
$$;

create function public.shadow_ai_academy_story_memory_revoke_v1(p_story_id uuid,p_expected_revision integer,p_admin_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_row public.shadow_ai_academy_story_memory%rowtype;
begin
  if p_story_id is null or p_expected_revision is null or p_expected_revision not between 1 and 2147483646 or p_admin_id is null or char_length(trim(p_admin_id)) not between 1 and 128 then raise exception 'Invalid Academy story memory' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(193612607,hashtext(p_story_id::text));
  select * into v_row from public.shadow_ai_academy_story_memory where story_id=p_story_id for update;
  if not found then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_NOT_FOUND'); end if;
  if v_row.revision<>p_expected_revision then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_CONFLICT'); end if;
  update public.shadow_ai_academy_story_memory set summary=null,revision=revision+1,admin_id=trim(p_admin_id),updated_at=now() where story_id=p_story_id;
  return jsonb_build_object('ok',true,'story_id',p_story_id,'revision',p_expected_revision+1);
end;
$$;
revoke all on function public.shadow_ai_academy_story_memory_revoke_v1(uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_academy_story_memory_revoke_v1(uuid,integer,text) to service_role;

create function public.shadow_ai_academy_story_memory_revision_v1(p_story_id uuid)
returns integer language sql stable security definer set search_path=pg_catalog,public as $$
  select coalesce((select revision from public.shadow_ai_academy_story_memory where story_id=p_story_id),0);
$$;
revoke all on function public.shadow_ai_academy_story_memory_revision_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_academy_story_memory_revision_v1(uuid) to service_role;

revoke all on function public.shadow_ai_academy_review_list_v1(text,text,integer),public.shadow_ai_academy_review_v1(text,text,date,jsonb,text,jsonb,text),public.shadow_ai_academy_reader_profiles_v1(),public.shadow_ai_academy_story_memory_read_v1(uuid,text),public.shadow_ai_academy_story_memory_write_v1(uuid,text,text,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_academy_review_list_v1(text,text,integer),public.shadow_ai_academy_review_v1(text,text,date,jsonb,text,jsonb,text),public.shadow_ai_academy_reader_profiles_v1(),public.shadow_ai_academy_story_memory_read_v1(uuid,text),public.shadow_ai_academy_story_memory_write_v1(uuid,text,text,text,integer,text) to service_role;
commit;
