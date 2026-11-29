begin;

create function public.shadow_ai_academy_run_history_v1(p_before date default null,p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 30 then raise exception 'Invalid Academy history page' using errcode='22023'; end if;
  with candidates as materialized (
    select day,status,cardinality(objective_ids) as question_count,saved_count,started_at,finished_at
    from public.shadow_ai_academy_learning_runs where p_before is null or day<p_before order by day desc limit p_limit+1
  ), page_rows as (select * from candidates order by day desc limit p_limit)
  select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(p) order by day desc) from page_rows p),'[]'::jsonb),'has_more',(select count(*)>p_limit from candidates),'next_before',case when (select count(*)>p_limit from candidates) then (select min(day) from page_rows) else null end) into v_result;
  return v_result;
end;
$$;

create function public.shadow_ai_academy_source_history_v1(p_id uuid,p_before integer default null,p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb;
begin
  if p_id is null or p_limit is null or p_limit not between 1 and 30 or (p_before is not null and p_before<1) then raise exception 'Invalid Academy source history page' using errcode='22023'; end if;
  with candidates as materialized (
    select version,title,category,language,deleted,created_at,jsonb_array_length(chunks) as chunk_count
    from public.shadow_ai_academy_source_versions where source_id=p_id and (p_before is null or version<p_before) order by version desc limit p_limit+1
  ), page_rows as (select * from candidates order by version desc limit p_limit)
  select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(p) order by version desc) from page_rows p),'[]'::jsonb),'has_more',(select count(*)>p_limit from candidates),'next_before',case when (select count(*)>p_limit from candidates) then (select min(version) from page_rows) else null end) into v_result;
  return v_result;
end;
$$;

create function public.shadow_ai_academy_source_rollback_v1(p_id uuid,p_expected_version integer,p_source_version integer,p_admin_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_old public.shadow_ai_academy_source_versions%rowtype; v_kind text;
begin
  if p_id is null or p_expected_version is null or p_source_version is null or p_source_version<1 or p_expected_version<=p_source_version or p_expected_version>=2147483647 or p_admin_id is null or char_length(trim(p_admin_id)) not between 1 and 128 then raise exception 'Invalid Academy rollback' using errcode='22023'; end if;
  select kind into v_kind from public.shadow_ai_academy_sources where id=p_id;
  if not found then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_NOT_FOUND'); end if;
  select * into v_old from public.shadow_ai_academy_source_versions where source_id=p_id and version=p_source_version;
  if not found or v_old.deleted then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_NOT_FOUND'); end if;
  return public.shadow_ai_academy_write_source_v1(p_id,p_expected_version,v_kind,v_old.title,v_old.category,v_old.language,v_old.question,v_old.chunks,p_admin_id,false);
end;
$$;

revoke all on function public.shadow_ai_academy_run_history_v1(date,integer),public.shadow_ai_academy_source_history_v1(uuid,integer,integer),public.shadow_ai_academy_source_rollback_v1(uuid,integer,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_academy_run_history_v1(date,integer),public.shadow_ai_academy_source_history_v1(uuid,integer,integer),public.shadow_ai_academy_source_rollback_v1(uuid,integer,integer,text) to service_role;
commit;
