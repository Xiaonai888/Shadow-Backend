begin;

create or replace function public.shadow_ai_qa_publish_v1(p_expected_version integer,p_entries jsonb,p_admin_id text,p_source_version integer default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_current integer;
  v_next integer;
  v_entries jsonb;
  v_row jsonb;
begin
  if p_expected_version is null or p_expected_version not between 1 and 2147483646 or p_admin_id is null or char_length(btrim(p_admin_id)) not between 1 and 128 or p_entries is null or jsonb_typeof(p_entries)<>'array' then
    return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
  end if;
  if jsonb_array_length(p_entries)>500 or octet_length(p_entries::text)>1048576 then
    return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
  end if;
  for v_row in select value from jsonb_array_elements(p_entries) loop
    if jsonb_typeof(v_row)<>'object' then
      return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
    end if;
    if not (v_row ?& array['id','scope','language','question','variants','answer_kind','answer','live_topic']) or (select count(*) from jsonb_object_keys(v_row))<>8
      or jsonb_typeof(v_row->'id')<>'string' or v_row->>'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(v_row->'scope')<>'string' or v_row->>'scope' not in ('preorder','discover','support','reader','author','account','diamonds','pdf','general')
      or jsonb_typeof(v_row->'language')<>'string' or v_row->>'language' not in ('km','en','zh','ja','ko')
      or jsonb_typeof(v_row->'question')<>'string' or char_length(btrim(v_row->>'question')) not between 1 and 240
      or jsonb_typeof(v_row->'variants')<>'array' or jsonb_typeof(v_row->'answer_kind')<>'string' then
      return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
    end if;
    if jsonb_array_length(v_row->'variants')>5 or exists(select 1 from jsonb_array_elements(v_row->'variants') a(value) where jsonb_typeof(a.value)<>'string' or char_length(btrim(a.value #>> '{}')) not between 1 and 240) then
      return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
    end if;
    if not ((v_row->>'answer_kind'='informational' and jsonb_typeof(v_row->'answer')='string' and char_length(btrim(v_row->>'answer')) between 1 and 2000 and v_row->'live_topic'='null'::jsonb)
      or (v_row->>'answer_kind'='live' and v_row->>'scope'='preorder' and v_row->'answer'='null'::jsonb and jsonb_typeof(v_row->'live_topic')='string' and v_row->>'live_topic' in ('books','price','stock','delivery','signature','schedule','requirements'))) then
      return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
    end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_entries) a(value) group by a.value->>'id' having count(*)>1) then
    return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
  end if;
  select active_version into v_current from public.shadow_ai_qa_state where id=1 for update;
  if not found or v_current<>p_expected_version then
    return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_CONFLICT');
  end if;
  if p_source_version is not null and (p_source_version<1 or p_source_version>=v_current or not exists(select 1 from public.shadow_ai_qa_versions where version=p_source_version and entries=p_entries)) then
    return jsonb_build_object('ok',false,'code','SHADOW_AI_QA_INVALID');
  end if;
  select entries into strict v_entries from public.shadow_ai_qa_versions where version=v_current;
  if v_entries=p_entries then
    return jsonb_build_object('ok',true,'version',v_current,'changed',false);
  end if;
  v_next:=v_current+1;
  insert into public.shadow_ai_qa_versions(version,entries,created_by,source_version) values(v_next,p_entries,btrim(p_admin_id),p_source_version);
  update public.shadow_ai_qa_state set active_version=v_next where id=1;
  return jsonb_build_object('ok',true,'version',v_next,'changed',true);
end;
$$;

create or replace function public.shadow_ai_qa_history_v1(p_before integer default null,p_limit integer default 20)
returns jsonb language plpgsql stable set search_path=pg_catalog,public as $$
declare v_result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 30 or (p_before is not null and p_before<1) then raise exception 'Invalid knowledge history page' using errcode='22023'; end if;
  with candidates as materialized (
    select version,created_at,source_version,created_by,jsonb_array_length(entries) as entry_count
    from public.shadow_ai_qa_versions where p_before is null or version<p_before order by version desc limit p_limit+1
  ), page_rows as (select * from candidates order by version desc limit p_limit)
  select jsonb_build_object('versions',coalesce((select jsonb_agg(to_jsonb(p) order by p.version desc) from page_rows p),'[]'::jsonb),'has_more',(select count(*)>p_limit from candidates),'next_before',case when (select count(*)>p_limit from candidates) then (select min(version) from page_rows) else null end) into v_result;
  return v_result;
end;
$$;

revoke all on function public.shadow_ai_qa_publish_v1(integer,jsonb,text,integer) from public,anon,authenticated,service_role;
revoke all on function public.shadow_ai_qa_history_v1(integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_qa_publish_v1(integer,jsonb,text,integer) to service_role;
grant execute on function public.shadow_ai_qa_history_v1(integer,integer) to service_role;
commit;
