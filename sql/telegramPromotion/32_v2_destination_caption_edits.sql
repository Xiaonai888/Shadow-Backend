begin;

alter table public.telegram_promotion_destination_deliveries
  add column if not exists edit_revision integer check(edit_revision is null or edit_revision>=1),
  add column if not exists edit_attempts integer not null default 0 check(edit_attempts between 0 and 5),
  add column if not exists edit_claim_id uuid,
  add column if not exists edit_lease_until timestamptz,
  add column if not exists edit_next_at timestamptz,
  add column if not exists edit_error_code text check(edit_error_code is null or edit_error_code ~ '^[A-Z0-9_]{1,100}$');

create index if not exists telegram_promotion_destination_edit_groups_idx on public.telegram_promotion_v2_update_groups(language,local_day,queue_id);
create index if not exists telegram_promotion_destination_edit_sent_idx on public.telegram_promotion_destination_deliveries(queue_id,id) where status='sent' and sent_revision is not null;

create or replace function public.telegram_promotion_destination_edit_claim_v1(p_language text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d public.telegram_promotion_destination_deliveries%rowtype; j public.telegram_promotion_queue%rowtype; rev integer; t timestamptz:=clock_timestamp();
begin
  if p_language is null or p_language not in ('km','en','zh','ko','ja') then return null; end if;
  select x.* into d
  from public.telegram_promotion_v2_update_groups g
  join public.telegram_promotion_queue q on q.id=g.queue_id
  join public.telegram_promotion_destination_deliveries x on x.queue_id=q.id and x.language=g.language
  join public.telegram_promotion_destinations a on a.id=x.destination_id and a.language=x.language and a.chat_id=x.chat_id
  join public.telegram_promotion_settings s on s.language=x.language
  where g.language=p_language and g.local_day>=(t at time zone 'Asia/Phnom_Penh')::date-1
    and q.status='sent' and g.applied_revision=g.desired_revision and q.payload->>'v2_revision'=g.desired_revision::text
    and x.status='sent' and x.sent_revision<g.desired_revision and a.enabled and s.enabled
    and not exists(select 1 from public.telegram_promotion_settings z where z.channel_id=x.chat_id)
    and (x.edit_lease_until is null or x.edit_lease_until<=t)
    and (x.edit_revision is distinct from g.desired_revision or (x.edit_attempts<5 and (x.edit_next_at is null or x.edit_next_at<=t)))
  order by g.updated_at,x.id limit 1 for update of x skip locked;
  if not found then return null; end if;
  select * into j from public.telegram_promotion_queue where id=d.queue_id;
  select desired_revision into rev from public.telegram_promotion_v2_update_groups where queue_id=d.queue_id and applied_revision=desired_revision;
  if not found or rev<=d.sent_revision or j.status<>'sent' or j.payload->>'v2_revision' is distinct from rev::text then return null; end if;
  update public.telegram_promotion_destination_deliveries set edit_attempts=case when edit_revision=rev then edit_attempts+1 else 1 end,edit_revision=rev,edit_claim_id=gen_random_uuid(),edit_lease_until=t+interval '2 minutes',edit_next_at=null,edit_error_code=null where id=d.id returning * into d;
  return jsonb_build_object('id',d.id,'claimId',d.edit_claim_id,'language',d.language,'chatId',d.chat_id,'messageId',d.message_ids[1],'revision',d.edit_revision,'attempt',d.edit_attempts,'job',to_jsonb(j));
end;
$$;

create or replace function public.telegram_promotion_destination_edit_confirm_v1(p_id uuid,p_claim uuid,p_payload jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
select exists(select 1 from public.telegram_promotion_destination_deliveries d
join public.telegram_promotion_queue q on q.id=d.queue_id
join public.telegram_promotion_v2_update_groups g on g.queue_id=q.id
join public.telegram_promotion_destinations a on a.id=d.destination_id and a.language=d.language and a.chat_id=d.chat_id
join public.telegram_promotion_settings s on s.language=d.language
where d.id=p_id and d.edit_claim_id=p_claim and d.edit_lease_until>now()+interval '20 seconds' and d.status='sent' and q.status='sent' and q.payload=p_payload
and d.sent_revision<d.edit_revision and d.edit_revision=g.desired_revision and g.applied_revision=g.desired_revision and q.payload->>'v2_revision'=d.edit_revision::text
and a.enabled and s.enabled and not exists(select 1 from public.telegram_promotion_settings z where z.channel_id=d.chat_id));
$$;

create or replace function public.telegram_promotion_destination_edit_finish_v1(p_id uuid,p_claim uuid,p_outcome text,p_error text default null,p_retry_seconds integer default null)
returns boolean language plpgsql security invoker set search_path='' as $$
declare d public.telegram_promotion_destination_deliveries%rowtype; t timestamptz:=clock_timestamp();
begin
  if p_outcome is null or p_outcome not in ('edited','retry','failed') then return false; end if;
  if p_outcome='edited' then
    if p_error is not null or p_retry_seconds is not null then return false; end if;
  elsif p_error is null or p_error !~ '^[A-Z0-9_]{1,100}$' then return false; end if;
  if p_outcome='retry' and (p_retry_seconds is null or p_retry_seconds not between 60 and 3600) then return false; end if;
  if p_outcome='failed' and p_retry_seconds is not null then return false; end if;
  select * into d from public.telegram_promotion_destination_deliveries where id=p_id and status='sent' and edit_claim_id=p_claim and edit_lease_until>t for update;
  if not found then return false; end if;
  update public.telegram_promotion_destination_deliveries set
    sent_revision=case when p_outcome='edited' then greatest(sent_revision,edit_revision) else sent_revision end,
    edit_attempts=case when p_outcome='edited' then 0 when p_outcome='failed' then 5 else edit_attempts end,
    edit_next_at=case when p_outcome='retry' and edit_attempts<5 then t+make_interval(secs=>p_retry_seconds) else null end,
    edit_error_code=p_error,edit_claim_id=null,edit_lease_until=null where id=d.id;
  return true;
end;
$$;

revoke all on function public.telegram_promotion_destination_edit_claim_v1(text),public.telegram_promotion_destination_edit_confirm_v1(uuid,uuid,jsonb),public.telegram_promotion_destination_edit_finish_v1(uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.telegram_promotion_destination_edit_claim_v1(text),public.telegram_promotion_destination_edit_confirm_v1(uuid,uuid,jsonb),public.telegram_promotion_destination_edit_finish_v1(uuid,uuid,text,text,integer) to service_role;
commit;
