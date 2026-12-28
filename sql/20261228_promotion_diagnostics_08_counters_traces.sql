begin;
create table if not exists public.promotion_diagnostics_counters(day date,stage text,status text,n bigint not null,primary key(day,stage,status));
create table if not exists public.promotion_diagnostics_traces(id bigint generated always as identity primary key,event jsonb not null,seen timestamptz not null);
alter table public.promotion_diagnostics_counters enable row level security;
alter table public.promotion_diagnostics_traces enable row level security;
revoke all on public.promotion_diagnostics_counters,public.promotion_diagnostics_traces from public,anon,authenticated;
grant select,insert,update,delete on public.promotion_diagnostics_counters,public.promotion_diagnostics_traces to service_role;
grant usage,select on sequence public.promotion_diagnostics_traces_id_seq to service_role;
create or replace function public.promotion_diagnostics_record_v2(p_batch jsonb) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare bid uuid; result_value jsonb; created timestamptz; c jsonb; t jsonb;
begin
 bid:=(p_batch->>'batchId')::uuid; created:=(p_batch->>'createdAt')::timestamptz;
 if bid is null or created is null or created>now()+interval '5 minutes' then raise exception 'invalid batch identity'; end if;
 if created<now()-interval '7 days' then return jsonb_build_object('expired',true); end if;
 perform 1 from public.promotion_diagnostics_control where id for update;
 delete from public.promotion_diagnostics_batch_receipts where received_at<now()-interval '8 days';
 select result into result_value from public.promotion_diagnostics_batch_receipts where batch_id=bid;
 if found then return result_value; end if;
 if jsonb_array_length(coalesce(p_batch->'counters','[]'::jsonb))>200 or jsonb_array_length(coalesce(p_batch->'traces','[]'::jsonb))>300 then raise exception 'diagnostic limit'; end if;
 result_value:=public.promotion_diagnostics_record_v1(p_batch);
 for c in select value from jsonb_array_elements(coalesce(p_batch->'counters','[]'::jsonb)) loop
  if c->>'stage' !~ '^[a-zA-Z0-9_.:-]{1,100}$' or c->>'status' not in ('success','failed','skipped','disabled','unknown') or (c->>'count')::bigint not between 1 and 1000000000 then raise exception 'invalid counter'; end if;
  insert into public.promotion_diagnostics_counters as d(day,stage,status,n) values((created at time zone 'UTC')::date,c->>'stage',c->>'status',(c->>'count')::bigint) on conflict(day,stage,status) do update set n=d.n+excluded.n;
 end loop;
 for t in select value from jsonb_array_elements(coalesce(p_batch->'traces','[]'::jsonb)) loop
  if t->>'traceId' ~ '^[a-zA-Z0-9_.:-]{1,100}$' and (t->>'at')::timestamptz between now()-interval '7 days' and now()+interval '5 minutes' then
   insert into public.promotion_diagnostics_traces(event,seen) values(t,(t->>'at')::timestamptz);
  end if;
 end loop;
 delete from public.promotion_diagnostics_traces where id in (select id from public.promotion_diagnostics_traces order by seen desc,id desc offset 3000);

 insert into public.promotion_diagnostics_batch_receipts(batch_id,result) values(bid,result_value);
 return result_value;
end; $$;

create or replace function public.promotion_diagnostics_read_v3(p_offset integer default 0,p_limit integer default 20) returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 select public.promotion_diagnostics_read_v1(p_offset,p_limit)||jsonb_build_object('counters',coalesce((select jsonb_agg(to_jsonb(c)) from (select stage,status,sum(n) as count from public.promotion_diagnostics_counters where day >= (now() at time zone 'UTC')::date-6 group by stage,status)c),'[]'::jsonb),'traces',coalesce((select jsonb_agg(event order by seen,id) from public.promotion_diagnostics_traces where seen>=now()-interval '7 days'),'[]'::jsonb));
$$;
create or replace function public.promotion_diagnostics_cleanup_v3() returns integer language plpgsql security invoker set search_path=public,pg_temp as $$
declare n integer; begin
 n:=public.promotion_diagnostics_cleanup_v1();
 delete from public.promotion_diagnostics_counters where day < (now() at time zone 'UTC')::date-6;
 delete from public.promotion_diagnostics_traces where seen<now()-interval '7 days';
 delete from public.promotion_diagnostics_batch_receipts where received_at<now()-interval '8 days';
 return n;
end; $$;
revoke all on function public.promotion_diagnostics_read_v3(integer,integer),public.promotion_diagnostics_cleanup_v3() from public,anon,authenticated;
grant execute on function public.promotion_diagnostics_read_v3(integer,integer),public.promotion_diagnostics_cleanup_v3() to service_role;
commit;
