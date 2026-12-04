-- Requires 01-13. Receipt notices only; no payment or chat message writes.
begin;
-- Internal scope: current active author owner and participant, direct open chat.
create or replace function public.shadow_receipt_notice_author_scope_v1(p_actor uuid,p_chat uuid)
returns uuid language sql stable security definer set search_path='' as $$
 select a.id from public.chat_conversations c
 join public.author_pages a on a.id=c.author_page_id
 where c.id=p_chat and a.user_id=p_actor and a.status='active'
 and c.conversation_type='reader_author' and c.is_group=false
 and c.request_status in ('accepted','pending')
 and exists (select 1 from public.chat_participants p where p.conversation_id=c.id
   and p.user_id=p_actor and p.participant_role='author' and p.deleted_at is null);
$$;
revoke all on function public.shadow_receipt_notice_author_scope_v1(uuid,uuid) from public,anon,authenticated,service_role;
-- Count in PostgreSQL, not in Node. Mute only affects push, not unread status.
create or replace function public.shadow_receipt_notice_unread_count_v1(p_actor uuid,p_chat uuid)
returns bigint language plpgsql stable security definer set search_path='' as $$
declare aid uuid; n bigint;
begin
 aid:=public.shadow_receipt_notice_author_scope_v1(p_actor,p_chat);
 if aid is null then raise exception 'RECEIPT_NOT_FOUND'; end if;
 select count(*) into n from public.shadow_receipt_submissions_v1 r
 join public.shadow_receipt_chat_notices_v1 v on v.submission_id=r.submission_id
 where r.conversation_id=p_chat::text and r.author_id=aid::text
 and r.submitted_at is not null and r.state<>'upload_pending' and v.seen_at is null
 and exists (select 1 from public.chat_participants p where p.conversation_id=p_chat
   and p.user_id::text=r.reader_id and p.participant_role='reader' and p.deleted_at is null
   and not exists (select 1 from public.chat_blocks b where
     (b.blocker_user_id=p.user_id and b.blocked_user_id=p_actor) or
     (b.blocker_user_id=p_actor and b.blocked_user_id=p.user_id)));
 return n;
end; $$;
revoke all on function public.shadow_receipt_notice_unread_count_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.shadow_receipt_notice_unread_count_v1(uuid,uuid) to service_role;
-- Mark one specific receipt only. Old receipts without a notice remain readable.
create or replace function public.shadow_receipt_notice_seen_v1(p_actor uuid,p_chat uuid,p_submission uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare aid uuid;
begin
 aid:=public.shadow_receipt_notice_author_scope_v1(p_actor,p_chat);
 if aid is null then raise exception 'RECEIPT_NOT_FOUND'; end if;
 if not exists (select 1 from public.shadow_receipt_submissions_v1 r
 where r.submission_id=p_submission and r.conversation_id=p_chat::text and r.author_id=aid::text
 and r.submitted_at is not null and r.state<>'upload_pending'
 and exists (select 1 from public.chat_participants p where p.conversation_id=p_chat
   and p.user_id::text=r.reader_id and p.participant_role='reader' and p.deleted_at is null
   and not exists (select 1 from public.chat_blocks b where
     (b.blocker_user_id=p.user_id and b.blocked_user_id=p_actor) or
     (b.blocker_user_id=p_actor and b.blocked_user_id=p.user_id)))) then
   raise exception 'RECEIPT_NOT_FOUND';
 end if;
 update public.shadow_receipt_chat_notices_v1 set seen_at=clock_timestamp()
 where submission_id=p_submission and seen_at is null;
 return found;
end; $$;
revoke all on function public.shadow_receipt_notice_seen_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.shadow_receipt_notice_seen_v1(uuid,uuid,uuid) to service_role;
commit;
