-- Stage 08. Install only after 01-04 and verification. No production triggers,
-- backfill, cron, or activation are installed by this file.
begin;
create table if not exists shadow_seo.dirty_queue (
  kind text not null check (kind in ('story','author','user')),
  id uuid not null,
  urgent boolean not null default false,
  queued_at timestamptz not null default clock_timestamp(),
  cursor_id uuid,
  primary key(kind,id),
  check (kind <> 'story' or cursor_id is null)
);
create index if not exists shadow_seo_dirty_order_idx
  on shadow_seo.dirty_queue(urgent desc,queued_at,kind,id);
alter table shadow_seo.dirty_queue enable row level security;
revoke all on shadow_seo.dirty_queue from public,anon,authenticated,service_role;

create table if not exists shadow_seo.reconcile_state (
  singleton boolean primary key default true check(singleton),
  phase text not null default 'idle' check(phase in ('idle','stories','catalog','done')),
  cursor_id uuid,
  started_at timestamptz,
  completed_at timestamptz
);
insert into shadow_seo.reconcile_state(singleton) values(true) on conflict do nothing;
alter table shadow_seo.reconcile_state enable row level security;
revoke all on shadow_seo.reconcile_state from public,anon,authenticated,service_role;

-- Coalesce repeated changes by ID. Rewind owner-scope scans on new events so
-- changes committed during a scan cannot be silently missed. Urgency is sticky.
create or replace function shadow_seo.enqueue_dirty(p_kind text,p_id uuid,p_urgent boolean)
returns void language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
begin
  if p_id is null then return; end if;
  if p_kind is null or p_kind not in ('story','author','user') or p_urgent is null then
    raise exception 'SEO_DIRTY_INVALID' using errcode='22023';
  end if;
  insert into shadow_seo.dirty_queue as q(kind,id,urgent)
    values(p_kind,p_id,p_urgent)
  on conflict(kind,id) do update set
    urgent=q.urgent or excluded.urgent,
    cursor_id=null
  where q.cursor_id is not null or (excluded.urgent and not q.urgent);
end $$;
revoke all on function shadow_seo.enqueue_dirty(text,uuid,boolean) from public,anon,authenticated,service_role;
commit;
