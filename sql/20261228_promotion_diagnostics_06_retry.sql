begin;
create table if not exists public.promotion_diagnostics_batch_receipts (
 batch_id uuid primary key, received_at timestamptz not null default now(), result jsonb not null
);
alter table public.promotion_diagnostics_batch_receipts enable row level security;
revoke all on public.promotion_diagnostics_batch_receipts from public,anon,authenticated;
grant select,insert,delete on public.promotion_diagnostics_batch_receipts to service_role;
create or replace function public.promotion_diagnostics_record_v2(p_batch jsonb) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare bid uuid; result_value jsonb; created timestamptz;
begin
 bid:=(p_batch->>'batchId')::uuid; created:=(p_batch->>'createdAt')::timestamptz;
 if bid is null or created is null or created>now()+interval '5 minutes' then raise exception 'invalid batch identity'; end if;
 if created<now()-interval '7 days' then return jsonb_build_object('expired',true); end if;
 perform 1 from public.promotion_diagnostics_control where id for update;
 delete from public.promotion_diagnostics_batch_receipts where received_at<now()-interval '8 days';
 select result into result_value from public.promotion_diagnostics_batch_receipts where batch_id=bid;
 if found then return result_value; end if;
 result_value:=public.promotion_diagnostics_record_v1(p_batch);
 insert into public.promotion_diagnostics_batch_receipts(batch_id,result) values(bid,result_value);
 return result_value;
end; $$;
revoke all on function public.promotion_diagnostics_record_v2(jsonb) from public,anon,authenticated;
grant execute on function public.promotion_diagnostics_record_v2(jsonb) to service_role;
commit;
