-- Batch 02 / 3. Trusted backend ONLY; caller must verify identity, conversation,
-- active/in-stock campaign and author association from existing server data.
-- Never take the reader/author/campaign arguments from unverified client input.
begin;
create or replace function public.shadow_receipt_reserve_v1(
 p_submission_id uuid, p_reader_id text, p_author_id text, p_conversation_id text,
 p_campaign_id text, p_content_type text, p_byte_size integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.shadow_receipt_submissions_v1%rowtype;
begin
  if p_submission_id is null or p_reader_id is null or p_author_id is null or p_conversation_id is null or p_campaign_id is null or p_content_type is null or p_byte_size is null then raise exception 'RECEIPT_INVALID_CONTEXT'; end if;
  insert into public.shadow_receipt_submissions_v1(submission_id,reader_id,author_id,conversation_id,campaign_id,staging_key,sealed_key,content_type,byte_size)
  values(p_submission_id,p_reader_id,p_author_id,p_conversation_id,p_campaign_id,'payment-receipts/staging/' || p_submission_id::text,'payment-receipts/sealed/' || p_submission_id::text,p_content_type,p_byte_size)
  on conflict (submission_id) do nothing;
  select * into strict v_row from public.shadow_receipt_submissions_v1 where submission_id=p_submission_id for update;
  if (v_row.reader_id,v_row.author_id,v_row.conversation_id,v_row.campaign_id,v_row.content_type,v_row.byte_size) is distinct from (p_reader_id,p_author_id,p_conversation_id,p_campaign_id,p_content_type,p_byte_size) then raise exception 'RECEIPT_CONTEXT_CONFLICT'; end if;
  if v_row.state <> 'upload_pending' then raise exception 'RECEIPT_ALREADY_SUBMITTED'; end if;
  if v_row.expires_at <= clock_timestamp() then raise exception 'RECEIPT_TICKET_EXPIRED'; end if;
  insert into public.shadow_receipt_events_v1(submission_id,event_type) values(p_submission_id,'reserved') on conflict do nothing;
  return jsonb_build_object('submissionId',v_row.submission_id,'objectKey',v_row.staging_key,'expiresAt',v_row.expires_at,'contentType',v_row.content_type,'byteSize',v_row.byte_size);
end;
$$;
revoke all on function public.shadow_receipt_reserve_v1(uuid,text,text,text,text,text,integer) from public, anon, authenticated, service_role;
grant execute on function public.shadow_receipt_reserve_v1(uuid,text,text,text,text,text,integer) to service_role;
commit;
