-- Additive, does not enable background payouts or run a payment.
begin;
select pg_advisory_xact_lock(94002, 2);
alter table public.admin_media_jobs_v1 add column if not exists retry_id uuid;
create table if not exists public.admin_media_cleanup_v4 (
  object_key text primary key,
  target_id uuid not null,
  kind text not null check (kind in ('temp','orphan')),
  due_at timestamptz not null default now()+interval '1 hour',
  lease_id uuid,
  lease_until timestamptz,
  attempts integer not null default 0,
  check ((lease_id is null)=(lease_until is null))
);
alter table public.admin_media_cleanup_v4 enable row level security;
revoke all on public.admin_media_cleanup_v4 from public,anon,authenticated,service_role;
create index if not exists admin_media_cleanup_v4_due_idx on public.admin_media_cleanup_v4(due_at);

-- Track discarded temporary keys and lease-specific copies, transactionally.
-- Never schedule the final receipt chosen by the settlement transaction.
create or replace function public.track_admin_media_cleanup_v4()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_ext text; v_path text;
begin
  if old.job_type <> 'story_payout_receipt' then return new; end if;
  if old.temp_key is not null and
      (old.temp_key is distinct from new.temp_key or (old.status<>'done' and new.status='done')) then
    insert into public.admin_media_cleanup_v4(object_key,target_id,kind)
      values(old.temp_key,old.target_id,'temp') on conflict(object_key) do nothing;
  end if;
  if old.lease_id is not null and old.lease_id is distinct from new.lease_id
     and old.temp_key is not null and old.receipt_path is null then
    v_ext := case old.mime_type when 'image/png' then 'png' when 'image/jpeg' then 'jpg' when 'image/webp' then 'webp' end;
    if v_ext is not null then
      v_path := 'payouts/'||old.target_id::text||'/r2-'||old.lease_id::text||'.'||v_ext;
      if new.receipt_path is distinct from v_path then
        insert into public.admin_media_cleanup_v4(object_key,target_id,kind)
          values(v_path,old.target_id,'orphan') on conflict(object_key) do nothing;
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists track_admin_media_cleanup_v4 on public.admin_media_jobs_v1;
create trigger track_admin_media_cleanup_v4 after update on public.admin_media_jobs_v1
  for each row execute function public.track_admin_media_cleanup_v4();

-- Backfill only completed-job temp objects. Failed jobs retain their evidence.
insert into public.admin_media_cleanup_v4(object_key,target_id,kind)
select temp_key,target_id,'temp' from public.admin_media_jobs_v1
where job_type='story_payout_receipt' and status='done' and temp_key is not null
on conflict(object_key) do nothing;

