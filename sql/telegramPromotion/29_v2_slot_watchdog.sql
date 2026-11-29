begin;

create table if not exists public.telegram_promotion_v2_slot_alerts (
  language text not null,
  slot_key text not null,
  claim_id uuid not null,
  status text not null default 'sending' check (status in ('sending','sent','uncertain')),
  claimed_at timestamptz not null default now(),
  finished_at timestamptz,
  telegram_message_id bigint,
  reason text not null check (length(reason)<=500),
  last_error text check (length(last_error)<=300),
  primary key(language,slot_key),
  foreign key(language,slot_key) references public.telegram_promotion_v2_slot_jobs(language,slot_key) on delete cascade,
  check ((status='sending')=(finished_at is null)),
  check (status<>'sent' or coalesce(telegram_message_id,0)>0)
);

create index if not exists telegram_promotion_v2_slot_alert_claim_idx on public.telegram_promotion_v2_slot_alerts(claim_id);
create index if not exists telegram_promotion_v2_slot_jobs_report_idx on public.telegram_promotion_v2_slot_jobs(language,due_at desc);
alter table public.telegram_promotion_v2_slot_alerts enable row level security;
revoke all on public.telegram_promotion_v2_slot_alerts from public,anon,authenticated;
grant select,insert,update on public.telegram_promotion_v2_slot_alerts to service_role;

create or replace function public.telegram_promotion_v2_claim_slot_alert(p_language text,p_chat_id text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_now timestamptz:=clock_timestamp();
  v_claim uuid:=gen_random_uuid();
  v_rows jsonb;
begin
  if p_language is null or p_language not in ('km','en') then raise exception 'Invalid alert language'; end if;
  if p_chat_id is null or p_chat_id !~ '^-?[0-9]{5,20}$' or exists(select 1 from public.telegram_promotion_settings where channel_id=p_chat_id) then raise exception 'Configure a separate admin alert chat'; end if;
  update public.telegram_promotion_v2_slot_alerts set status='uncertain',finished_at=v_now,last_error='ALERT_DELIVERY_UNKNOWN: verify Telegram before resend'
  where language=p_language and status='sending' and claimed_at<=v_now-interval '2 minutes';
  with due as (
    select j.language,j.slot_key,j.due_at,j.expires_at,j.status,j.attempts,j.next_attempt_at,
      coalesce(q.last_error,j.last_reason,case when j.status='missed' then 'SLOT_MISSED' when j.status='failed' then 'SLOT_FAILED' when j.status='uncertain' then 'DELIVERY_UNKNOWN' else 'NOT_CONFIRMED_WITHIN_15_MINUTES' end) as reason
    from public.telegram_promotion_v2_slot_jobs j
    join public.telegram_promotion_settings s on s.language=j.language and s.enabled
    left join public.telegram_promotion_queue q on q.language=j.language and q.job_key='slot:'||j.slot_key
    where j.language=p_language and j.due_at>=v_now-interval '24 hours' and j.due_at+interval '15 minutes'<=v_now
      and j.status not in ('sent','skipped') and q.status is distinct from 'sent'
      and not exists(select 1 from public.telegram_promotion_v2_slot_alerts a where a.language=j.language and a.slot_key=j.slot_key)
    order by j.due_at limit 6
  ), claimed as (
    insert into public.telegram_promotion_v2_slot_alerts(language,slot_key,claim_id,claimed_at,reason)
    select language,slot_key,v_claim,v_now,left(reason,500) from due on conflict(language,slot_key) do nothing
    returning language,slot_key
  )
  select coalesce(jsonb_agg(to_jsonb(d) order by d.due_at),'[]'::jsonb) into v_rows from due d join claimed c using(language,slot_key);
  return jsonb_build_object('claimId',case when jsonb_array_length(v_rows)>0 then v_claim else null end,'rows',v_rows);
end;
$$;

create or replace function public.telegram_promotion_v2_finish_slot_alert(p_claim_id uuid,p_outcome text,p_message_id bigint default null,p_error text default null)
returns integer language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  if p_claim_id is null or p_outcome is null or p_outcome not in ('sent','uncertain') or (p_outcome='sent' and coalesce(p_message_id,0)<=0) then raise exception 'Invalid slot alert outcome'; end if;
  update public.telegram_promotion_v2_slot_alerts set status=p_outcome,finished_at=clock_timestamp(),telegram_message_id=case when p_outcome='sent' then p_message_id else null end,last_error=case when p_outcome='uncertain' then left(coalesce(p_error,'ALERT_DELIVERY_UNKNOWN'),300) else null end
  where claim_id=p_claim_id and status='sending';
  get diagnostics v_count=row_count;
  return v_count;
end;
$$;

create or replace function public.telegram_promotion_v2_slot_report(p_language text,p_page integer default 1)
returns jsonb language sql stable security invoker set search_path='' as $$
select coalesce(jsonb_agg(to_jsonb(x) order by x.due_at desc),'[]'::jsonb) from (
  select j.language,j.slot_key,j.due_at,j.expires_at,j.status,j.attempts,j.next_attempt_at,j.last_reason,j.deadline_checked_at,j.finished_at,j.updated_at,
    q.status as queue_status,q.attempts as queue_attempts,q.last_error as queue_error,q.sent_at,q.telegram_message_id,m.topic,
    a.status as alert_status,a.claimed_at as alert_claimed_at,a.finished_at as alert_finished_at,a.last_error as alert_error
  from public.telegram_promotion_v2_slot_jobs j
  left join public.telegram_promotion_queue q on q.language=j.language and q.job_key='slot:'||j.slot_key
  left join public.telegram_promotion_v2_message_meta m on m.queue_id=q.id
  left join public.telegram_promotion_v2_slot_alerts a on a.language=j.language and a.slot_key=j.slot_key
  where p_language in ('km','en') and p_page between 1 and 10 and j.language=p_language and j.due_at<=now()
  order by j.due_at desc limit 11 offset greatest(0,least(90,(coalesce(p_page,1)::bigint-1)*10))
) x;
$$;

revoke all on function public.telegram_promotion_v2_claim_slot_alert(text,text),public.telegram_promotion_v2_finish_slot_alert(uuid,text,bigint,text),public.telegram_promotion_v2_slot_report(text,integer) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_claim_slot_alert(text,text),public.telegram_promotion_v2_finish_slot_alert(uuid,text,bigint,text),public.telegram_promotion_v2_slot_report(text,integer) to service_role;
commit;
