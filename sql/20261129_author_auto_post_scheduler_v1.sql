begin;

create table if not exists public.author_auto_post_scheduler_cursor (
 mode text primary key check(mode in ('update','promotion')),
 slot timestamptz not null,
 last_author uuid,
 completed boolean not null default false,
 updated_at timestamptz not null default clock_timestamp()
);
alter table public.author_auto_post_scheduler_cursor enable row level security;
revoke all on public.author_auto_post_scheduler_cursor from public,anon,authenticated;
grant select,insert,update on public.author_auto_post_scheduler_cursor to service_role;

create or replace function public.author_auto_post_schedule_batch_v1(p_mode text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 local_now timestamp:=clock_timestamp() at time zone 'Asia/Phnom_Penh';
 slot_key timestamptz;
 cursor_row public.author_auto_post_scheduler_cursor%rowtype;
 sys public.author_auto_post_system%rowtype;
 picked record;
 candidate record;
 outcome jsonb;
 last_id uuid;
 scanned integer:=0;
 queued integer:=0;
 skipped integer:=0;
 busy boolean:=false;
 done boolean:=false;
begin
 if p_mode is null or p_mode not in ('update','promotion') then return jsonb_build_object('state','invalid'); end if;
 if not pg_try_advisory_xact_lock(hashtextextended('author_auto_post_scheduler_v1',0)) then return jsonb_build_object('state','busy'); end if;
 select * into sys from public.author_auto_post_system where id=true;
 if not coalesce(sys.enabled,false) then return jsonb_build_object('state','disabled'); end if;
 if p_mode='update' then
  slot_key:=date_trunc('day',local_now) at time zone 'Asia/Phnom_Penh';
 else
  if local_now::time<time '07:00' then return jsonb_build_object('state','idle'); end if;
  slot_key:=(date_trunc('day',local_now)+(case when local_now::time>=time '18:00' then interval '18 hours' when local_now::time>=time '11:00' then interval '11 hours' else interval '7 hours' end)) at time zone 'Asia/Phnom_Penh';
 end if;
 insert into public.author_auto_post_scheduler_cursor(mode,slot) values(p_mode,slot_key) on conflict(mode) do nothing;
 select * into cursor_row from public.author_auto_post_scheduler_cursor where mode=p_mode for update;
 if cursor_row.slot<>slot_key then
  update public.author_auto_post_scheduler_cursor set slot=slot_key,last_author=null,completed=false,updated_at=clock_timestamp() where mode=p_mode returning * into cursor_row;
 end if;
 if cursor_row.completed then return jsonb_build_object('state','idle'); end if;
 last_id:=cursor_row.last_author;
 for picked in
  select cfg.author_id,cfg.selection_mode,cfg.story_ids from public.author_auto_post_settings cfg
  join public.author_pages a on a.id=cfg.author_id
  where cfg.enabled and cfg.posting_mode in (p_mode,'both') and (cfg.suspended_at is null or cfg.suspended_until<=now())
  and a.status='active' and (last_id is null or cfg.author_id>last_id)
  order by cfg.author_id limit 5
 loop
  if not pg_try_advisory_xact_lock(hashtextextended('author_auto_post:'||picked.author_id::text,0)) then busy:=true; exit; end if;
  last_id:=picked.author_id;
  scanned:=scanned+1;
  if not exists(
   select 1 from public.author_auto_post_entitled_connections_v1(picked.author_id) ent
   join public.social_media_connections c on c.id=ent.connection_id
   where c.owner_type='author' and c.owner_id=picked.author_id::text and c.platform=any(sys.enabled_platforms) and c.platform<>'tiktok'
   and c.status='connected' and not c.author_paused and not c.author_admin_paused and c.token_ciphertext is not null and (c.token_expires_at is null or c.token_expires_at>now())
  ) then skipped:=skipped+1; continue; end if;
  if not exists(
   select 1 where sys.weekly_free_posts>coalesce((select used::bigint+reserved from public.author_auto_post_weekly_usage where author_id=picked.author_id and week_start=date_trunc('week',local_now)::date),0)
   or exists(select 1 from public.author_auto_post_credit_balances where author_id=picked.author_id and available>0)
  ) then skipped:=skipped+1; continue; end if;
  if p_mode='promotion' and exists(select 1 from public.author_auto_post_groups g where g.author_id=picked.author_id and g.posting_mode='promotion' and g.scheduled_at>=slot_key) then skipped:=skipped+1; continue; end if;
  select s.id as story_id,e.id as episode_id into candidate
  from public.stories s join public.episodes e on e.story_id=s.id
  where s.author_id=picked.author_id and s.status='published' and s.deleted_at is null
  and (picked.selection_mode='all' or s.id=any(picked.story_ids))
  and e.status='published' and e.deleted_at is null and coalesce(e.first_published_at,e.published_at)<=now()
  and (case when p_mode='update' then coalesce(e.first_published_at,e.published_at)>=slot_key else coalesce(e.first_published_at,e.published_at)<(date_trunc('day',local_now) at time zone 'Asia/Phnom_Penh') end)
  and not exists(select 1 from public.author_auto_post_groups g where g.author_id=picked.author_id and g.dedupe_key='episode:'||e.id::text)
  and public.author_auto_post_eligible_v1(picked.author_id,s.id,e.id,p_mode,slot_key)
  order by coalesce(e.first_published_at,e.published_at) desc,e.id desc limit 1;
  if not found then skipped:=skipped+1; continue; end if;
  outcome:=public.author_auto_post_enqueue_v2(picked.author_id,candidate.story_id,candidate.episode_id,p_mode,clock_timestamp());
  if outcome->>'state'='queued' then queued:=queued+1;
  elsif outcome->>'state' in ('existing','disabled','ineligible','no_connections','no_credit') then skipped:=skipped+1;
  else raise exception 'AUTHOR_AUTO_POST_SCHEDULER_ENQUEUE_INVALID'; end if;
 end loop;
 done:=not busy and scanned<5;
 update public.author_auto_post_scheduler_cursor set last_author=case when done and p_mode='update' then null else last_id end,completed=done and p_mode='promotion',updated_at=clock_timestamp() where mode=p_mode;
 return jsonb_build_object('state',case when busy and scanned=0 then 'busy' else 'ok' end,'scanned',scanned,'queued',queued,'skipped',skipped,'more',not done);
end;
$$;
revoke all on function public.author_auto_post_schedule_batch_v1(text) from public,anon,authenticated;
grant execute on function public.author_auto_post_schedule_batch_v1(text) to service_role;
commit;
