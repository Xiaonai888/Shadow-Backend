-- Batch 02 / 1. Run as postgres in Supabase SQL editor. No existing payment tables modified.
begin;
create table if not exists public.shadow_receipt_submissions_v1 (
  submission_id uuid primary key,
  reader_id text not null check (length(reader_id) between 1 and 200),
  author_id text not null check (length(author_id) between 1 and 200),
  conversation_id text not null check (length(conversation_id) between 1 and 200),
  campaign_id text not null check (length(campaign_id) between 1 and 200),
  staging_key text not null unique,
  sealed_key text not null unique,
  content_type text not null check (content_type in ('image/jpeg','image/png','image/webp')),
  byte_size integer not null check (byte_size between 1 and 3145728),
  state text not null default 'upload_pending' check (state in ('upload_pending','needs_review','awaiting_order')),
  ocr_hint jsonb,
  object_etag text,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '10 minutes'),
  submitted_at timestamptz,
  check (reader_id <> author_id),
  check (staging_key = 'payment-receipts/staging/' || submission_id::text),
  check (sealed_key = 'payment-receipts/sealed/' || submission_id::text),
  check (expires_at > created_at),
  check ((state = 'upload_pending' and submitted_at is null and object_etag is null and ocr_hint is null)
      or (state <> 'upload_pending' and submitted_at is not null and object_etag is not null and ocr_hint is not null))
);
create index if not exists shadow_receipt_review_v1_idx on public.shadow_receipt_submissions_v1 (state, created_at desc);
create index if not exists shadow_receipt_conversation_v1_idx on public.shadow_receipt_submissions_v1 (conversation_id, created_at desc);
create index if not exists shadow_receipt_reader_v1_idx on public.shadow_receipt_submissions_v1 (reader_id, created_at desc);
create table if not exists public.shadow_receipt_events_v1 (
  event_id bigint generated always as identity primary key,
  submission_id uuid not null references public.shadow_receipt_submissions_v1(submission_id) on delete restrict,
  event_type text not null check (event_type in ('reserved','submitted')),
  created_at timestamptz not null default clock_timestamp(),
  unique (submission_id, event_type)
);
alter table public.shadow_receipt_submissions_v1 enable row level security;
alter table public.shadow_receipt_events_v1 enable row level security;
revoke all on public.shadow_receipt_submissions_v1, public.shadow_receipt_events_v1 from public, anon, authenticated, service_role;
revoke all on sequence public.shadow_receipt_events_v1_event_id_seq from public, anon, authenticated, service_role;
-- Only the trusted backend may read. No browser policies, no direct service-role writes.
grant select on public.shadow_receipt_submissions_v1, public.shadow_receipt_events_v1 to service_role;
commit;