-- Explicit retry only: original transfer reference is immutable; one owner
-- action nonce makes lost-response retries safe. No new transfer or payment here.
create or replace function public.enqueue_story_payout_media_v4(
 p_payout_id uuid,p_admin_id text,p_reference text,p_note text,
 p_temp_key text,p_mime text,p_size integer,p_retry_id uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_enabled boolean; v_p public.author_payouts%rowtype;
 v_j public.admin_media_jobs_v1%rowtype; v_ext text;
 v_ref text:=btrim(coalesce(p_reference,'')); v_note text:=btrim(coalesce(p_note,''));
begin
 if p_retry_id is null then
   return public.enqueue_story_payout_media_v3(p_payout_id,p_admin_id,p_reference,p_note,p_temp_key,p_mime,p_size);
 end if;
 select story_payout_enabled into v_enabled from public.admin_media_job_control_v3 where singleton for share;
 if v_enabled is distinct from true then raise exception 'ADMIN_MEDIA_BACKGROUND_PAUSED'; end if;
 if p_payout_id is null or coalesce(p_admin_id,'') !~ '^[a-zA-Z0-9_-]{4,128}$'
    or length(v_ref) not between 4 and 120 or length(v_note)>500 then
   raise exception 'ADMIN_MEDIA_INVALID_REQUEST';
 end if;
 select * into v_p from public.author_payouts where id=p_payout_id for update;
 if not found or v_p.transfer_recorded_at is null or v_p.transfer_reference is distinct from v_ref then
   raise exception 'ADMIN_MEDIA_TRANSFER_MISMATCH';
 end if;
 if v_p.status='paid' then return jsonb_build_object('status','paid','payout_id',p_payout_id); end if;
 if v_p.status is distinct from 'awaiting_receipt' or v_p.paid_at is not null or
    v_p.payment_method_id is null or coalesce(v_p.net_payout_usd,0)<10 then raise exception 'ADMIN_MEDIA_PAYOUT_NOT_READY'; end if;
 select * into v_j from public.admin_media_jobs_v1 where job_type='story_payout_receipt' and target_id=p_payout_id for update;
 if not found or v_j.transfer_reference is distinct from v_ref then raise exception 'ADMIN_MEDIA_JOB_CONFLICT'; end if;
 if v_j.status<>'failed' or v_j.retry_id=p_retry_id then
   return jsonb_build_object('job_id',v_j.id,'payout_id',p_payout_id,'status',v_j.status,'error_code',v_j.error_code);
 end if;
 if nullif(v_p.receipt_path,'') is not null then
   if v_p.receipt_path !~ ('^payouts/'||p_payout_id::text||'/r2-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(jpg|png|webp)$') then
      raise exception 'ADMIN_MEDIA_EXISTING_RECEIPT_REVIEW'; end if;
   p_temp_key:=null; p_mime:=null; p_size:=null;
 else
   v_ext:=case p_mime when 'image/png' then 'png' when 'image/jpeg' then 'jpg' when 'image/webp' then 'webp' end;
   if v_ext is null or p_size is null or p_size not between 100 and 2097152 or p_temp_key is null
     or p_temp_key is not distinct from v_j.temp_key
     or p_temp_key !~ ('^payout-receipt-direct-temp/'||p_payout_id::text||'/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.'||v_ext||'$')
     or exists(select 1 from public.admin_media_cleanup_v4 c where c.object_key=p_temp_key) then
       raise exception 'ADMIN_MEDIA_NEW_RECEIPT_REQUIRED';
   end if;
 end if;
 update public.admin_media_jobs_v1 set status='queued',retry_id=p_retry_id,admin_id=p_admin_id,admin_note=v_note,
   temp_key=p_temp_key,mime_type=p_mime,file_size=p_size,receipt_path=nullif(v_p.receipt_path,''),
   attempt_count=0,available_at=now(),lease_id=null,lease_expires_at=null,finished_at=null,error_code=null,updated_at=now()
 where id=v_j.id returning * into v_j;
 return jsonb_build_object('job_id',v_j.id,'payout_id',p_payout_id,'status',v_j.status);
end $$;

-- Separate, bounded cleanup; never claim objects referenced by financial rows,
-- or by an unfinished job. Keys are never reused by an accepted retry.
create or replace function public.claim_admin_media_cleanup_v4()
returns setof public.admin_media_cleanup_v4 language sql security definer set search_path=pg_catalog,public as $$
 with candidate as (
   select c.object_key from public.admin_media_cleanup_v4 c
   where c.due_at<=now() and c.attempts<10 and (c.lease_until is null or c.lease_until<=now())
   and not exists(select 1 from public.author_payouts p where p.id=c.target_id and p.receipt_path=c.object_key)
   and not exists(select 1 from public.admin_media_jobs_v1 j where j.target_id=c.target_id
     and (j.receipt_path=c.object_key or (j.temp_key=c.object_key and j.status<>'done')))
   order by c.due_at,c.object_key for update skip locked limit 1
 ) update public.admin_media_cleanup_v4 c set lease_id=gen_random_uuid(),lease_until=now()+interval '5 minutes',attempts=c.attempts+1
 from candidate n where n.object_key=c.object_key returning c.*;
$$;
create or replace function public.finish_admin_media_cleanup_v4(p_key text,p_lease uuid,p_ok boolean)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_ok is true then
   delete from public.admin_media_cleanup_v4 where object_key=p_key and lease_id=p_lease and lease_until>now();
 else
   update public.admin_media_cleanup_v4 set lease_id=null,lease_until=null,due_at=now()+interval '30 minutes'
   where object_key=p_key and lease_id=p_lease and lease_until>now();
 end if;
 return found;
end $$;
revoke all on function public.track_admin_media_cleanup_v4() from public,anon,authenticated,service_role;
revoke all on function public.enqueue_story_payout_media_v4(uuid,text,text,text,text,text,integer,uuid) from public,anon,authenticated,service_role;
revoke all on function public.claim_admin_media_cleanup_v4() from public,anon,authenticated,service_role;
revoke all on function public.finish_admin_media_cleanup_v4(text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.enqueue_story_payout_media_v4(uuid,text,text,text,text,text,integer,uuid) to service_role;
grant execute on function public.claim_admin_media_cleanup_v4() to service_role;
grant execute on function public.finish_admin_media_cleanup_v4(text,uuid,boolean) to service_role;
-- Retain v3 grant for a rolling deployment of older API instances. v3 remains gated.
commit;
