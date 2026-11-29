begin;

create table public.shadow_ai_academy_learning_runs (
  day date primary key,
  status text not null check(status in ('running','completed','partial','failed','abandoned')),
  objective_ids text[] not null check(cardinality(objective_ids) between 1 and 10),
  saved_count integer not null default 0 check(saved_count between 0 and 10),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create table public.shadow_ai_academy_learning_queue (
  objective_id text primary key check(objective_id ~ '^[a-z][a-z0-9_]{0,39}\.[a-z][a-z0-9_]{0,79}$' and objective_id not like 'preorder.%'),
  question_key text not null unique check(question_key ~ '^[0-9a-f]{64}$'),
  curriculum_version integer not null check(curriculum_version between 1 and 2147483646),
  priority integer not null check(priority between 0 and 300),
  status text not null check(status in ('queued','in_progress','pending_review','approved','covered','rejected','retry_allowed')),
  run_day date references public.shadow_ai_academy_learning_runs(day),
  lesson jsonb check(lesson is null or (jsonb_typeof(lesson)='object' and octet_length(lesson::text)<=24000 and lesson->>'objective_id'=objective_id)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(status not in ('pending_review','approved') or lesson is not null),
  check(status<>'in_progress' or run_day is not null)
);
create index shadow_ai_academy_learning_queue_pick_idx on public.shadow_ai_academy_learning_queue(priority desc,objective_id) where status='queued';
alter table public.shadow_ai_academy_learning_queue enable row level security;
alter table public.shadow_ai_academy_learning_runs enable row level security;
revoke all on public.shadow_ai_academy_learning_queue,public.shadow_ai_academy_learning_runs from public,anon,authenticated,service_role;

create function public.shadow_ai_academy_learning_state_v1()
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('records',coalesce(jsonb_agg(jsonb_build_object('objective_id',objective_id,'question_key',question_key,'status',status) order by objective_id),'[]'::jsonb),'queue_size',count(*) filter(where status in ('queued','in_progress')))
  from public.shadow_ai_academy_learning_queue;
$$;

create function public.shadow_ai_academy_enqueue_v1(p_questions jsonb)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_capacity integer;
  v_total integer;
  v_inserted integer:=0;
  v_changed integer;
  v_row record;
begin
  if p_questions is null or jsonb_typeof(p_questions)<>'array' then raise exception 'Invalid Academy queue' using errcode='22023'; end if;
  if jsonb_array_length(p_questions)>10 or octet_length(p_questions::text)>10000 then raise exception 'Invalid Academy queue' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(193612606, 404);
  select 30-count(*) filter(where status in ('queued','in_progress')),count(*) into v_capacity,v_total from public.shadow_ai_academy_learning_queue;
  for v_row in select * from jsonb_to_recordset(p_questions) as x(objective_id text,question_key text,curriculum_version integer,priority integer) order by priority desc,objective_id loop
    exit when v_capacity<=0;
    if v_row.objective_id is null or v_row.question_key is null or v_row.curriculum_version is null or v_row.priority is null then raise exception 'Invalid Academy queue row' using errcode='22023'; end if;
    update public.shadow_ai_academy_learning_queue set status='queued',priority=v_row.priority,run_day=null,lesson=null,updated_at=now()
      where objective_id=v_row.objective_id and question_key=v_row.question_key and curriculum_version=v_row.curriculum_version and status='retry_allowed';
    get diagnostics v_changed=row_count;
    if v_changed=0 and v_total<1000 then
      insert into public.shadow_ai_academy_learning_queue(objective_id,question_key,curriculum_version,priority,status)
      values(v_row.objective_id,v_row.question_key,v_row.curriculum_version,v_row.priority,'queued') on conflict do nothing;
      get diagnostics v_changed=row_count;
      v_total:=v_total+v_changed;
    end if;
    v_capacity:=v_capacity-v_changed;
    v_inserted:=v_inserted+v_changed;
  end loop;
  return v_inserted;
end;
$$;

create function public.shadow_ai_academy_claim_batch_v1(p_day date,p_limit integer default 10,p_covered_ids text[] default array[]::text[],p_excluded_ids text[] default array[]::text[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_ids text[];
  v_rows jsonb;
  v_local timestamp:=clock_timestamp() at time zone 'Asia/Phnom_Penh';
begin
  if p_day is null or p_day<>v_local::date or extract(hour from v_local)<>2 or p_limit is null or p_limit not between 1 and 10 or p_covered_ids is null or p_excluded_ids is null or cardinality(p_covered_ids)>1000 or cardinality(p_excluded_ids)>1000 or array_position(p_covered_ids,null) is not null or array_position(p_excluded_ids,null) is not null then raise exception 'Invalid Academy learning window' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(193612606,404);
  if exists(select 1 from public.shadow_ai_academy_learning_runs where day=p_day) then return jsonb_build_object('status','already_claimed','questions','[]'::jsonb); end if;
  update public.shadow_ai_academy_learning_runs set status='abandoned',finished_at=now() where day<p_day and status='running';
  update public.shadow_ai_academy_learning_queue set status='queued',run_day=null,updated_at=now() where status='in_progress' and run_day<p_day;
  update public.shadow_ai_academy_learning_queue set status='covered',run_day=null,updated_at=now() where status='queued' and objective_id=any(p_covered_ids);
  select array_agg(objective_id order by priority desc,objective_id) into v_ids from (select objective_id,priority from public.shadow_ai_academy_learning_queue where status='queued' and not (objective_id=any(p_excluded_ids)) order by priority desc,objective_id limit p_limit) q;
  if coalesce(cardinality(v_ids),0)=0 then return jsonb_build_object('status','nothing_to_learn','questions','[]'::jsonb); end if;
  insert into public.shadow_ai_academy_learning_runs(day,status,objective_ids) values(p_day,'running',v_ids);
  update public.shadow_ai_academy_learning_queue set status='in_progress',run_day=p_day,updated_at=now() where objective_id=any(v_ids);
  select jsonb_agg(jsonb_build_object('objective_id',objective_id,'question_key',question_key,'curriculum_version',curriculum_version) order by priority desc,objective_id) into v_rows from public.shadow_ai_academy_learning_queue where objective_id=any(v_ids);
  return jsonb_build_object('status','claimed','questions',v_rows);
end;
$$;

create function public.shadow_ai_academy_finish_batch_v1(p_day date,p_lessons jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_run public.shadow_ai_academy_learning_runs%rowtype;
  v_item jsonb;
  v_saved integer:=0;
  v_changed integer;
  v_status text;
begin
  if p_day is null or p_lessons is null or jsonb_typeof(p_lessons)<>'array' then raise exception 'Invalid Academy result' using errcode='22023'; end if;
  if jsonb_array_length(p_lessons)>10 or octet_length(p_lessons::text)>240000 then raise exception 'Invalid Academy result' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(193612606,404);
  select * into v_run from public.shadow_ai_academy_learning_runs where day=p_day;
  if not found or v_run.status<>'running' then return jsonb_build_object('status','not_running','saved',0); end if;
  for v_item in select value from jsonb_array_elements(p_lessons) loop
    if jsonb_typeof(v_item)<>'object' or v_item->>'objective_id' is null or octet_length(v_item::text)>24000 or not (v_item->>'objective_id'=any(v_run.objective_ids)) then raise exception 'Invalid Academy lesson' using errcode='22023'; end if;
    update public.shadow_ai_academy_learning_queue set lesson=v_item,status='pending_review',updated_at=now() where objective_id=v_item->>'objective_id' and run_day=p_day and status='in_progress';
    get diagnostics v_changed=row_count;
    if v_changed<>1 then raise exception 'Duplicate or unclaimed Academy lesson' using errcode='22023'; end if;
    v_saved:=v_saved+1;
  end loop;
  update public.shadow_ai_academy_learning_queue set status='queued',run_day=null,updated_at=now() where run_day=p_day and status='in_progress';
  v_status:=case when v_saved=cardinality(v_run.objective_ids) then 'completed' when v_saved>0 then 'partial' else 'failed' end;
  update public.shadow_ai_academy_learning_runs set status=v_status,saved_count=v_saved,finished_at=now() where day=p_day;
  return jsonb_build_object('status',v_status,'saved',v_saved);
end;
$$;

revoke all on function public.shadow_ai_academy_learning_state_v1(),public.shadow_ai_academy_enqueue_v1(jsonb),public.shadow_ai_academy_claim_batch_v1(date,integer,text[],text[]),public.shadow_ai_academy_finish_batch_v1(date,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_academy_learning_state_v1(),public.shadow_ai_academy_enqueue_v1(jsonb),public.shadow_ai_academy_claim_batch_v1(date,integer,text[],text[]),public.shadow_ai_academy_finish_batch_v1(date,jsonb) to service_role;
commit;
