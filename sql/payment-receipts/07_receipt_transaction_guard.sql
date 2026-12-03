-- Batch 03 / 2: future shared allocation ledger and read-only legacy conflict check.
-- No allocation writer is exposed yet. All existing payment writers must join the
-- same atomic claim protocol before any new auto-approval is enabled.
begin;
create table if not exists public.shadow_receipt_transaction_claims_v1 (
 trx_id text primary key check (trx_id ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{4,127}$'),
 submission_id uuid unique references public.shadow_receipt_submissions_v1(submission_id) on delete restrict,
 order_scope text not null check(length(order_scope) between 1 and 80),
 order_id text not null check(length(order_id) between 1 and 200),
 claimed_at timestamptz not null default clock_timestamp(),
 unique(order_scope,order_id)
);
alter table public.shadow_receipt_transaction_claims_v1 enable row level security;
revoke all on public.shadow_receipt_transaction_claims_v1 from public,anon,authenticated,service_role;
-- No INSERT/UPDATE/DELETE grants or public claim RPC in this batch.
create or replace function public.shadow_receipt_transaction_conflict_v1(p_trx_id text)
returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
 if p_trx_id is null or p_trx_id !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{4,127}$' then return true; end if;
 -- These columns were observed in telegramPayments.controller.js. Fail closed
 -- if the deployed schema differs. Even pending/cancelled links require review.
 return exists(select 1 from public.shadow_receipt_transaction_claims_v1 where trx_id=p_trx_id)
 or exists(select 1 from public.payment_transactions where aba_trx_id=p_trx_id)
 or exists(select 1 from public.shadow_mall_orders where aba_transaction_id=p_trx_id)
 or exists(select 1 from public.author_store_orders where aba_transaction_id=p_trx_id);
end;
$$;
revoke all on function public.shadow_receipt_transaction_conflict_v1(text) from public,anon,authenticated,service_role;
commit;
