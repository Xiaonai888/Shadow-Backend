-- Character Registration Trash, batch 01/03.
-- Additive only. Apply before 17 and 18 in an isolated database first.
-- No existing data is modified; legacy deleted characters are not recoverable.
begin;
do $preflight$
begin
  if to_regclass('public.author_registered_characters') is null
    or to_regclass('public.author_character_media') is null
    or to_regclass('public.author_character_quotas') is null
    or to_regclass('public.author_character_profile_relationships') is null
    or to_regprocedure('public.author_character_action_v5(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz,jsonb,timestamptz)') is null
    or to_regprocedure('public.author_character_claim_cleanup_v1(integer)') is null
    or to_regprocedure('public.author_character_public_detail_v3(uuid)') is null
    or not exists(select 1 from pg_trigger where tgrelid='public.author_registered_characters'::regclass and tgname='author_character_seo_clear_profile_consent' and tgenabled in ('O','A'))
    or not exists(select 1 from pg_trigger where tgrelid='public.author_registered_characters'::regclass and tgname='author_character_seo_change' and tgenabled in ('O','A'))
  then raise exception 'CHARACTER_TRASH_SCHEMA_PREREQUISITES_MISSING';
  end if;
end;
$preflight$;

-- A trashed character stays in its original row and its images stay attached.
-- This preserves the row identity, references, and create-request idempotency.
-- deleted_at hides it from existing active/public projections. No old tombstone
-- is promoted into Trash. Author hide never changes the expiry or attachments.
alter table public.author_registered_characters
  add column if not exists trash_expires_at timestamptz,
  add column if not exists trash_author_hidden_at timestamptz;
do $constraint$
begin
  if not exists (select 1 from pg_constraint
    where conrelid='public.author_registered_characters'::regclass
      and conname='author_character_trash_window_check') then
    alter table public.author_registered_characters add constraint author_character_trash_window_check
      check (
        (trash_expires_at is null and trash_author_hidden_at is null)
        or (trash_expires_at is not null and deleted_at is not null
          and trash_expires_at=deleted_at+interval '2160 hours'
          and (trash_author_hidden_at is null or
            (trash_author_hidden_at>=deleted_at and trash_author_hidden_at<trash_expires_at)))
      );
  end if;
end;
$constraint$;
create index if not exists author_character_trash_owner_idx
  on public.author_registered_characters(author_id,deleted_at desc,id)
  where trash_expires_at is not null and trash_author_hidden_at is null;
create index if not exists author_character_trash_expiry_idx
  on public.author_registered_characters(trash_expires_at,id)
  where trash_expires_at is not null;
commit;
