-- Batch 01 / 1. Additive schema only. No existing character or wallet rows changed.
begin;
create table if not exists public.character_relationship_quotas (
  author_id text primary key,
  purchased_slots integer not null default 0 check (purchased_slots between 0 and 9900)
);
create table if not exists public.character_relationship_structures (
  id uuid primary key default gen_random_uuid(),
  author_id text not null references public.character_relationship_quotas(author_id),
  request_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  visibility text not null default 'private' check (visibility in ('private','public')),
  purchased_member_slots integer not null default 0 check (purchased_member_slots between 0 and 9900),
  revision bigint not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique(author_id,request_id)
);
create index if not exists cr_structures_owner_idx on public.character_relationship_structures(author_id,created_at desc,id) where deleted_at is null;
create table if not exists public.character_relationship_members (
  structure_id uuid not null references public.character_relationship_structures(id) on delete cascade,
  character_id uuid not null references public.author_registered_characters(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 200),
  level integer not null check (level between 0 and 9999),
  created_at timestamptz not null default now(),
  primary key(structure_id,character_id)
);
create index if not exists cr_members_level_idx on public.character_relationship_members(structure_id,level,character_id);
create index if not exists cr_members_character_idx on public.character_relationship_members(character_id,structure_id);
create table if not exists public.character_relationship_connections (
  id uuid primary key default gen_random_uuid(),
  structure_id uuid not null,
  source_id uuid not null,
  target_id uuid not null,
  position text not null check (position in ('same','below')),
  label text not null check (char_length(btrim(label)) between 1 and 100),
  check(source_id <> target_id),
  foreign key(structure_id,source_id) references public.character_relationship_members(structure_id,character_id) on delete cascade,
  foreign key(structure_id,target_id) references public.character_relationship_members(structure_id,character_id) on delete cascade
);
create unique index if not exists cr_connections_pair_idx on public.character_relationship_connections(structure_id,least(source_id,target_id),greatest(source_id,target_id));
create index if not exists cr_connections_source_idx on public.character_relationship_connections(structure_id,source_id);
create index if not exists cr_connections_target_idx on public.character_relationship_connections(structure_id,target_id);
create table if not exists public.character_relationship_labels (
  id uuid primary key default gen_random_uuid(),
  author_id text not null references public.character_relationship_quotas(author_id),
  label text not null check (char_length(btrim(label)) between 1 and 100),
  created_at timestamptz not null default now()
);
create unique index if not exists cr_labels_unique_idx on public.character_relationship_labels(author_id,lower(btrim(label)));
create table if not exists public.character_relationship_purchases (
  id uuid primary key default gen_random_uuid(),
  author_id text not null references public.character_relationship_quotas(author_id),
  reader_user_id text not null,
  request_id uuid not null,
  kind text not null check (kind in ('structure','member')),
  structure_id uuid references public.character_relationship_structures(id),
  price integer not null check ((kind='structure' and price=10 and structure_id is null) or (kind='member' and price=1 and structure_id is not null)),
  balance_before bigint not null check(balance_before >= price),
  balance_after bigint not null check(balance_after = balance_before-price),
  purchased_slots_after integer not null check(purchased_slots_after between 1 and 9900),
  created_at timestamptz not null default now(),
  unique(reader_user_id,request_id)
);
create index if not exists cr_purchases_owner_idx on public.character_relationship_purchases(author_id,created_at desc);
-- Only trusted backend service role has access. Browser roles receive no grants/policies.
alter table public.character_relationship_quotas enable row level security;
alter table public.character_relationship_structures enable row level security;
alter table public.character_relationship_members enable row level security;
alter table public.character_relationship_connections enable row level security;
alter table public.character_relationship_labels enable row level security;
alter table public.character_relationship_purchases enable row level security;
revoke all on public.character_relationship_quotas,public.character_relationship_structures,public.character_relationship_members,public.character_relationship_connections,public.character_relationship_labels,public.character_relationship_purchases from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.character_relationship_quotas,public.character_relationship_structures,public.character_relationship_members,public.character_relationship_connections,public.character_relationship_labels to service_role;
grant select,insert on public.character_relationship_purchases to service_role;
commit;
