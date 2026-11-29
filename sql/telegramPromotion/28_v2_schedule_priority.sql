begin;

create or replace function public.telegram_promotion_v2_priority_until(p_language text)
returns timestamptz language sql stable security invoker set search_path='' as $$
select max(j.due_at+interval '10 minutes')
from public.telegram_promotion_v2_slot_jobs j
join public.telegram_promotion_settings s on s.language=j.language and s.enabled
where j.language=p_language and j.status in ('pending','processing','retrying','queued')
  and j.due_at<=now() and j.due_at+interval '10 minutes'>now()
  and not exists(select 1 from public.telegram_promotion_queue q where q.language=j.language and q.job_key='slot:'||j.slot_key and q.status in ('sent','failed','uncertain','cancelled'));
$$;

create or replace function public.telegram_promotion_v2_claim_priority(p_language text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_settings public.telegram_promotion_settings%rowtype;
  v_job public.telegram_promotion_queue%rowtype;
  v_hold timestamptz;
begin
  if p_language is null or p_language not in ('km','en') then raise exception 'Invalid V2 priority language'; end if;
  select * into v_settings from public.telegram_promotion_settings where language=p_language for update skip locked;
  if not found or not v_settings.enabled or v_settings.channel_id is null then return null; end if;
  update public.telegram_promotion_queue set status='uncertain',lease_expires_at=null,last_error='SEND_LEASE_EXPIRED: verify Telegram before retry',updated_at=now()
    where language=p_language and status='sending' and lease_expires_at<=now();
  update public.telegram_promotion_queue set status='cancelled',last_error='OPTIONAL_POST_EXPIRED',updated_at=now()
    where language=p_language and status='ready' and expires_at<=now();
  if v_settings.next_send_at>now() or exists(select 1 from public.telegram_promotion_queue where language=p_language and status='sending')
    or exists(select 1 from public.telegram_promotion_v2_update_groups where language=p_language and edit_lease_until>now()) then return null; end if;
  v_hold:=public.telegram_promotion_v2_priority_until(p_language);
  select q.* into v_job from public.telegram_promotion_queue q
  where q.language=p_language and q.status='ready' and q.attempts<5 and q.due_at<=now() and (q.expires_at is null or q.expires_at>now())
  and (v_hold is null or exists(select 1 from public.telegram_promotion_v2_slot_jobs j where j.language=q.language and q.job_key='slot:'||j.slot_key and j.due_at<=now() and j.due_at+interval '10 minutes'>now() and j.status in ('pending','processing','retrying','queued')))
  order by case when exists(select 1 from public.telegram_promotion_v2_slot_jobs j where j.language=q.language and q.job_key='slot:'||j.slot_key and j.due_at<=now() and j.expires_at>now() and j.status in ('pending','processing','retrying','queued')) then 0 when q.kind='update' then 1 else 2 end,q.due_at,q.created_at,q.id
  limit 1 for update of q skip locked;
  if not found then return null; end if;
  update public.telegram_promotion_queue set status='sending',attempts=attempts+1,lease_expires_at=now()+interval '2 minutes',telegram_chat_id=v_settings.channel_id,updated_at=now()
    where id=v_job.id returning * into v_job;
  update public.telegram_promotion_settings set next_send_at=now()+make_interval(secs=>v_settings.gap_seconds),updated_at=now() where language=p_language;
  return to_jsonb(v_job);
end;
$$;

create or replace function public.telegram_promotion_v2_runtime_due(p_language text)
returns jsonb language sql stable security invoker set search_path='' as $$
with base as (
  select s.*,public.telegram_promotion_v2_priority_until(s.language) as hold_until
  from public.telegram_promotion_settings s where s.language=p_language and s.enabled
), due as (
  select b.language,b.hold_until,b.next_send_at,
    (select min(e.due_at) from public.telegram_promotion_events e where e.language=b.language and e.state='pending') as event_due,
    (select min(q.lease_expires_at) from public.telegram_promotion_queue q where q.language=b.language and q.status='sending') as send_lease,
    (select max(g.edit_lease_until) from public.telegram_promotion_v2_update_groups g where g.language=b.language and g.edit_lease_until>now()) as edit_lease,
    (select min(q.due_at) from public.telegram_promotion_queue q where q.language=b.language and q.status='ready' and q.attempts<5 and (q.expires_at is null or q.expires_at>now())) as ready_at,
    (select min(q.due_at) from public.telegram_promotion_queue q join public.telegram_promotion_v2_slot_jobs j on j.language=q.language and q.job_key='slot:'||j.slot_key where q.language=b.language and q.status='ready' and q.attempts<5 and q.expires_at>now() and j.due_at<=now() and j.expires_at>now() and j.status in ('pending','processing','retrying','queued') and (b.hold_until is null or j.due_at+interval '10 minutes'>now())) as scheduled_at,
    exists(select 1 from public.telegram_promotion_queue q where q.language=b.language and q.kind='update' and q.status in ('ready','sending')) as update_waiting,
    exists(select 1 from public.telegram_promotion_queue q where q.language=b.language and q.kind='update' and q.status='ready' and q.attempts<5 and q.due_at<=now()) as update_available
  from base b
), effective as (
  select d.*,case when ready_at is null then null when hold_until is null then ready_at when scheduled_at is null then greatest(ready_at,hold_until) else least(scheduled_at,greatest(ready_at,hold_until)) end as effective_ready
  from due d
)
select jsonb_build_object('event_due_at',event_due,
  'queue_due_at',case when send_lease is not null then send_lease when effective_ready is not null then greatest(next_send_at,effective_ready,edit_lease) else null end,
  'update_waiting',update_waiting,
  'update_ready',hold_until is null and next_send_at<=now() and send_lease is null and edit_lease is null and update_available,
  'priority_until',hold_until,
  'scheduled_ready',scheduled_at is not null and scheduled_at<=now() and next_send_at<=now() and send_lease is null and edit_lease is null)
from effective;
$$;

revoke all on function public.telegram_promotion_v2_priority_until(text),public.telegram_promotion_v2_claim_priority(text),public.telegram_promotion_v2_runtime_due(text) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_priority_until(text),public.telegram_promotion_v2_claim_priority(text),public.telegram_promotion_v2_runtime_due(text) to service_role;
commit;
