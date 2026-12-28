begin;
alter table public.promotion_diagnostics_groups add column if not exists sample_events jsonb not null default '[]'::jsonb;
create index if not exists promotion_diagnostics_traces_seen_idx on public.promotion_diagnostics_traces(seen);
create or replace function public.promotion_diagnostics_record_v2(p_batch jsonb) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare bid uuid; result_value jsonb; created timestamptz; c jsonb; t jsonb; g jsonb;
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
 for g in select value from jsonb_array_elements(p_batch->'groups') loop
 update public.promotion_diagnostics_groups d set sample_events=(select coalesce(jsonb_agg(v order by v->>'at' desc),'[]'::jsonb) from (select v from (select distinct on (coalesce(v->>'jobId',v->>'traceId',v::text)) v from jsonb_array_elements(d.sample_events || coalesce(g->'samples','[]'::jsonb) || jsonb_build_array(g->'first',g->'last')) a(v) where v->>'key'=d.key order by coalesce(v->>'jobId',v->>'traceId',v::text),v->>'at' desc) z order by v->>'at' desc limit 3) y) where d.key=g->>'key';
 end loop;
 delete from public.promotion_diagnostics_traces where seen<now()-interval '7 days';

 insert into public.promotion_diagnostics_batch_receipts(batch_id,result) values(bid,result_value);
 return result_value;
end; $$;

commit;
