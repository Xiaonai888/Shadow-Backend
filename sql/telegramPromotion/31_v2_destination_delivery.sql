begin;

create table if not exists public.telegram_promotion_delivery_batches (
  queue_id uuid primary key references public.telegram_promotion_queue(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);

create table if not exists public.telegram_promotion_destination_deliveries (
  id uuid primary key default gen_random_uuid(),
  queue_id uuid not null references public.telegram_promotion_delivery_batches(queue_id) on delete cascade,
  destination_id uuid not null,
  chat_id text not null check(chat_id ~ '^-[1-9][0-9]{0,15}$'),
  language text not null check(language in ('km','en','zh','ko','ja')),
  status text not null default 'pending' check(status in ('pending','sending','retry','sent','failed','uncertain','cancelled')),
  attempts integer not null default 0 check(attempts between 0 and 5),
  available_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  claim_id uuid,
  lease_until timestamptz,
  message_ids bigint[],
  media_group_id text,
  sent_revision integer check(sent_revision is null or sent_revision>=1),
  error_code text check(error_code is null or error_code ~ '^[A-Z0-9_]{1,100}$'),
  created_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  unique(queue_id,chat_id),
  check((status='sending')=(claim_id is not null and lease_until is not null)),
  check((status='sent')=(message_ids is not null)),
  check(message_ids is null or (cardinality(message_ids) between 1 and 5 and array_position(message_ids,null::bigint) is null and 0<all(message_ids))),
  check((status in ('sent','failed','uncertain','cancelled'))=(finished_at is not null))
);
create index if not exists telegram_promotion_delivery_due_v1_idx on public.telegram_promotion_destination_deliveries(language,available_at,id) where status in ('pending','retry');
create index if not exists telegram_promotion_delivery_lease_v1_idx on public.telegram_promotion_destination_deliveries(language,lease_until) where status='sending';
alter table public.telegram_promotion_delivery_batches enable row level security;
alter table public.telegram_promotion_destination_deliveries enable row level security;
revoke all on public.telegram_promotion_delivery_batches,public.telegram_promotion_destination_deliveries from public,anon,authenticated;
grant select,insert,delete on public.telegram_promotion_delivery_batches to service_role;
grant select,insert,update,delete on public.telegram_promotion_destination_deliveries to service_role;

create or replace function public.telegram_promotion_delivery_stage_v1(p_queue uuid,p_attempt integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare j public.telegram_promotion_queue%rowtype; n integer; t timestamptz:=clock_timestamp();
begin
  select * into j from public.telegram_promotion_queue where id=p_queue for update;
  if not found or j.status<>'sending' or j.attempts is distinct from p_attempt or p_attempt not between 1 and 5 then return null; end if;
  if j.expires_at is not null and j.expires_at<=t then return jsonb_build_object('created',0); end if;
  insert into public.telegram_promotion_delivery_batches(queue_id) values(j.id) on conflict do nothing;
  if not found then return jsonb_build_object('created',0); end if;
  insert into public.telegram_promotion_destination_deliveries(queue_id,destination_id,chat_id,language,expires_at)
  select j.id,d.id,d.chat_id,j.language,least(coalesce(j.expires_at,t+interval '1 hour'),t+interval '1 hour')
  from public.telegram_promotion_destinations d join public.telegram_promotion_settings s on s.language=d.language
  where d.language=j.language and d.enabled and s.enabled and d.chat_id is distinct from j.telegram_chat_id
    and not exists(select 1 from public.telegram_promotion_settings other where other.channel_id=d.chat_id)
  order by d.created_at,d.id limit 20;
  get diagnostics n=row_count;
  return jsonb_build_object('created',n);
end;
$$;

create or replace function public.telegram_promotion_delivery_claim_v1(p_language text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d public.telegram_promotion_destination_deliveries%rowtype; j public.telegram_promotion_queue%rowtype; t timestamptz:=clock_timestamp();
begin
  if p_language is null or p_language not in ('km','en','zh','ko','ja') then return null; end if;
  with stale as (select id from public.telegram_promotion_destination_deliveries where language=p_language and status='sending' and lease_until<=t order by lease_until limit 20 for update skip locked)
  update public.telegram_promotion_destination_deliveries x set status='uncertain',claim_id=null,lease_until=null,error_code='DELIVERY_LEASE_EXPIRED',finished_at=t from stale where x.id=stale.id;
  with stale as (select x.id from public.telegram_promotion_destination_deliveries x join public.telegram_promotion_queue q on q.id=x.queue_id where x.language=p_language and x.status in ('pending','retry') and (x.expires_at<=t or q.status='cancelled' or not exists(select 1 from public.telegram_promotion_destinations a join public.telegram_promotion_settings s on s.language=a.language where a.id=x.destination_id and a.chat_id=x.chat_id and a.language=x.language and a.enabled and s.enabled and not exists(select 1 from public.telegram_promotion_settings other where other.channel_id=a.chat_id))) order by x.available_at limit 20 for update of x skip locked)
  update public.telegram_promotion_destination_deliveries x set status='cancelled',error_code='DELIVERY_DESTINATION_OR_WINDOW_CHANGED',finished_at=t from stale where x.id=stale.id;
  select x.* into d from public.telegram_promotion_destination_deliveries x join public.telegram_promotion_queue q on q.id=x.queue_id
  join public.telegram_promotion_destinations a on a.id=x.destination_id and a.chat_id=x.chat_id and a.language=x.language
  join public.telegram_promotion_settings s on s.language=x.language
  where x.language=p_language and x.status in ('pending','retry') and x.attempts<5 and x.available_at<=t and x.expires_at>t and q.status<>'cancelled' and a.enabled and s.enabled
    and not exists(select 1 from public.telegram_promotion_settings other where other.channel_id=x.chat_id)
  order by case when q.kind='update' then 0 else 1 end,x.available_at,x.id limit 1 for update of x skip locked;
  if not found then return null; end if;
  select * into j from public.telegram_promotion_queue where id=d.queue_id;
  if not found then return null; end if;
  update public.telegram_promotion_destination_deliveries set status='sending',attempts=attempts+1,claim_id=gen_random_uuid(),lease_until=t+interval '2 minutes',error_code=null where id=d.id returning * into d;
  return jsonb_build_object('id',d.id,'claimId',d.claim_id,'chatId',d.chat_id,'language',d.language,'attempt',d.attempts,'job',to_jsonb(j));
end;
$$;

create or replace function public.telegram_promotion_delivery_confirm_v1(p_id uuid,p_claim uuid,p_payload jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
select exists(select 1 from public.telegram_promotion_destination_deliveries d join public.telegram_promotion_queue q on q.id=d.queue_id
join public.telegram_promotion_destinations a on a.id=d.destination_id and a.language=d.language and a.chat_id=d.chat_id
join public.telegram_promotion_settings s on s.language=d.language
where d.id=p_id and d.claim_id=p_claim and d.status='sending' and d.lease_until>now()+interval '20 seconds' and d.expires_at>now() and q.status<>'cancelled' and q.payload=p_payload and a.enabled and s.enabled and not exists(select 1 from public.telegram_promotion_settings other where other.channel_id=d.chat_id));
$$;

create or replace function public.telegram_promotion_delivery_finish_v1(p_id uuid,p_claim uuid,p_outcome text,p_error text default null,p_ids bigint[] default null,p_group text default null,p_revision integer default null,p_retry_seconds integer default null)
returns boolean language plpgsql security invoker set search_path='' as $$
declare d public.telegram_promotion_destination_deliveries%rowtype; t timestamptz:=clock_timestamp(); outcome text:=p_outcome; retry_at timestamptz;
begin
  if p_outcome is null or p_outcome not in ('sent','retry','failed','uncertain','cancelled') then return false; end if;
  if p_outcome='sent' then
    if p_error is not null or p_ids is null or cardinality(p_ids) not between 1 and 5 or array_position(p_ids,null::bigint) is not null or not (0<all(p_ids)) or (select count(distinct i) from unnest(p_ids) i)<>cardinality(p_ids) or (cardinality(p_ids)>1 and (p_group is null or char_length(p_group) not between 1 and 200)) or (cardinality(p_ids)=1 and p_group is not null) or (p_revision is not null and p_revision<1) then return false; end if;
  elsif p_error is null or p_error !~ '^[A-Z0-9_]{1,100}$' or p_ids is not null or p_group is not null or p_revision is not null then return false; end if;
  if p_outcome='retry' and (p_retry_seconds is null or p_retry_seconds not between 60 and 3600) then return false; end if;
  select * into d from public.telegram_promotion_destination_deliveries where id=p_id and claim_id=p_claim and status='sending' and lease_until>t for update;
  if not found then return false; end if;
  if outcome='retry' then
    retry_at:=t+make_interval(secs=>p_retry_seconds);
    if d.attempts>=5 or retry_at>=d.expires_at then outcome:='failed'; end if;
  end if;
  update public.telegram_promotion_destination_deliveries set status=outcome,claim_id=null,lease_until=null,error_code=p_error,message_ids=p_ids,media_group_id=p_group,sent_revision=p_revision,available_at=case when outcome='retry' then retry_at else available_at end,finished_at=case when outcome='retry' then null else t end where id=d.id;
  return true;
end;
$$;

revoke all on function public.telegram_promotion_delivery_stage_v1(uuid,integer),public.telegram_promotion_delivery_claim_v1(text),public.telegram_promotion_delivery_confirm_v1(uuid,uuid,jsonb),public.telegram_promotion_delivery_finish_v1(uuid,uuid,text,text,bigint[],text,integer,integer) from public,anon,authenticated;
grant execute on function public.telegram_promotion_delivery_stage_v1(uuid,integer),public.telegram_promotion_delivery_claim_v1(text),public.telegram_promotion_delivery_confirm_v1(uuid,uuid,jsonb),public.telegram_promotion_delivery_finish_v1(uuid,uuid,text,text,bigint[],text,integer,integer) to service_role;
commit;
