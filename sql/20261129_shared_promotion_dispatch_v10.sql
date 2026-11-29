begin;

create table if not exists public.shared_promotion_dispatch_batches (
  source_queue_id uuid primary key references public.shared_promotion_selections(source_queue_id) on delete cascade,
  after_connection_id uuid,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists public.shared_promotion_dispatch_targets (
  source_queue_id uuid not null references public.shared_promotion_dispatch_batches(source_queue_id) on delete cascade,
  connection_id uuid not null,
  owner_type text not null default 'admin' check(owner_type='admin'),
  owner_id text not null default 'shadow' check(owner_id='shadow'),
  language text not null check(language in ('km','en','zh','ko','ja')),
  platform text not null check(platform in ('facebook','instagram','threads')),
  status text not null default 'pending' check(status in ('pending','linked','skipped')),
  social_job_id uuid references public.social_media_jobs(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  primary key(source_queue_id,connection_id),
  unique(social_job_id),
  foreign key(connection_id,owner_type,owner_id) references public.social_media_connections(id,owner_type,owner_id) on delete restrict,
  check((status='linked')=(social_job_id is not null))
);
create index if not exists shared_promotion_dispatch_ready_v10_idx on public.shared_promotion_dispatch_targets(created_at,source_queue_id,connection_id) where status='pending';
create index if not exists shared_promotion_dispatch_source_v10_idx on public.shared_promotion_selections(selected_at,source_queue_id);
create index if not exists shared_promotion_dispatch_connection_v10_idx on public.social_media_connections(promotion_language,id) where owner_type='admin' and owner_id='shadow' and status='connected';
alter table public.shared_promotion_dispatch_batches enable row level security;
alter table public.shared_promotion_dispatch_targets enable row level security;
revoke all on public.shared_promotion_dispatch_batches,public.shared_promotion_dispatch_targets from public,anon,authenticated;
grant select,insert,update,delete on public.shared_promotion_dispatch_batches,public.shared_promotion_dispatch_targets to service_role;

create or replace function public.shared_promotion_dispatch_stage_v10()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  s public.shared_promotion_selections%rowtype;
  b public.shared_promotion_dispatch_batches%rowtype;
  t timestamptz:=clock_timestamp();
  ids uuid[];
  page_ids uuid[];
  n integer;
  added integer;
  more boolean;
begin
  select e.* into s from public.shared_promotion_selections e
  join public.telegram_promotion_queue q on q.id=e.source_queue_id
  left join public.shared_promotion_dispatch_batches batch on batch.source_queue_id=e.source_queue_id
  where e.selected_at>=t-interval '30 minutes' and e.expires_at>t and q.status<>'cancelled' and batch.completed_at is null
  order by e.selected_at,e.source_queue_id limit 1 for update of e skip locked;
  if not found then return jsonb_build_object('state','idle'); end if;
  insert into public.shared_promotion_dispatch_batches(source_queue_id) values(s.source_queue_id) on conflict do nothing;
  select * into b from public.shared_promotion_dispatch_batches where source_queue_id=s.source_queue_id for update;
  if b.completed_at is not null then return jsonb_build_object('state','idle'); end if;
  select coalesce(array_agg(p.id order by p.id),'{}'::uuid[]) into ids from (
    select c.id from public.social_media_connections c
    join public.social_media_bot_assignments a on a.connection_id=c.id and a.owner_type='admin' and a.owner_id='shadow' and a.bot_key='promotion'
    where c.owner_type='admin' and c.owner_id='shadow' and c.platform in ('facebook','instagram','threads')
      and c.promotion_language=s.language and c.status='connected' and c.token_ciphertext is not null
      and (c.token_expires_at is null or c.token_expires_at>t)
      and c.created_at<=s.selected_at and a.created_at<=s.selected_at
      and (b.after_connection_id is null or c.id>b.after_connection_id)
    order by c.id limit 51
  ) p;
  n:=cardinality(ids);
  more:=n>50;
  page_ids:=ids[1:least(n,50)];
  insert into public.shared_promotion_dispatch_targets(source_queue_id,connection_id,language,platform)
    select s.source_queue_id,c.id,s.language,c.platform from public.social_media_connections c
    where c.id=any(page_ids) and c.owner_type='admin' and c.owner_id='shadow'
      and c.promotion_language=s.language and c.status='connected' and c.platform in ('facebook','instagram','threads')
    on conflict(source_queue_id,connection_id) do nothing;
  get diagnostics added=row_count;
  update public.shared_promotion_dispatch_batches set
    after_connection_id=case when n>0 then page_ids[least(n,50)] else after_connection_id end,
    completed_at=case when more then null else t end
  where source_queue_id=s.source_queue_id;
  return jsonb_build_object('state','staged','sourceId',s.source_queue_id,'added',added,'more',more);
end;
$$;

create or replace function public.shared_promotion_dispatch_ready_v10(p_limit integer default 20)
returns jsonb language sql stable security invoker set search_path='' as $$
select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at,r.source_queue_id,r.connection_id),'[]'::jsonb)
from (
  select d.source_queue_id,d.connection_id,d.language,d.platform,d.created_at,s.expires_at
  from public.shared_promotion_dispatch_targets d
  join public.shared_promotion_selections s on s.source_queue_id=d.source_queue_id and s.language=d.language
  join public.telegram_promotion_queue q on q.id=s.source_queue_id
  join public.social_media_connections c on c.id=d.connection_id and c.owner_type=d.owner_type and c.owner_id=d.owner_id
  join public.social_media_bot_assignments a on a.connection_id=c.id and a.owner_type=d.owner_type and a.owner_id=d.owner_id and a.bot_key='promotion'
  where d.status='pending' and s.expires_at>now() and q.status<>'cancelled'
    and c.promotion_language=d.language and c.platform=d.platform and c.status='connected'
    and c.token_ciphertext is not null and (c.token_expires_at is null or c.token_expires_at>now())
    and a.created_at<=s.selected_at
  order by d.created_at,d.source_queue_id,d.connection_id limit least(50,greatest(1,coalesce(p_limit,20)))
) r;
$$;

revoke all on function public.shared_promotion_dispatch_stage_v10(),public.shared_promotion_dispatch_ready_v10(integer) from public,anon,authenticated;
grant execute on function public.shared_promotion_dispatch_stage_v10(),public.shared_promotion_dispatch_ready_v10(integer) to service_role;
commit;
