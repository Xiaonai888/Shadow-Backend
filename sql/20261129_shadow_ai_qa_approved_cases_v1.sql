begin;

create table if not exists public.shadow_ai_qa_approved_case_versions (
  version integer primary key check (version between 1 and 2147483646),
  cases jsonb not null check (jsonb_typeof(cases)='array' and jsonb_array_length(cases)<=32 and octet_length(cases::text)<=150000),
  created_by text not null check (char_length(created_by) between 1 and 128),
  created_at timestamptz not null default now()
);
create table if not exists public.shadow_ai_qa_approved_case_state (
  id smallint primary key check (id=1),
  active_version integer not null references public.shadow_ai_qa_approved_case_versions(version)
);
insert into public.shadow_ai_qa_approved_case_versions(version,cases,created_by) values(1,'[]'::jsonb,'system') on conflict(version) do nothing;
insert into public.shadow_ai_qa_approved_case_state(id,active_version) values(1,1) on conflict(id) do nothing;

alter table public.shadow_ai_qa_approved_case_versions enable row level security;
alter table public.shadow_ai_qa_approved_case_state enable row level security;
revoke all on public.shadow_ai_qa_approved_case_versions,public.shadow_ai_qa_approved_case_state from public,anon,authenticated,service_role;

create or replace function public.shadow_ai_qa_approved_cases_read_v1()
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('version',v.version,'cases',v.cases)
  from public.shadow_ai_qa_approved_case_state s join public.shadow_ai_qa_approved_case_versions v on v.version=s.active_version where s.id=1;
$$;

create or replace function public.shadow_ai_qa_approved_cases_publish_v1(p_expected_version integer,p_cases jsonb,p_admin_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_current integer; v_next integer; v_case jsonb; v_ids text[]:=array[]::text[]; v_id text;
begin
  if p_expected_version is null or p_expected_version not between 1 and 2147483645 or p_admin_id is null or char_length(btrim(p_admin_id)) not between 1 and 128 or p_cases is null or jsonb_typeof(p_cases)<>'array' then
    return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
  end if;
  if jsonb_array_length(p_cases)>32 or octet_length(p_cases::text)>150000 then return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID'); end if;
  for v_case in select value from jsonb_array_elements(p_cases) loop
    if jsonb_typeof(v_case)<>'object' or not(v_case ?& array['id','scope','language','question','critical','expected_kind']) or jsonb_typeof(v_case->'id')<>'string' or jsonb_typeof(v_case->'critical')<>'boolean' or jsonb_typeof(v_case->'question')<>'string' or char_length(v_case->>'question') not between 1 and 240 or (v_case->>'scope') not in ('preorder','discover','support','reader','author','account','diamonds','pdf','general') or (v_case->>'language') not in ('km','en','zh','ja','ko') or (v_case->>'expected_kind') not in ('answer','live','unknown','blocked') then
      return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
    end if;
    if jsonb_typeof(v_case->'scope')<>'string' or jsonb_typeof(v_case->'language')<>'string' or jsonb_typeof(v_case->'expected_kind')<>'string' then return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID'); end if;
    v_id:=v_case->>'id';
    if v_id !~ '^[a-zA-Z0-9_-]{1,64}$' or left(v_id,10)='protected_' or v_id=any(v_ids) then return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID'); end if;
    v_ids:=array_append(v_ids,v_id);
    if (v_case->>'expected_kind')='answer' then
      if not(v_case ? 'accepted_answers') or jsonb_typeof(v_case->'accepted_answers')<>'array' or (select count(*) from jsonb_object_keys(v_case))<>7 then return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID'); end if;
      if jsonb_array_length(v_case->'accepted_answers') not between 1 and 5 or exists(select 1 from jsonb_array_elements(v_case->'accepted_answers') a(value) where jsonb_typeof(a.value)<>'string' or char_length(btrim(a.value #>> '{}')) not between 1 and 2000) then return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID'); end if;
    elsif (v_case->>'expected_kind')='live' then
      if not(v_case ? 'expected_live_topic') or jsonb_typeof(v_case->'expected_live_topic')<>'string' or (v_case->>'scope')<>'preorder' or (v_case->>'expected_live_topic') not in ('books','price','stock','delivery','signature','schedule','requirements') or (select count(*) from jsonb_object_keys(v_case))<>7 then return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID'); end if;
    elsif (select count(*) from jsonb_object_keys(v_case))<>6 then return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID'); end if;
  end loop;
  select active_version into v_current from public.shadow_ai_qa_approved_case_state where id=1 for update;
  if not found or v_current<>p_expected_version then return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_CONFLICT'); end if;
  if exists(select 1 from public.shadow_ai_qa_approved_case_versions where version=v_current and cases=p_cases) then return jsonb_build_object('ok',true,'version',v_current,'changed',false); end if;
  v_next:=v_current+1;
  insert into public.shadow_ai_qa_approved_case_versions(version,cases,created_by) values(v_next,p_cases,btrim(p_admin_id));
  update public.shadow_ai_qa_approved_case_state set active_version=v_next where id=1;
  return jsonb_build_object('ok',true,'version',v_next,'changed',true);
end;
$$;
revoke all on function public.shadow_ai_qa_approved_cases_read_v1(),public.shadow_ai_qa_approved_cases_publish_v1(integer,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_qa_approved_cases_read_v1(),public.shadow_ai_qa_approved_cases_publish_v1(integer,jsonb,text) to service_role;
commit;
