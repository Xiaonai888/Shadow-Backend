begin;
create table if not exists public.shared_promotion_update_snapshots (
 source_queue_id uuid primary key references public.shared_promotion_selections(source_queue_id) on delete cascade,
 content jsonb not null check(jsonb_typeof(content)='object' and octet_length(content::text)<=30000),
 created_at timestamptz not null default now()
);
alter table public.shared_promotion_update_snapshots enable row level security;
revoke all on public.shared_promotion_update_snapshots from public,anon,authenticated;
grant select,insert on public.shared_promotion_update_snapshots to service_role;
create or replace function public.shared_promotion_snapshot_write_v12(p_queue uuid,p_attempt integer,p_content jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare s public.shared_promotion_selections%rowtype;
begin
 perform 1 from public.telegram_promotion_queue where id=p_queue and status='sending' and attempts=p_attempt for update;
 if not found then return false; end if;
 select * into s from public.shared_promotion_selections where source_queue_id=p_queue and post_kind='update' and expires_at>now();
 if not found then return false; end if;
 if p_content is null or jsonb_typeof(p_content)<>'object' or octet_length(p_content::text)>30000 or p_content->>'version' is distinct from '1' or p_content->>'kind' is distinct from 'update' or p_content->>'language' is distinct from s.language or p_content->'stories'->0->>'id' is distinct from s.items->0->>'storyId' or p_content->'stories'->0->>'episodeId' is distinct from s.items->0->>'episodeId' then return false; end if;
 insert into public.shared_promotion_update_snapshots(source_queue_id,content) values(p_queue,p_content) on conflict do nothing;
 return exists(select 1 from public.shared_promotion_update_snapshots where source_queue_id=p_queue and content=p_content);
end; $$;
create or replace function public.shared_promotion_snapshot_read_v12(p_queue uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select x.content from public.shared_promotion_update_snapshots x join public.shared_promotion_selections s using(source_queue_id) where x.source_queue_id=p_queue and s.expires_at>now();
$$;
revoke all on function public.shared_promotion_snapshot_write_v12(uuid,integer,jsonb),public.shared_promotion_snapshot_read_v12(uuid) from public,anon,authenticated;
grant execute on function public.shared_promotion_snapshot_write_v12(uuid,integer,jsonb),public.shared_promotion_snapshot_read_v12(uuid) to service_role;
commit;
