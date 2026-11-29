begin;

create table if not exists public.shared_promotion_selections (
  source_queue_id uuid primary key references public.telegram_promotion_queue(id) on delete cascade,
  language text not null check(language in ('km','en','zh','ko','ja')),
  post_kind text not null check(post_kind in ('update','solo','group')),
  topic text,
  caption_id text check(caption_id is null or char_length(caption_id) between 1 and 200),
  items jsonb not null check(jsonb_typeof(items)='array' and jsonb_array_length(items) between 1 and 5),
  source_due_at timestamptz not null,
  selected_at timestamptz not null,
  expires_at timestamptz not null,
  check(expires_at>selected_at),
  check((post_kind='group' and caption_id is not null and jsonb_array_length(items) between 3 and 5) or (post_kind<>'group' and caption_id is null and jsonb_array_length(items)=1))
);
create index if not exists shared_promotion_selections_recent_v9_idx on public.shared_promotion_selections(language,selected_at,source_queue_id);
alter table public.shared_promotion_selections enable row level security;
revoke all on public.shared_promotion_selections from public,anon,authenticated;
grant select,insert,delete on public.shared_promotion_selections to service_role;

create or replace function public.shared_promotion_selection_stage_v9(p_queue uuid,p_attempt integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  j public.telegram_promotion_queue%rowtype;
  m public.telegram_promotion_v2_message_meta%rowtype;
  t timestamptz:=clock_timestamp();
  until_at timestamptz;
  rows jsonb;
  n integer;
begin
  if p_queue is null or p_attempt is null or p_attempt not between 1 and 5 then return jsonb_build_object('state','invalid'); end if;
  select * into j from public.telegram_promotion_queue where id=p_queue for update;
  if not found or j.status<>'sending' or j.attempts is distinct from p_attempt then return jsonb_build_object('state','claim_lost'); end if;
  if exists(select 1 from public.shared_promotion_selections where source_queue_id=p_queue) then return jsonb_build_object('state','existing'); end if;
  if j.due_at>t or (j.expires_at is not null and j.expires_at<=t) then return jsonb_build_object('state','expired'); end if;
  if j.kind not in ('update','solo','group') then return jsonb_build_object('state','unsupported'); end if;
  select * into m from public.telegram_promotion_v2_message_meta where queue_id=j.id;
  if not found or m.post_type is distinct from j.kind then return jsonb_build_object('state','unsupported'); end if;
  if j.kind='group' then
    select jsonb_agg(jsonb_build_object('storyId',g.story_id,'episodeId',g.episode_id) order by g.position),count(*) into rows,n
      from public.telegram_promotion_v2_group_stories g where g.queue_id=j.id;
    if n not between 3 and 5 or m.caption_id is null or m.topic is null or rows->0->>'storyId' is distinct from j.story_id::text or rows->0->>'episodeId' is distinct from j.episode_id::text then return jsonb_build_object('state','invalid'); end if;
    if (select count(distinct x->>'episodeId') from jsonb_array_elements(rows) x)<>n then return jsonb_build_object('state','invalid'); end if;
  else
    if j.story_id is null or j.episode_id is null then return jsonb_build_object('state','invalid'); end if;
    rows:=jsonb_build_array(jsonb_build_object('storyId',j.story_id,'episodeId',j.episode_id));
  end if;
  until_at:=least(coalesce(j.expires_at,t+interval '30 minutes'),t+interval '30 minutes');
  if until_at<=t then return jsonb_build_object('state','expired'); end if;
  insert into public.shared_promotion_selections(source_queue_id,language,post_kind,topic,caption_id,items,source_due_at,selected_at,expires_at)
  values(j.id,j.language,j.kind,m.topic,case when j.kind='group' then m.caption_id else null end,rows,j.due_at,t,until_at)
  on conflict do nothing;
  if not found then return jsonb_build_object('state','existing'); end if;
  return jsonb_build_object('state','staged');
end;
$$;

create or replace function public.shared_promotion_selection_list_v9(p_language text,p_limit integer default 20,p_after_at timestamptz default null,p_after_id uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
select coalesce(jsonb_agg(to_jsonb(s) order by s.selected_at,s.source_queue_id),'[]'::jsonb)
from (
  select e.source_queue_id,e.language,e.post_kind,e.topic,e.caption_id,e.items,e.source_due_at,e.selected_at,e.expires_at
  from public.shared_promotion_selections e
  join public.telegram_promotion_queue q on q.id=e.source_queue_id
  where p_language in ('km','en','zh','ko','ja') and e.language=p_language and e.expires_at>now()
    and q.status<>'cancelled'
    and ((p_after_at is null and p_after_id is null) or (p_after_at is not null and p_after_id is not null and (e.selected_at,e.source_queue_id)>(p_after_at,p_after_id)))
  order by e.selected_at,e.source_queue_id limit least(50,greatest(1,coalesce(p_limit,20)))
) s;
$$;

revoke all on function public.shared_promotion_selection_stage_v9(uuid,integer),public.shared_promotion_selection_list_v9(text,integer,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.shared_promotion_selection_stage_v9(uuid,integer),public.shared_promotion_selection_list_v9(text,integer,timestamptz,uuid) to service_role;
commit;
