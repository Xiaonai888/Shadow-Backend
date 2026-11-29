begin;

alter table public.author_auto_post_system
 add column if not exists premium_diamonds integer not null default 100 check (premium_diamonds between 1 and 100000),
 add column if not exists premium_days integer not null default 30 check (premium_days between 1 and 365),
 add column if not exists premium_facebook_limit integer not null default 5 check (premium_facebook_limit between 1 and 5);

create table if not exists public.author_auto_post_memberships (
 author_id uuid primary key references public.author_pages(id) on delete restrict,
 premium_expires_at timestamptz,
 primary_facebook_connection_id uuid references public.social_media_connections(id) on delete restrict,
 updated_at timestamptz not null default now()
);

create table if not exists public.author_auto_post_purchases (
 author_id uuid not null references public.author_pages(id) on delete restrict,
 user_id uuid not null,
 request_id uuid not null,
 product text not null check (product in ('premium','credits')),
 diamonds_spent integer not null check (diamonds_spent>0),
 units integer not null check (units>0),
 premium_expires_at timestamptz,
 wallet_balance_after bigint not null check (wallet_balance_after>=0),
 created_at timestamptz not null default now(),
 primary key(author_id,request_id),
 check ((product='premium')=(premium_expires_at is not null))
);

create index if not exists author_auto_post_premium_expiry_idx on public.author_auto_post_memberships(premium_expires_at,author_id) where premium_expires_at is not null;
create index if not exists author_auto_post_purchase_history_idx on public.author_auto_post_purchases(author_id,created_at desc,request_id desc);
create index if not exists author_auto_post_purchase_product_idx on public.author_auto_post_purchases(product,created_at desc);

alter table public.author_auto_post_memberships enable row level security;
alter table public.author_auto_post_purchases enable row level security;
revoke all on public.author_auto_post_memberships,public.author_auto_post_purchases from public,anon,authenticated;
grant select,insert,update on public.author_auto_post_memberships to service_role;
grant select,insert on public.author_auto_post_purchases to service_role;

commit;
