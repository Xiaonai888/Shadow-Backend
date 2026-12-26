begin;
create table if not exists public.shadow_growth_problem_memory (
 problem_key text primary key, first_seen date not null, last_seen date not null,
 evidence jsonb not null, status text not null default 'open' check(status in ('open','verified_resolved')),
 verified_solution text check(length(verified_solution)<=2000), check(first_seen<=last_seen)
);
alter table public.shadow_growth_problem_memory enable row level security;
revoke all on public.shadow_growth_problem_memory from public, anon, authenticated;
grant select on public.shadow_growth_problem_memory to service_role;
create or replace function public.observe_shadow_growth_problems_v1(p_day date,p_rows jsonb)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare r jsonb; n integer:=0; affected integer;
begin
 if p_day is null or p_day >= (now() at time zone 'Asia/Phnom_Penh')::date or p_day < (now() at time zone 'Asia/Phnom_Penh')::date-90 or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'invalid observation'; end if;
 if jsonb_array_length(p_rows)>5 then raise exception 'too many observations'; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
 if r->>'key' is null or r->>'key' !~ '^(daily|weekly|monthly):decline_(active_readers|registrations|new_readers|returning_readers|recovered_readers)$' or pg_column_size(r)>2048 then raise exception 'invalid problem'; end if;
 insert into public.shadow_growth_problem_memory as m(problem_key,first_seen,last_seen,evidence) values(r->>'key',p_day,p_day,jsonb_build_object('metric',r->>'metric','current',(r->>'current')::numeric,'previous',(r->>'previous')::numeric,'change_percent',(r->>'change_percent')::numeric,'priority',r->>'priority'))
 on conflict(problem_key) do update set last_seen=excluded.last_seen,evidence=excluded.evidence,status='open' where excluded.last_seen>m.last_seen;
 get diagnostics affected=row_count; n:=n+affected;
 end loop; return n;
end; $$;
revoke all on function public.observe_shadow_growth_problems_v1(date,jsonb) from public,anon,authenticated;
grant execute on function public.observe_shadow_growth_problems_v1(date,jsonb) to service_role;
commit;
