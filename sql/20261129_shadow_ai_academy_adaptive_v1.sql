begin;
create table public.shadow_ai_academy_personality (
 id smallint primary key check(id=1),
 revision integer not null default 1 check(revision>=1),
 settings jsonb not null,
 updated_at timestamptz not null default now(),
 updated_by text
);
insert into public.shadow_ai_academy_personality(id,settings) values(1,'{"tone":"friendly","length":"auto","emoji":false,"humor":false,"follow_up":true}'::jsonb);
create table public.shadow_ai_academy_assessments (
 skill text primary key check(skill in ('communication','reasoning','story','recommendation','support','search','author','language','general','emotion','memory','safety','shopping','platform')),
 score integer not null check(score in (0,25,50,75,100)),
 revision integer not null check(revision>=1),
 assessed_at timestamptz not null default now(),
 assessed_by text not null
);
alter table public.shadow_ai_academy_personality enable row level security;
alter table public.shadow_ai_academy_assessments enable row level security;
revoke all on table public.shadow_ai_academy_personality,public.shadow_ai_academy_assessments from public,anon,authenticated,service_role;
create function public.shadow_ai_academy_personality_read_v1() returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 select jsonb_build_object('revision',revision,'settings',settings) from public.shadow_ai_academy_personality where id=1;
$$;
create function public.shadow_ai_academy_personality_write_v1(p_expected_revision integer,p_settings jsonb,p_admin_id text) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_revision integer;
begin
 if p_expected_revision is null or p_expected_revision not between 1 and 2147483646 or p_admin_id is null or char_length(trim(p_admin_id)) not between 1 and 128 or p_settings is null or jsonb_typeof(p_settings)<>'object' then raise exception 'Invalid Academy personality' using errcode='22023'; end if;
 if not (p_settings ?& array['tone','length','emoji','humor','follow_up']) or (p_settings - array['tone','length','emoji','humor','follow_up'])<>'{}'::jsonb or jsonb_typeof(p_settings->'tone')<>'string' or jsonb_typeof(p_settings->'length')<>'string' or p_settings->>'tone' not in ('friendly','professional','playful') or p_settings->>'length' not in ('auto','concise','detailed') or jsonb_typeof(p_settings->'emoji')<>'boolean' or jsonb_typeof(p_settings->'humor')<>'boolean' or jsonb_typeof(p_settings->'follow_up')<>'boolean' then raise exception 'Invalid Academy personality' using errcode='22023'; end if;
 update public.shadow_ai_academy_personality set revision=revision+1,settings=p_settings,updated_at=clock_timestamp(),updated_by=trim(p_admin_id) where id=1 and revision=p_expected_revision returning revision into v_revision;
 if not found then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_CONFLICT'); end if;
 return jsonb_build_object('ok',true,'revision',v_revision,'settings',p_settings);
end;
$$;
create function public.shadow_ai_academy_assessments_read_v1() returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 select coalesce(jsonb_agg(jsonb_build_object('skill',skill,'score',score,'revision',revision,'assessed_at',assessed_at) order by skill),'[]'::jsonb) from public.shadow_ai_academy_assessments;
$$;
create function public.shadow_ai_academy_assessment_write_v1(p_skill text,p_score integer,p_expected_revision integer,p_admin_id text) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.shadow_ai_academy_assessments%rowtype;
begin
 if p_skill is null or p_skill not in ('communication','reasoning','story','recommendation','support','search','author','language','general','emotion','memory','safety','shopping','platform') or p_score is null or p_score not in (0,25,50,75,100) or p_expected_revision is null or p_expected_revision not between 0 and 2147483646 or p_admin_id is null or char_length(trim(p_admin_id)) not between 1 and 128 then raise exception 'Invalid Academy assessment' using errcode='22023'; end if;
 if p_expected_revision=0 then
  insert into public.shadow_ai_academy_assessments(skill,score,revision,assessed_by) values(p_skill,p_score,1,trim(p_admin_id)) on conflict(skill) do nothing returning * into r;
 else
  update public.shadow_ai_academy_assessments set score=p_score,revision=revision+1,assessed_at=clock_timestamp(),assessed_by=trim(p_admin_id) where skill=p_skill and revision=p_expected_revision returning * into r;
 end if;
 if not found then return jsonb_build_object('ok',false,'code','SHADOW_AI_ACADEMY_CONFLICT'); end if;
 return jsonb_build_object('ok',true,'row',jsonb_build_object('skill',r.skill,'score',r.score,'revision',r.revision,'assessed_at',r.assessed_at));
end;
$$;
revoke all on function public.shadow_ai_academy_personality_read_v1(),public.shadow_ai_academy_personality_write_v1(integer,jsonb,text),public.shadow_ai_academy_assessments_read_v1(),public.shadow_ai_academy_assessment_write_v1(text,integer,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_academy_personality_read_v1(),public.shadow_ai_academy_personality_write_v1(integer,jsonb,text),public.shadow_ai_academy_assessments_read_v1(),public.shadow_ai_academy_assessment_write_v1(text,integer,integer,text) to service_role;
commit;
