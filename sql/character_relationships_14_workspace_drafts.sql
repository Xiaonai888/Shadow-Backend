-- Drafts are not reader-visible. No changes to published members, wallet or quotas.
-- A new draft uses its own UUID, not a live structure ID. One active draft per existing map.
begin;
create table if not exists public.character_relationship_workspace_drafts (
  id uuid primary key,
  author_id text not null references public.character_relationship_quotas(author_id),
  structure_id uuid references public.character_relationship_structures(id),
  base_revision bigint,
  version bigint not null default 1 check(version between 1 and 9007199254740991),
  name text not null check(char_length(name)<=200),
  cover_id uuid,
  operations jsonb not null default '[]'::jsonb check(jsonb_typeof(operations)='array' and jsonb_array_length(operations)<=500 and octet_length(operations::text)<=262144),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check((structure_id is null and base_revision is null) or (structure_id is not null and base_revision is not null and base_revision between 0 and 9007199254740991)),
  foreign key(cover_id,author_id) references public.character_relationship_cover_uploads(id,author_id)
);
create unique index if not exists cr_workspace_one_draft_idx on public.character_relationship_workspace_drafts(structure_id) where structure_id is not null;
create index if not exists cr_workspace_draft_owner_idx on public.character_relationship_workspace_drafts(author_id,updated_at desc,id);
create index if not exists cr_workspace_draft_cover_idx on public.character_relationship_workspace_drafts(cover_id) where cover_id is not null;

-- Retain receipts to make a lost publish response safe to retry. No financial operation here.
create table if not exists public.character_relationship_workspace_receipts (
  author_id text not null references public.character_relationship_quotas(author_id),
  request_id uuid not null,
  draft_id uuid not null,
  draft_version bigint not null check(draft_version between 1 and 9007199254740991),
  structure_id uuid not null references public.character_relationship_structures(id),
  revision bigint not null check(revision>=0),
  visibility text not null check(visibility in ('private','public')),
  created_at timestamptz not null default now(),
  primary key(author_id,request_id),
  unique(author_id,draft_id)
);
alter table public.character_relationship_workspace_drafts enable row level security;
alter table public.character_relationship_workspace_receipts enable row level security;
revoke all on public.character_relationship_workspace_drafts,public.character_relationship_workspace_receipts from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.character_relationship_workspace_drafts to service_role;
grant select,insert on public.character_relationship_workspace_receipts to service_role;
commit;
