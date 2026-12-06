-- Private scheduler state. Install after 01-12. Does not start a scheduler,
-- enable the catalog, modify source tables, or invoke any external service.
begin;
create table if not exists shadow_seo.scheduler_state (
 singleton boolean primary key default true check(singleton),
 ack_revision bigint not null default 0 check(ack_revision between 0 and 9007199254740991),
 last_publish_at timestamptz,
 last_full_at timestamptz,
 force_full boolean not null default false,
 lease_token uuid,
 lease_until timestamptz,
 lease_mode text check(lease_mode in ('begin','reconcile','publish-full','publish-incremental')),
 check ((lease_token is null and lease_until is null and lease_mode is null) or
        (lease_token is not null and lease_until is not null and lease_mode is not null))
);
insert into shadow_seo.scheduler_state(singleton) values(true) on conflict do nothing;
alter table shadow_seo.scheduler_state enable row level security;
revoke all on shadow_seo.scheduler_state from public,anon,authenticated,service_role;
-- Bounded existence check for undelivered removal events, not a journal scan.
create index if not exists shadow_seo_journal_remove_idx on shadow_seo.journal(revision) where kind='remove';

create or replace function public.shadow_seo_scheduler_claim_v1(p_token uuid)
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare
 s shadow_seo.scheduler_state%rowtype;
 c shadow_seo.catalog_state%rowtype;
 r shadow_seo.reconcile_state%rowtype;
 t timestamptz:=clock_timestamp();
 m text;
begin
 if p_token is null then raise exception 'SEO_SCHEDULER_INVALID_TOKEN' using errcode='22023'; end if;
 if not pg_try_advisory_xact_lock(179850201,8001) then return jsonb_build_object('status','busy'); end if;
 select * into strict s from shadow_seo.scheduler_state where singleton for update;
 if s.lease_until>t then return jsonb_build_object('status','busy'); end if;
 select * into strict c from shadow_seo.catalog_state where singleton;
 if not c.ready then return jsonb_build_object('status','disabled'); end if;
 select * into strict r from shadow_seo.reconcile_state where singleton;
 -- Initial activation is manual; the scheduler will not mark the catalog ready.
 if s.force_full or s.last_full_at is null or s.ack_revision<c.journal_floor then
   m:='publish-full';
 elsif exists(select 1 from shadow_seo.dirty_queue where urgent)
    or exists(select 1 from shadow_seo.journal where kind='remove' and revision>s.ack_revision) then
   m:='publish-incremental';
 elsif r.phase in ('stories','catalog') then m:='reconcile';
 elsif r.completed_at is null or r.completed_at<=t-interval '30 days' then m:='begin';
 elsif r.completed_at>s.last_full_at then m:='publish-full';
 elsif s.last_publish_at is null or s.last_publish_at<=t-interval '7 days' then m:='publish-incremental';
 else return jsonb_build_object('status','idle');
 end if;
 update shadow_seo.scheduler_state set lease_token=p_token,lease_until=t+interval '10 minutes',lease_mode=m where singleton;
 return jsonb_build_object('status','claimed','mode',m);
end $$;

-- Only acknowledge a revision confirmed by the existing publisher's R2 CAS.
-- A lost/expired lease cannot record success. A new tick recovers safely.
create or replace function public.shadow_seo_scheduler_finish_v1(p_token uuid,p_outcome text,p_ack bigint default null)
returns boolean language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare
 s shadow_seo.scheduler_state%rowtype;
 c shadow_seo.catalog_state%rowtype;
 t timestamptz:=clock_timestamp();
begin
 if p_token is null or p_outcome is null or p_outcome not in ('success','continue','failed','full_required') then raise exception 'SEO_SCHEDULER_INVALID_FINISH' using errcode='22023'; end if;
 select * into strict s from shadow_seo.scheduler_state where singleton for update;
 if s.lease_token is distinct from p_token or s.lease_until<=t then return false; end if;
 if p_outcome='success' and s.lease_mode in ('publish-full','publish-incremental') then
   select * into strict c from shadow_seo.catalog_state where singleton;
   if p_ack is null or p_ack<s.ack_revision or p_ack>c.revision then raise exception 'SEO_SCHEDULER_INVALID_ACK' using errcode='22023'; end if;
   update shadow_seo.scheduler_state set ack_revision=p_ack,last_publish_at=t,
     last_full_at=case when s.lease_mode='publish-full' then t else last_full_at end,
     force_full=case when s.lease_mode='publish-full' then false else force_full end where singleton;
 elsif p_ack is not null then raise exception 'SEO_SCHEDULER_UNEXPECTED_ACK' using errcode='22023';
 elsif p_outcome='full_required' then
   if s.lease_mode<>'publish-incremental' then raise exception 'SEO_SCHEDULER_INVALID_FALLBACK' using errcode='22023'; end if;
   update shadow_seo.scheduler_state set force_full=true where singleton;
 end if;
 update shadow_seo.scheduler_state set lease_token=null,lease_until=null,lease_mode=null where singleton;
 return true;
end $$;
revoke all on function public.shadow_seo_scheduler_claim_v1(uuid) from public,anon,authenticated,service_role;
revoke all on function public.shadow_seo_scheduler_finish_v1(uuid,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.shadow_seo_scheduler_claim_v1(uuid) to service_role;
grant execute on function public.shadow_seo_scheduler_finish_v1(uuid,text,bigint) to service_role;
commit;
