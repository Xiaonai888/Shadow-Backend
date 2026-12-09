-- Additive migration: keep new submissions disabled until owner verification.
-- Does not execute any payment, claim any job or change existing payout data.
begin;
do $$ begin
  if to_regclass('public.admin_media_jobs_v1') is null or
     to_regprocedure('public.enqueue_story_payout_media_v1(uuid,text,text,text,text,text,integer)') is null or
     to_regprocedure('public.get_admin_media_job_status_v1(uuid)') is null or
     to_regprocedure('public.claim_admin_media_job_v2()') is null or
     to_regprocedure('public.complete_story_payout_media_v2(uuid,uuid,text)') is null or
     to_regprocedure('public.finish_admin_media_job_v1(uuid,uuid,text,text)') is null then
    raise exception 'Apply Batch 1 and Batch 3 migrations first';
  end if;
end $$;
create table if not exists public.admin_media_job_control_v3 (
  singleton boolean primary key default true check (singleton),
  story_payout_enabled boolean not null default false
);
insert into public.admin_media_job_control_v3(singleton,story_payout_enabled)
values(true,false) on conflict(singleton) do nothing;
alter table public.admin_media_job_control_v3 enable row level security;
revoke all on public.admin_media_job_control_v3 from public,anon,authenticated,service_role;

-- Single round trip for one page (max 20 existing rows), including job summaries.
create or replace function public.get_story_payout_media_queue_v3(p_target_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_enabled boolean; v_jobs jsonb;
begin
  if p_target_ids is null or cardinality(p_target_ids)>20 then
    raise exception 'ADMIN_MEDIA_INVALID_QUEUE_PAGE' using errcode='22023';
  end if;
  select story_payout_enabled into v_enabled from public.admin_media_job_control_v3 where singleton;
  select coalesce(jsonb_agg(jsonb_build_object('job_id',j.id,'payout_id',j.target_id,
    'status',j.status,'error_code',j.error_code,'attempt_count',j.attempt_count,
    'lease_expired',coalesce(j.lease_expires_at<=now(),false))), '[]'::jsonb)
    into v_jobs from public.admin_media_jobs_v1 j
    where j.job_type='story_payout_receipt' and j.target_id=any(p_target_ids);
  return jsonb_build_object('background_enabled',coalesce(v_enabled,false),'jobs',v_jobs);
end $$;

-- Gate check and durable enqueue in one DB transaction. Existing jobs are
-- recovered through status even when new submissions are paused.
create or replace function public.enqueue_story_payout_media_v3(
  p_payout_id uuid,p_admin_id text,p_reference text,p_note text,
  p_temp_key text,p_mime text,p_size integer
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_enabled boolean;
begin
  select story_payout_enabled into v_enabled from public.admin_media_job_control_v3 where singleton for share;
  if v_enabled is distinct from true then raise exception 'ADMIN_MEDIA_BACKGROUND_PAUSED'; end if;
  return public.enqueue_story_payout_media_v1(p_payout_id,p_admin_id,p_reference,p_note,p_temp_key,p_mime,p_size);
end $$;
revoke all on function public.get_story_payout_media_queue_v3(uuid[]) from public,anon,authenticated,service_role;
revoke all on function public.enqueue_story_payout_media_v3(uuid,text,text,text,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.get_story_payout_media_queue_v3(uuid[]) to service_role;
grant execute on function public.enqueue_story_payout_media_v3(uuid,text,text,text,text,text,integer) to service_role;
-- All new submissions must use the gated RPC; internal definer can call v1.
revoke execute on function public.enqueue_story_payout_media_v1(uuid,text,text,text,text,text,integer) from service_role;
commit;
