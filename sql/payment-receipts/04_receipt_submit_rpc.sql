-- Batch 02 / 4. Trusted backend only. Before calling: verify reader identity,
-- chat/campaign authorization, R2 staging upload size/type, and seal a server-only
-- immutable object in R2. Never proxy/download image bytes through Render.
-- The trusted R2 adapter must ensure a replayed PUT cannot change the sealed object.
-- This RPC does not verify R2 metadata itself or mark any order paid.
begin;
create or replace function public.shadow_receipt_submit_v1(
 p_submission_id uuid, p_reader_id text, p_object_key text,
 p_sealed_key text, p_verified_type text, p_verified_size integer,
 p_verified_etag text, p_ocr jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.shadow_receipt_submissions_v1%rowtype; v_hint jsonb;
begin
  select * into v_row from public.shadow_receipt_submissions_v1 where submission_id=p_submission_id for update;
  if not found or p_reader_id is null or v_row.reader_id is distinct from p_reader_id or v_row.staging_key is distinct from p_object_key then raise exception 'RECEIPT_NOT_FOUND'; end if;
  if v_row.state <> 'upload_pending' then
    -- Idempotent retries do not overwrite evidence, OCR or state.
    return jsonb_build_object('submissionId',v_row.submission_id,'status',v_row.state,'submittedAt',v_row.submitted_at);
  end if;
  if clock_timestamp() > v_row.expires_at then raise exception 'RECEIPT_TICKET_EXPIRED'; end if;
  if v_row.sealed_key is distinct from p_sealed_key or v_row.content_type is distinct from p_verified_type or v_row.byte_size is distinct from p_verified_size or p_verified_etag is null or length(p_verified_etag) not between 1 and 200 then raise exception 'RECEIPT_OBJECT_MISMATCH'; end if;
  v_hint := public.shadow_receipt_clean_ocr_v1(p_ocr);
  -- Receipt can exist before an order; no trusted order binding in this batch.
  update public.shadow_receipt_submissions_v1 set state='awaiting_order', ocr_hint=v_hint, object_etag=p_verified_etag, submitted_at=clock_timestamp() where submission_id=p_submission_id returning * into v_row;
  insert into public.shadow_receipt_events_v1(submission_id,event_type) values(p_submission_id,'submitted');
  return jsonb_build_object('submissionId',v_row.submission_id,'status',v_row.state,'submittedAt',v_row.submitted_at);
end;
$$;
revoke all on function public.shadow_receipt_submit_v1(uuid,text,text,text,text,integer,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.shadow_receipt_submit_v1(uuid,text,text,text,text,integer,text,jsonb) to service_role;
commit;
