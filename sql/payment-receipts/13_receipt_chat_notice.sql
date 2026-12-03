-- Receipt notification only. No order, stock, balance, or payment status changes.
-- Install after 01-12. No historical backfill (avoids sending old receipts again).
begin;
create table if not exists public.shadow_receipt_chat_notices_v1 (
  submission_id uuid primary key references public.shadow_receipt_submissions_v1(submission_id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  push_state text not null default 'queued' check (push_state in ('queued','attempting','sent','skipped','failed','unknown')),
  attempted_at timestamptz,
  completed_at timestamptz,
  seen_at timestamptz,
  check ((push_state='queued' and attempted_at is null and completed_at is null)
    or (push_state='attempting' and attempted_at is not null and completed_at is null)
    or (push_state in ('sent','skipped','failed','unknown') and attempted_at is not null and completed_at is not null))
);
alter table public.shadow_receipt_chat_notices_v1 enable row level security;
revoke all on public.shadow_receipt_chat_notices_v1 from public, anon, authenticated, service_role;
-- Only security-definer RPCs can access the queue. No browser access.
create or replace function public.shadow_receipt_enqueue_chat_notice_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.event_type='submitted' then
    insert into public.shadow_receipt_chat_notices_v1(submission_id)
    values(new.submission_id) on conflict (submission_id) do nothing;
  end if;
  return new;
end; $$;
revoke all on function public.shadow_receipt_enqueue_chat_notice_v1() from public, anon, authenticated, service_role;
drop trigger if exists shadow_receipt_enqueue_chat_notice_v1 on public.shadow_receipt_events_v1;
create trigger shadow_receipt_enqueue_chat_notice_v1
  after insert on public.shadow_receipt_events_v1 for each row
  execute function public.shadow_receipt_enqueue_chat_notice_v1();

-- Only the authenticated submitter's trusted backend call can claim a new notice.
-- Atomic claim prevents concurrent requests and repeated finish calls from sending
-- another push. A lost provider response is not retried automatically.
create or replace function public.shadow_receipt_claim_chat_notice_v1(p_submission_id uuid,p_reader_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.shadow_receipt_submissions_v1%rowtype;
  n public.shadow_receipt_chat_notices_v1%rowtype;
  recipient uuid;
  cid uuid;
  rid uuid;
  aid uuid;
  stamp timestamptz;
begin
  select * into r from public.shadow_receipt_submissions_v1 where submission_id=p_submission_id;
  if not found or p_reader_id is null or r.reader_id is distinct from p_reader_id
     or r.state='upload_pending' or r.submitted_at is null then return null; end if;
  select * into n from public.shadow_receipt_chat_notices_v1 where submission_id=p_submission_id for update;
  if not found or n.push_state<>'queued' then return null; end if;
  stamp:=clock_timestamp();
  -- Stored receipt identifiers are text; validate before casting to the chat UUIDs.
  if r.reader_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or r.conversation_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or r.author_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    update public.shadow_receipt_chat_notices_v1 set push_state='skipped',attempted_at=stamp,completed_at=stamp where submission_id=p_submission_id;
    return null;
  end if;
  cid:=r.conversation_id::uuid; rid:=r.reader_id::uuid; aid:=r.author_id::uuid;
  -- author_id on a receipt is the AUTHOR PAGE id, not its owner's user id.
  -- Validate current chat access, current ownership, participant roles and mute.
  select a.user_id into recipient
    from public.chat_conversations c
    join public.author_pages a on a.id=c.author_page_id
    join public.chat_participants p on p.conversation_id=c.id and p.user_id=a.user_id
    join public.chat_participants q on q.conversation_id=c.id and q.user_id=rid
    where c.id=cid and c.author_page_id=aid and c.conversation_type='reader_author'
      and c.is_group=false and c.request_status in ('accepted','pending')
      and a.status='active' and a.user_id<>rid
      and p.participant_role='author' and p.deleted_at is null and p.muted_at is null
      and q.participant_role='reader' and q.deleted_at is null
      and not exists (select 1 from public.chat_blocks b where
        (b.blocker_user_id=rid and b.blocked_user_id=a.user_id) or
        (b.blocker_user_id=a.user_id and b.blocked_user_id=rid));
  if recipient is null then
    update public.shadow_receipt_chat_notices_v1 set push_state='skipped',attempted_at=stamp,completed_at=stamp where submission_id=p_submission_id;
    return null;
  end if;
  update public.shadow_receipt_chat_notices_v1 set push_state='attempting',attempted_at=stamp where submission_id=p_submission_id;
  return jsonb_build_object('submissionId',p_submission_id,'recipientUserId',recipient,'senderUserId',rid,'conversationId',cid);
end; $$;
revoke all on function public.shadow_receipt_claim_chat_notice_v1(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.shadow_receipt_claim_chat_notice_v1(uuid,text) to service_role;

create or replace function public.shadow_receipt_complete_chat_notice_v1(p_submission_id uuid,p_state text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_state is null or p_state not in ('sent','skipped','failed','unknown') then raise exception 'RECEIPT_NOTICE_INVALID_STATE'; end if;
  update public.shadow_receipt_chat_notices_v1 set push_state=p_state,completed_at=clock_timestamp()
    where submission_id=p_submission_id and push_state='attempting';
  return found;
end; $$;
revoke all on function public.shadow_receipt_complete_chat_notice_v1(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.shadow_receipt_complete_chat_notice_v1(uuid,text) to service_role;
commit;
