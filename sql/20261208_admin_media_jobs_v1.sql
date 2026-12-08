-- Batch 1: durable admin media queue foundation. Does not activate a worker,
-- change any payout status, transfer money, or replace existing settlement RPCs.
begin;

create table if not exists public.admin_media_jobs_v1 (
  id uuid primary key default gen_random_uuid(),
  job_type text not null check (job_type in ('story_payout_receipt')),
  target_id uuid not null,
  admin_id text not null check (admin_id ~ '^[a-zA-Z0-9_-]{4,128}$'),
  transfer_reference text not null check (char_length(transfer_reference) between 4 and 120),
  admin_note text not null default '' check (char_length(admin_note) <= 500),
  temp_key text,
  mime_type text,
  file_size integer,
  receipt_path text,
  status text not null default 'queued' check (status in ('queued','processing','done','failed')),
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  available_at timestamptz not null default now(),
  lease_id uuid,
  lease_expires_at timestamptz,
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique(job_type,target_id),
  check ((status = 'processing') = (lease_id is not null)),
  check ((status = 'processing') = (lease_expires_at is not null)),
  check ((status in ('done','failed')) = (finished_at is not null)),
  check (temp_key is not null or receipt_path is not null),
  check ((temp_key is null and mime_type is null and file_size is null) or
         (temp_key is not null and mime_type is not null and file_size is not null and
          mime_type in ('image/png','image/jpeg','image/webp') and file_size between 100 and 2097152))
);

create index if not exists admin_media_jobs_v1_due_idx
  on public.admin_media_jobs_v1 (available_at,created_at) where status='queued';
create index if not exists admin_media_jobs_v1_lease_idx
  on public.admin_media_jobs_v1 (lease_expires_at) where status='processing';

alter table public.admin_media_jobs_v1 enable row level security;
revoke all on public.admin_media_jobs_v1 from public, anon, authenticated, service_role;
-- Worker uses RPCs only. No direct table write permissions.

