begin;
create or replace function public.promotion_diagnostics_record_v1(p_batch jsonb) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare g jsonb; k text; n bigint; f jsonb; l jsonb; ft timestamptz; lt timestamptz; dropped bigint:=0; accepted bigint:=0; total integer;
begin
 if jsonb_typeof(p_batch->'groups') is distinct from 'array' or octet_length(p_batch::text)>1000000 then raise exception 'invalid batch'; end if;
 if jsonb_array_length(p_batch->'groups')>100 then raise exception 'batch limit'; end if;
 perform 1 from public.promotion_diagnostics_control where id for update;
 delete from public.promotion_diagnostics_groups where last_seen<now()-interval '7 days';
 select count(*) into total from public.promotion_diagnostics_groups;
 dropped:=greatest(0,coalesce((p_batch->>'overflow')::bigint,0));
 for g in select value from jsonb_array_elements(p_batch->'groups') loop
  k:=g->>'key'; n:=(g->>'count')::bigint; f:=g->'first'; l:=g->'last';
  if k is null or k !~ '^[0-9a-f]{64}$' or n is null or n<1 or n>1000000000 or f->>'key' is distinct from k or l->>'key' is distinct from k then raise exception 'invalid group'; end if;
  ft:=(f->>'at')::timestamptz; lt:=(l->>'at')::timestamptz;
  if ft is null or lt is null or ft>lt or lt>now()+interval '5 minutes' then raise exception 'invalid timestamps'; end if;
  if lt<now()-interval '7 days' then continue; end if;
  if not exists(select 1 from public.promotion_diagnostics_groups where key=k) then
   if total>=100 then dropped:=dropped+n; continue; end if;
   total:=total+1;
  end if;
  insert into public.promotion_diagnostics_groups as d(key,occurrences,first_seen,last_seen,first_event,last_event) values(k,n,ft,lt,f,l)
  on conflict(key) do update set occurrences=d.occurrences+excluded.occurrences,
   first_event=case when excluded.first_seen<d.first_seen then excluded.first_event else d.first_event end,
   last_event=case when excluded.last_seen>=d.last_seen then excluded.last_event else d.last_event end,
   first_seen=least(d.first_seen,excluded.first_seen),last_seen=greatest(d.last_seen,excluded.last_seen);
  accepted:=accepted+n;
 end loop;
 if dropped>0 then update public.promotion_diagnostics_control set overflow=case when overflow_at<now()-interval '7 days' then dropped else overflow+dropped end,overflow_at=now() where id; end if;
 return jsonb_build_object('accepted',accepted,'overflow',dropped,'groups',total);
end; $$;
revoke all on function public.promotion_diagnostics_record_v1(jsonb) from public,anon,authenticated;
grant execute on function public.promotion_diagnostics_record_v1(jsonb) to service_role;
commit;
