-- Batch 06: review notes only. No payment release or transaction allocation.
begin;
create table if not exists public.shadow_receipt_review_audit_v1 (
  review_id bigint generated always as identity primary key,
  submission_id uuid not null references public.shadow_receipt_submissions_v1(submission_id) on delete restrict,
  admin_id text not null check (length(admin_id) between 1 and 200),
  decision text not null check (decision in ('reviewed','needs_followup')),
  note text not null check (length(btrim(note)) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists shadow_receipt_review_audit_lookup_v1 on public.shadow_receipt_review_audit_v1(submission_id, review_id desc);
alter table public.shadow_receipt_review_audit_v1 enable row level security;
revoke all on public.shadow_receipt_review_audit_v1 from public,anon,authenticated,service_role;
revoke all on sequence public.shadow_receipt_review_audit_v1_review_id_seq from public,anon,authenticated,service_role;
grant select on public.shadow_receipt_review_audit_v1 to service_role;
create or replace function public.shadow_receipt_record_review_v1(p_submission_id uuid,p_admin_id text,p_decision text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id bigint; v_time timestamptz;
begin
  if p_admin_id is null or length(btrim(p_admin_id)) not between 1 and 200 or p_decision is null or p_decision not in ('reviewed','needs_followup') or p_note is null or length(btrim(p_note)) not between 1 and 1000 then
    raise exception 'RECEIPT_INVALID_REVIEW';
  end if;
  perform 1 from public.shadow_receipt_submissions_v1 where submission_id=p_submission_id and state <> 'upload_pending' for update;
  if not found then raise exception 'RECEIPT_NOT_FOUND'; end if;
  insert into public.shadow_receipt_review_audit_v1(submission_id,admin_id,decision,note)
    values(p_submission_id,btrim(p_admin_id),p_decision,btrim(p_note)) returning review_id,created_at into v_id,v_time;
  return jsonb_build_object('reviewId',v_id,'decision',p_decision,'createdAt',v_time,'paymentApproved',false);
end;
$$;
revoke all on function public.shadow_receipt_record_review_v1(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_receipt_record_review_v1(uuid,text,text,text) to service_role;
commit;