-- Called exclusively after the existing owner/passkey guard, after a successful
-- browser PUT, and after backend verification of the signed upload token.
-- Do NOT pass the JWT itself or any signed URL to this function.
-- If a receipt is already saved, pass NULL temp/mime/size; the DB path is used.
create or replace function public.enqueue_story_payout_media_v1(
  p_payout_id uuid, p_admin_id text, p_reference text, p_note text,
  p_temp_key text, p_mime text, p_size integer
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_p public.author_payouts%rowtype;
  v_job public.admin_media_jobs_v1%rowtype;
  v_ext text;
  v_ref text := btrim(coalesce(p_reference,''));
  v_note text := btrim(coalesce(p_note,''));
begin
  if p_payout_id is null or p_admin_id is null or p_admin_id !~ '^[a-zA-Z0-9_-]{4,128}$'
     or char_length(v_ref) not between 4 and 120 or char_length(v_note)>500 then
    raise exception 'ADMIN_MEDIA_INVALID_REQUEST' using errcode='22023';
  end if;
  select * into v_p from public.author_payouts where id=p_payout_id for update;
  if not found then raise exception 'ADMIN_MEDIA_PAYOUT_NOT_FOUND' using errcode='P0001'; end if;
  if v_p.transfer_recorded_at is null or v_p.transfer_reference is distinct from v_ref then
    raise exception 'ADMIN_MEDIA_TRANSFER_MISMATCH' using errcode='P0001';
  end if;
  if v_p.status='paid' then
    return jsonb_build_object('status','paid','payout_id',p_payout_id);
  end if;
  if v_p.status is distinct from 'awaiting_receipt' or v_p.payment_method_id is null
     or coalesce(v_p.net_payout_usd,0)<10 then
    raise exception 'ADMIN_MEDIA_PAYOUT_NOT_READY' using errcode='P0001';
  end if;

  select * into v_job from public.admin_media_jobs_v1
    where job_type='story_payout_receipt' and target_id=p_payout_id for update;
  if found then
    if v_job.transfer_reference is distinct from v_ref then
      raise exception 'ADMIN_MEDIA_JOB_CONFLICT' using errcode='P0001';
    end if;
    -- Never overwrite a queued, leased, completed or uncertain job on repeated clicks.
    -- A failed job requires a separate, explicit review/retry design before activation.
    return jsonb_build_object('job_id',v_job.id,'payout_id',p_payout_id,'status',v_job.status,'error_code',v_job.error_code);
  end if;

  if v_p.receipt_path is not null and v_p.receipt_path <> '' then
    if v_p.receipt_path !~ ('^payouts/'||p_payout_id::text||'/r2-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(jpg|png|webp)$') then
      raise exception 'ADMIN_MEDIA_EXISTING_RECEIPT_REVIEW' using errcode='P0001';
    end if;
    p_temp_key := null; p_mime := null; p_size := null;
  else
    v_ext := case p_mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
    if v_ext is null or p_size is null or p_size not between 100 and 2097152 or p_temp_key is null
       or p_temp_key !~ ('^payout-receipt-direct-temp/'||p_payout_id::text||'/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.'||v_ext||'$') then
      raise exception 'ADMIN_MEDIA_INVALID_UPLOAD' using errcode='22023';
    end if;
  end if;
  insert into public.admin_media_jobs_v1(job_type,target_id,admin_id,transfer_reference,admin_note,temp_key,mime_type,file_size,receipt_path)
    values('story_payout_receipt',p_payout_id,p_admin_id,v_ref,v_note,p_temp_key,p_mime,p_size,nullif(v_p.receipt_path,''))
    returning * into v_job;
  return jsonb_build_object('job_id',v_job.id,'payout_id',p_payout_id,'status',v_job.status);
end; $$;

-- Each claim gets a new lease UUID, fencing stale workers from queue updates.
-- Automatic reclaim is intentionally NOT enabled until the settlement RPC's
-- transaction/idempotency contract and crash recovery have been verified.
create or replace function public.claim_admin_media_job_v1()
returns setof public.admin_media_jobs_v1 language sql security definer set search_path = pg_catalog, public as $$
  with next_job as (
    select id from public.admin_media_jobs_v1
    where status='queued' and available_at<=now() and attempt_count<5
    order by available_at,created_at,id for update skip locked limit 1
  )
  update public.admin_media_jobs_v1 j
  set status='processing',attempt_count=j.attempt_count+1,lease_id=gen_random_uuid(),
      lease_expires_at=now()+interval '5 minutes',updated_at=now(),error_code=null
  from next_job n where j.id=n.id returning j.*;
$$;

-- Service role can inspect a job without exposing sensitive payload to browsers.
create or replace function public.get_admin_media_job_status_v1(p_target_id uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object('job_id',j.id,'payout_id',j.target_id,'status',j.status,
    'attempt_count',j.attempt_count,'error_code',j.error_code,'updated_at',j.updated_at,
    'lease_expired',coalesce(j.lease_expires_at<=now(),false))
  from public.admin_media_jobs_v1 j where j.job_type='story_payout_receipt' and j.target_id=p_target_id;
$$;

-- Finish is fenced and checks actual paid state for success. The worker must
-- never use 'retry' for uncertain financial results; those need reconciliation.
create or replace function public.finish_admin_media_job_v1(p_job_id uuid,p_lease_id uuid,p_outcome text,p_error_code text default null)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_job public.admin_media_jobs_v1%rowtype; v_p public.author_payouts%rowtype;
begin
  if p_outcome is null or p_outcome not in ('done','failed','retry') or
     (p_outcome<>'done' and (p_error_code is null or p_error_code !~ '^[A-Z0-9_]{1,80}$')) then
    raise exception 'ADMIN_MEDIA_INVALID_OUTCOME' using errcode='22023';
  end if;
  -- Read target first; lock payout before job to match enqueue lock order.
  select * into v_job from public.admin_media_jobs_v1 where id=p_job_id;
  if not found then return false; end if;
  select * into v_p from public.author_payouts where id=v_job.target_id for update;
  if not found then return false; end if;
  select * into v_job from public.admin_media_jobs_v1 where id=p_job_id for update;
  if not found or v_job.status<>'processing' or v_job.lease_id is distinct from p_lease_id
     or v_job.lease_expires_at<=now() then return false; end if;
  if p_outcome='done' and (v_p.status is distinct from 'paid' or v_p.paid_at is null or
      v_p.transfer_reference is distinct from v_job.transfer_reference or v_p.receipt_path is null) then
    raise exception 'ADMIN_MEDIA_PAYMENT_NOT_CONFIRMED' using errcode='P0001';
  end if;
  if p_outcome='retry' and (v_p.status is distinct from 'awaiting_receipt' or
      v_p.transfer_reference is distinct from v_job.transfer_reference) then
    raise exception 'ADMIN_MEDIA_RETRY_REQUIRES_REVIEW' using errcode='P0001';
  end if;
  update public.admin_media_jobs_v1 set
    status=case when p_outcome='done' then 'done' when p_outcome='retry' and attempt_count<5 then 'queued' else 'failed' end,
    available_at=case when p_outcome='retry' then now()+make_interval(secs=>least(60,5*attempt_count)) else available_at end,
    finished_at=case when p_outcome='retry' and attempt_count<5 then null else now() end,
    lease_id=null,lease_expires_at=null,updated_at=now(),
    receipt_path=coalesce(v_p.receipt_path,receipt_path),error_code=case when p_outcome='done' then null else p_error_code end
    where id=p_job_id;
  return true;
end; $$;

revoke all on function public.enqueue_story_payout_media_v1(uuid,text,text,text,text,text,integer) from public,anon,authenticated,service_role;
revoke all on function public.claim_admin_media_job_v1() from public,anon,authenticated,service_role;
revoke all on function public.get_admin_media_job_status_v1(uuid) from public,anon,authenticated,service_role;
revoke all on function public.finish_admin_media_job_v1(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.enqueue_story_payout_media_v1(uuid,text,text,text,text,text,integer) to service_role;
grant execute on function public.claim_admin_media_job_v1() to service_role;
grant execute on function public.get_admin_media_job_status_v1(uuid) to service_role;
grant execute on function public.finish_admin_media_job_v1(uuid,uuid,text,text) to service_role;
commit;
