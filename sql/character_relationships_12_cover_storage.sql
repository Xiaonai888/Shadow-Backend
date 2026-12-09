-- Workspace / cover foundation. Additive only; no existing data or wallet mutations.
-- No upload route is enabled by this migration. Cleanup and draft publication follow.
begin;
create table if not exists public.character_relationship_cover_uploads (
  id uuid primary key,
  author_id text not null references public.character_relationship_quotas(author_id),
  bytes integer not null check (bytes between 30 and 512000),
  state text not null default 'reserved' check (state in ('reserved','copying','ready')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  ready_at timestamptz,
  unique(id,author_id),
  check ((state='reserved' and claimed_at is null and ready_at is null)
    or (state='copying' and claimed_at is not null and ready_at is null)
    or (state='ready' and claimed_at is not null and ready_at is not null))
);
create index if not exists cr_cover_upload_owner_idx on public.character_relationship_cover_uploads(author_id,created_at);
alter table public.character_relationship_cover_uploads enable row level security;
revoke all on public.character_relationship_cover_uploads from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.character_relationship_cover_uploads to service_role;
-- Null is valid: family cover is always optional. Composite FK prevents cross-author attachment.
alter table public.character_relationship_structures add column if not exists cover_id uuid;
do $$ begin
  if not exists(select 1 from pg_constraint where conname='cr_structure_cover_owner_fk' and conrelid='public.character_relationship_structures'::regclass) then
    alter table public.character_relationship_structures add constraint cr_structure_cover_owner_fk
      foreign key(cover_id,author_id) references public.character_relationship_cover_uploads(id,author_id);
  end if;
end $$;
create unique index if not exists cr_structure_cover_unique_idx on public.character_relationship_structures(cover_id) where cover_id is not null;

create or replace function public.cr_cover_upload_v1(p_user_id text,p_action text,p_id uuid,p_bytes integer default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_author text; v_row public.character_relationship_cover_uploads%rowtype;
begin
  if p_action is null or p_action not in ('reserve','get','claim','complete') or p_id is null then raise exception 'CR_COVER_INVALID'; end if;
  v_author:=public.cr_owner_v1(p_user_id,p_action<>'get');
  select * into v_row from public.character_relationship_cover_uploads where id=p_id and author_id=v_author;
  if p_action='reserve' then
    if p_bytes is null or p_bytes not between 30 and 512000 then raise exception 'CR_COVER_SIZE'; end if;
    if not found then
      -- Until cleanup is installed, the hard cap includes expired and abandoned records.
      if (select count(*) from public.character_relationship_cover_uploads c where c.author_id=v_author and not exists(select 1 from public.character_relationship_structures s where s.cover_id=c.id and s.deleted_at is null))>=20 then raise exception 'CR_COVER_STAGE_FULL'; end if;
      insert into public.character_relationship_cover_uploads(id,author_id,bytes) values(p_id,v_author,p_bytes) on conflict(id) do nothing returning * into v_row;
      if not found then raise exception 'CR_COVER_NOT_FOUND'; end if;
    elsif v_row.bytes<>p_bytes then raise exception 'CR_REQUEST_CONFLICT'; end if;
    if v_row.state='reserved' and v_row.created_at<now()-interval '10 minutes' then raise exception 'CR_COVER_EXPIRED'; end if;
  elsif not found then raise exception 'CR_COVER_NOT_FOUND';
  elsif p_action='claim' then
    if v_row.state='copying' then raise exception 'CR_COVER_IN_PROGRESS'; end if;
    if v_row.state='reserved' then
      if v_row.created_at<now()-interval '10 minutes' then raise exception 'CR_COVER_EXPIRED'; end if;
      update public.character_relationship_cover_uploads set state='copying',claimed_at=now() where id=p_id returning * into v_row;
    end if;
  elsif p_action='complete' then
    if v_row.state='reserved' then raise exception 'CR_COVER_INVALID'; end if;
    if v_row.state='copying' then
      update public.character_relationship_cover_uploads set state='ready',ready_at=now() where id=p_id returning * into v_row;
    end if;
  end if;
  return jsonb_build_object('ok',true,'id',v_row.id,'bytes',v_row.bytes,'state',v_row.state);
end $$;
revoke all on function public.cr_cover_upload_v1(text,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.cr_cover_upload_v1(text,text,uuid,integer) to service_role;
commit;
