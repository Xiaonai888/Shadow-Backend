-- Additive cleanup metadata; retain cover IDs as permanent tombstones after retirement.
-- No R2 deletion, draft deletion or wallet changes in this migration.
begin;
alter table public.character_relationship_cover_uploads
  add column if not exists unreferenced_since timestamptz,
  add column if not exists retired_at timestamptz,
  add column if not exists cleanup_lease_id uuid,
  add column if not exists cleanup_lease_until timestamptz,
  add column if not exists cleanup_next_at timestamptz,
  add column if not exists cleanup_done_at timestamptz,
  add column if not exists cleanup_attempts integer not null default 0;
-- Only replace checks involving the state column. Other checks (bytes, ownership) remain.
do $$
declare c record; v_state smallint; v_table regclass:='public.character_relationship_cover_uploads'::regclass;
begin
  select attnum into strict v_state from pg_attribute where attrelid=v_table and attname='state' and not attisdropped;
  for c in select conname from pg_constraint where conrelid=v_table and contype='c' and v_state=any(conkey) loop
    execute format('alter table public.character_relationship_cover_uploads drop constraint %I',c.conname);
  end loop;
end $$;
alter table public.character_relationship_cover_uploads
  add constraint cr_cover_state_v2 check (
    (state='reserved' and claimed_at is null and ready_at is null and retired_at is null)
    or (state='copying' and claimed_at is not null and ready_at is null and retired_at is null)
    or (state='ready' and claimed_at is not null and ready_at is not null and retired_at is null)
    or (state='retired' and retired_at is not null)),
  add constraint cr_cover_cleanup_state_v2 check (
    cleanup_attempts>=0 and ((cleanup_lease_id is null)=(cleanup_lease_until is null))
    and (state='retired' or (cleanup_lease_id is null and cleanup_next_at is null and cleanup_done_at is null and cleanup_attempts=0))
    and (cleanup_done_at is null or (state='retired' and cleanup_lease_id is null and cleanup_next_at is null)));
create index if not exists cr_cover_cleanup_pending_idx on public.character_relationship_cover_uploads(cleanup_next_at,id) where state='retired' and cleanup_done_at is null;
create index if not exists cr_cover_cleanup_ready_idx on public.character_relationship_cover_uploads(unreferenced_since,ready_at,id) where state='ready';
create index if not exists cr_cover_cleanup_stage_idx on public.character_relationship_cover_uploads(created_at,id) where state in ('reserved','copying');
commit;
