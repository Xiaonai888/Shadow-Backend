begin;

create table public.shadow_ai_academy_sources (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('document','qa')),
  current_version integer not null check (current_version >= 1),
  updated_at timestamptz not null default now()
);

create table public.shadow_ai_academy_source_versions (
  source_id uuid not null references public.shadow_ai_academy_sources(id),
  version integer not null check (version >= 1),
  title text not null check (char_length(title) between 1 and 200),
  category text not null check (category in ('communication','reasoning','story','recommendation','support','search','author','language','general','safety','platform','shopping')),
  language text not null check (language in ('km','en','zh','ko','ja','multi')),
  question text check (question is null or char_length(question) between 1 and 1000),
  chunks jsonb not null check (jsonb_typeof(chunks) = 'array' and jsonb_array_length(chunks) <= 64 and octet_length(chunks::text) <= 200000),
  deleted boolean not null default false,
  admin_id text not null check (char_length(admin_id) between 1 and 128),
  created_at timestamptz not null default now(),
  primary key (source_id,version),
  check ((deleted and jsonb_array_length(chunks)=0) or (not deleted and jsonb_array_length(chunks)>0))
);

alter table public.shadow_ai_academy_sources enable row level security;
alter table public.shadow_ai_academy_source_versions enable row level security;
revoke all on public.shadow_ai_academy_sources,public.shadow_ai_academy_source_versions from public,anon,authenticated,service_role;

create function public.shadow_ai_academy_write_source_v1(p_id uuid,p_expected_version integer,p_kind text,p_title text,p_category text,p_language text,p_question text,p_chunks jsonb,p_admin_id text,p_delete boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_id uuid := p_id;
  v_version integer;
  v_kind text;
  v_old public.shadow_ai_academy_source_versions%rowtype;
begin
  if p_expected_version is null or p_expected_version < 0 or p_admin_id is null or char_length(trim(p_admin_id)) not between 1 and 128 or p_delete is null then
    raise exception 'Invalid Academy source' using errcode='22023';
  end if;
  if p_id is null then
    if p_expected_version <> 0 or p_delete or p_kind is null or p_kind not in ('document','qa') then
      raise exception 'Invalid Academy source creation' using errcode='22023';
    end if;
    v_kind := p_kind;
    v_version := 1;
  else
    select current_version,kind into v_version,v_kind from public.shadow_ai_academy_sources where id=p_id for update;
    if not found then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_NOT_FOUND'); end if;
    if v_version <> p_expected_version then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_CONFLICT'); end if;
    select * into strict v_old from public.shadow_ai_academy_source_versions where source_id=p_id and version=v_version;
    if v_old.deleted then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_NOT_FOUND'); end if;
    if p_delete then
      p_title:=v_old.title; p_category:=v_old.category; p_language:=v_old.language; p_question:=v_old.question; p_chunks:='[]'::jsonb;
    elsif p_kind is distinct from v_kind then
      raise exception 'Source kind cannot change' using errcode='22023';
    end if;
    v_version:=v_version+1;
  end if;
  if p_title is null or char_length(trim(p_title)) not between 1 and 200 or p_category is null or p_category not in ('communication','reasoning','story','recommendation','support','search','author','language','general','safety','platform','shopping') or p_language is null or p_language not in ('km','en','zh','ko','ja','multi') or (v_kind='qa' and (p_question is null or char_length(trim(p_question)) not between 1 and 1000)) or (v_kind='document' and p_question is not null) or p_chunks is null or jsonb_typeof(p_chunks)<>'array' then
    raise exception 'Invalid Academy knowledge' using errcode='22023';
  end if;
  if (not p_delete and jsonb_array_length(p_chunks) not between 1 and 64) or (p_delete and jsonb_array_length(p_chunks)<>0) or octet_length(p_chunks::text)>200000 or exists(select 1 from jsonb_array_elements(p_chunks) as c(value) where jsonb_typeof(c.value)<>'string' or char_length(trim(c.value #>> '{}')) not between 1 and 1600) then
    raise exception 'Invalid Academy chunks' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.shadow_ai_academy_sources(kind,current_version) values(v_kind,v_version) returning id into v_id;
  else
    update public.shadow_ai_academy_sources set current_version=v_version,updated_at=now() where id=v_id;
  end if;
  insert into public.shadow_ai_academy_source_versions(source_id,version,title,category,language,question,chunks,deleted,admin_id)
  values(v_id,v_version,trim(p_title),p_category,p_language,p_question,p_chunks,p_delete,trim(p_admin_id));
  return jsonb_build_object('ok',true,'id',v_id,'version',v_version,'deleted',p_delete);
end;
$$;

create function public.shadow_ai_academy_read_source_v1(p_id uuid,p_version integer default null)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('id',s.id,'kind',s.kind,'current_version',s.current_version,'version',v.version,'title',v.title,'category',v.category,'language',v.language,'question',v.question,'chunks',v.chunks,'deleted',v.deleted,'created_at',v.created_at)
  from public.shadow_ai_academy_sources s join public.shadow_ai_academy_source_versions v on v.source_id=s.id and v.version=coalesce(p_version,s.current_version)
  where s.id=p_id;
$$;

create function public.shadow_ai_academy_list_sources_v1(p_after uuid default null,p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 30 then raise exception 'Invalid Academy page' using errcode='22023'; end if;
  with candidates as materialized (
    select s.id,s.kind,v.version,v.title,v.category,v.language,s.updated_at,jsonb_array_length(v.chunks) as chunk_count
    from public.shadow_ai_academy_sources s join public.shadow_ai_academy_source_versions v on v.source_id=s.id and v.version=s.current_version
    where not v.deleted and (p_after is null or s.id>p_after)
    order by s.id limit p_limit+1
  ), page_rows as (select * from candidates order by id limit p_limit)
  select jsonb_build_object('sources',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from page_rows p),'[]'::jsonb),'has_more',(select count(*)>p_limit from candidates),'next_after',case when (select count(*)>p_limit from candidates) then (select id from page_rows order by id desc limit 1) else null end) into v_result;
  return v_result;
end;
$$;

revoke all on function public.shadow_ai_academy_write_source_v1(uuid,integer,text,text,text,text,text,jsonb,text,boolean) from public,anon,authenticated,service_role;
revoke all on function public.shadow_ai_academy_read_source_v1(uuid,integer) from public,anon,authenticated,service_role;
revoke all on function public.shadow_ai_academy_list_sources_v1(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_academy_write_source_v1(uuid,integer,text,text,text,text,text,jsonb,text,boolean) to service_role;
grant execute on function public.shadow_ai_academy_read_source_v1(uuid,integer) to service_role;
grant execute on function public.shadow_ai_academy_list_sources_v1(uuid,integer) to service_role;
commit;
