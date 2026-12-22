-- Apply after 20261218_shadow_ai_knowledge_folders_v2.sql.
-- The document itself lives only in private Admin R2.
begin;

create table if not exists public.shadow_ai_knowledge_word_files_v2 (
  id uuid primary key,
  folder_id uuid not null references public.shadow_ai_knowledge_folders_v2(id) on delete restrict,
  name text not null check (char_length(name) between 6 and 200),
  name_key text not null check (char_length(name_key) between 6 and 300),
  size_bytes integer not null check (size_bytes between 4 and 2097152),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  batch_id uuid not null,
  batch_slot smallint not null check (batch_slot between 1 and 5),
  created_by text not null check (char_length(created_by) between 1 and 128),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ready_at timestamptz,
  status text not null default 'pending' check (status in ('pending','ready','deleting')),
  constraint shadow_knowledge_word_unique_batch_slot unique (folder_id, created_by, batch_id, batch_slot),
  constraint shadow_knowledge_word_unique_name unique (folder_id, name_key),
  constraint shadow_knowledge_word_unique_hash unique (folder_id, sha256),
  constraint shadow_knowledge_word_expiry check (expires_at > created_at),
  constraint shadow_knowledge_word_ready check (
    (status = 'pending' and ready_at is null) or
    (status = 'ready' and ready_at is not null) or status = 'deleting'
  )
);

create index if not exists shadow_knowledge_word_folder_page_idx
  on public.shadow_ai_knowledge_word_files_v2(folder_id, created_at desc, id desc);

alter table public.shadow_ai_knowledge_word_files_v2 enable row level security;
revoke all on table public.shadow_ai_knowledge_word_files_v2 from public, anon, authenticated;
grant select, insert, update, delete on table public.shadow_ai_knowledge_word_files_v2 to service_role;

commit;
