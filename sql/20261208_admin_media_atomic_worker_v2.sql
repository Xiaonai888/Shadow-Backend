-- Additive worker migration. No payment is executed by running this file.
-- Requires the Batch 1 queue and the existing atomic settlement RPC.
begin;
do $$ begin
  if to_regclass('public.admin_media_jobs_v1') is null or
     to_regprocedure('public.finish_admin_media_job_v1(uuid,uuid,text,text)') is null or
     to_regprocedure('public.confirm_story_payout_r2_v2(uuid,text,text,text,text)') is null then
    raise exception 'Apply Batch 1 and verify the existing payout settlement RPC first';
  end if;
end; $$;

-- Only the new worker uses this claim. A fresh lease fences every recovery.
-- A crashed worker can be reclaimed because completion and settlement below
-- are committed atomically and stale leases cannot enter the settlement RPC.
create or replace function public.claim_admin_media_job_v2()
returns setof public.admin_media_jobs_v1
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.admin_media_jobs_v1
     set status='failed',lease_id=null,lease_expires_at=null,
         finished_at=clock_timestamp(),updated_at=clock_timestamp(),
         error_code='LEASE_ATTEMPTS_EXHAUSTED'
   where job_type='story_payout_receipt' and status='processing'
     and lease_expires_at<=clock_timestamp() and attempt_count>=5;
  return query
    with candidate as (
      select j.id from public.admin_media_jobs_v1 j
      where j.job_type='story_payout_receipt' and j.attempt_count<5 and
        ((j.status='queued' and j.available_at<=clock_timestamp()) or
         (j.status='processing' and j.lease_expires_at<=clock_timestamp()))
      order by j.available_at,j.created_at,j.id
      for update skip locked limit 1
    )
    update public.admin_media_jobs_v1 j set
      status='processing', attempt_count=j.attempt_count+1,
      lease_id=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '5 minutes',
      updated_at=clock_timestamp(),error_code=null
    from candidate c where j.id=c.id returning j.*;
end; $$;

-- Same transaction and same financial RPC as the current workflow.
-- Do not call this unless the private R2 object has been verified/promoted.
create or replace function public.complete_story_payout_media_v2(
  p_job_id uuid,p_lease_id uuid,p_receipt_path text
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_target uuid; v_job public.admin_media_jobs_v1%rowtype;
  v_p public.author_payouts%rowtype; v_result jsonb;
begin
  select target_id into v_target from public.admin_media_jobs_v1
    where id=p_job_id and job_type='story_payout_receipt';
  if not found then raise exception 'ADMIN_MEDIA_JOB_NOT_FOUND'; end if;
  -- Match the existing settlement lock order: advisory -> payout -> job.
  perform pg_advisory_xact_lock(94002,1);
  select * into v_p from public.author_payouts where id=v_target for update;
  if not found then raise exception 'ADMIN_MEDIA_PAYOUT_NOT_FOUND'; end if;
  select * into v_job from public.admin_media_jobs_v1 where id=p_job_id for update;
  if not found or v_job.status is distinct from 'processing' or
     v_job.lease_id is distinct from p_lease_id or p_lease_id is null or
     v_job.lease_expires_at<=clock_timestamp() then
    raise exception 'ADMIN_MEDIA_STALE_LEASE';
  end if;
  if v_job.target_id is distinct from v_target or
     v_p.transfer_recorded_at is null or
     v_p.transfer_reference is distinct from v_job.transfer_reference or
     v_p.status not in ('awaiting_receipt','paid') or v_p.status is null then
    raise exception 'ADMIN_MEDIA_TRANSFER_MISMATCH';
  end if;
  if p_receipt_path is null or p_receipt_path !~
     ('^payouts/'||v_target::text||'/r2-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp)$') or
     (v_job.receipt_path is not null and v_job.receipt_path is distinct from p_receipt_path) or
     (v_p.receipt_path is not null and v_p.receipt_path is distinct from p_receipt_path) then
    raise exception 'ADMIN_MEDIA_RECEIPT_CONFLICT';
  end if;
  v_result := public.confirm_story_payout_r2_v2(v_target,p_receipt_path,
      v_job.transfer_reference,v_job.admin_id,v_job.admin_note);
  if (v_result->>'ok') is distinct from 'true' or
     (v_result->>'payout_id') is distinct from v_target::text or
     not exists (select 1 from public.author_payouts p where p.id=v_target and
       p.status='paid' and p.paid_at is not null and p.receipt_path=p_receipt_path and
       p.transfer_reference=v_job.transfer_reference) then
    raise exception 'ADMIN_MEDIA_PAYMENT_NOT_CONFIRMED';
  end if;
  update public.admin_media_jobs_v1 set status='done',receipt_path=p_receipt_path,
    lease_id=null,lease_expires_at=null,finished_at=clock_timestamp(),
    updated_at=clock_timestamp(),error_code=null where id=p_job_id;
  return v_result;
end; $$;

revoke all on function public.claim_admin_media_job_v2() from public,anon,authenticated,service_role;
revoke all on function public.complete_story_payout_media_v2(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.claim_admin_media_job_v2() to service_role;
grant execute on function public.complete_story_payout_media_v2(uuid,uuid,text) to service_role;
commit;
