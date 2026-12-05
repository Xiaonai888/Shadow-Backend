-- Shadow SEO private source. Apply 01 -> 04 in order, only after owner approval.
-- No backfill, triggers, public data grants, scheduled jobs or production table
-- changes in this migration. The RPC stays unavailable until later activation.
begin;
create schema if not exists shadow_seo;
revoke all on schema shadow_seo from public, anon, authenticated, service_role;

create table if not exists shadow_seo.catalog_state (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0 check (revision between 0 and 9007199254740991),
  journal_floor bigint not null default 0 check (journal_floor >= 0 and journal_floor <= revision),
  ready boolean not null default false
);
insert into shadow_seo.catalog_state(singleton) values (true) on conflict do nothing;

-- Only the public title projection; not a copy of public.stories.
create table if not exists shadow_seo.catalog (
  id uuid primary key,
  title text not null check (char_length(title) between 1 and 500),
  language text not null check (language in ('km','en','zh','ja','ko'))
);

-- Committed ordered changes. Private retention/acknowledgement and pruning
-- must be installed before activation. No unbounded public read is provided.
create table if not exists shadow_seo.journal (
  revision bigint primary key check (revision between 1 and 9007199254740991),
  id uuid not null,
  kind text not null check (kind in ('upsert','remove')),
  title text,
  language text,
  check ((kind = 'remove' and title is null and language is null) or
         (kind = 'upsert' and title is not null and char_length(title) between 1 and 500
          and language is not null and language in ('km','en','zh','ja','ko')))
);

alter table shadow_seo.catalog_state enable row level security;
alter table shadow_seo.catalog enable row level security;
alter table shadow_seo.journal enable row level security;
revoke all on all tables in schema shadow_seo from public, anon, authenticated, service_role;
commit;
