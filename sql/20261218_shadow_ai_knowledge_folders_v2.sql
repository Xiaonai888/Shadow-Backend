-- Additive metadata migration. Run in Supabase SQL Editor before adding the folder API.
-- Word contents and original files are deliberately not stored here.
begin;

create table public.shadow_ai_knowledge_folders_v2 (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  name_key text not null check (char_length(name_key) between 1 and 200),
  version integer not null default 1 check (version between 1 and 2147483646),
  created_by text not null check (char_length(created_by) between 1 and 128),
  updated_by text not null check (char_length(updated_by) between 1 and 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shadow_ai_knowledge_folders_v2_name_key_unique unique (name_key)
);

alter table public.shadow_ai_knowledge_folders_v2 enable row level security;
revoke all on table public.shadow_ai_knowledge_folders_v2 from public, anon, authenticated;
grant select, insert, update, delete on table public.shadow_ai_knowledge_folders_v2 to service_role;

-- The unique name_key index also supports ordered folder listing.
-- Later document metadata must reference folder id with ON DELETE RESTRICT.
commit;
