-- Batch 19. Execute only after review, in Supabase SQL Editor.
-- No change to reader data, existing reports or existing job checkpoint.
begin;
create table if not exists public.shadow_growth_ai_reports (
  target_day date primary key,
  claim_token uuid not null,
  status text not null check (status in ('running','completed','failed')),
  source text check (source is null or source in ('ai','rules')),
  advice jsonb,
  error_code text,
  attempted_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint growth_ai_advice_bounded check (
    advice is null or (
      jsonb_typeof(advice) = 'array' and
      jsonb_array_length(advice) <= 5 and
      pg_column_size(advice) <= 12000
    )
  ),
  constraint growth_ai_terminal_state check (
    (status = 'running' and finished_at is null and source is null and advice is null and error_code is null)
    or (status = 'completed' and finished_at is not null and source = 'ai' and advice is not null and error_code is null)
    or (status = 'failed' and finished_at is not null and source = 'rules' and advice is not null and error_code = 'GROWTH_AI_PROVIDER_FAILED')
  )
);
alter table public.shadow_growth_ai_reports enable row level security;
revoke all on public.shadow_growth_ai_reports from public, anon, authenticated, service_role;
grant select on public.shadow_growth_ai_reports to service_role;

-- One claim per report target. Never re-claim after failed/partial execution:
-- a request may have reached the provider even if the response was lost.
create or replace function public.claim_shadow_growth_ai_report_v1(p_day date, p_token uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_token is null or p_day is distinct from
    ((now() at time zone 'Asia/Phnom_Penh')::date - 1) then
    raise exception 'INVALID_GROWTH_AI_DAY';
  end if;
  insert into public.shadow_growth_ai_reports(target_day,claim_token,status)
  values (p_day,p_token,'running') on conflict(target_day) do nothing;
  return found;
end; $$;

create or replace function public.finish_shadow_growth_ai_report_v1(
  p_day date, p_token uuid, p_status text, p_source text,
  p_advice jsonb, p_error_code text default null
) returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_day is null or p_token is null or
     p_status not in ('completed','failed') or
     (p_status = 'completed' and (p_source <> 'ai' or p_error_code is not null)) or
     (p_status = 'failed' and (p_source <> 'rules' or p_error_code <> 'GROWTH_AI_PROVIDER_FAILED')) or
     p_advice is null or jsonb_typeof(p_advice) <> 'array' or
     jsonb_array_length(p_advice) > 5 or pg_column_size(p_advice) > 12000 then
    raise exception 'INVALID_GROWTH_AI_OUTCOME';
  end if;
  -- Only sanitized, bounded recommendations. No arbitrary evidence or user data.
  if exists (
    select 1 from jsonb_array_elements(p_advice) a
    where jsonb_typeof(a) <> 'object'
       or (a - 'issue_id' - 'priority' - 'recommendation' - 'confidence' - 'requires_approval') <> '{}'::jsonb
       or jsonb_typeof(a->'issue_id') <> 'string'
       or length(a->>'issue_id') > 80
       or (a->>'issue_id') !~ '^decline_(active_readers|registrations|new_readers|returning_readers|recovered_readers)$'
       or (a->>'priority') not in ('high','medium','low')
       or jsonb_typeof(a->'recommendation') <> 'string'
       or length(a->>'recommendation') not between 1 and 500
       or (a->>'confidence') <> 'observed_signal'
       or (a->>'requires_approval') <> 'true'
  ) then
    raise exception 'INVALID_GROWTH_AI_ADVICE';
  end if;
  update public.shadow_growth_ai_reports
     set status=p_status,source=p_source,advice=p_advice,
         error_code=p_error_code,finished_at=now()
   where target_day=p_day and claim_token=p_token and status='running';
  return found;
end; $$;

revoke all on function public.claim_shadow_growth_ai_report_v1(date,uuid) from public,anon,authenticated;
revoke all on function public.finish_shadow_growth_ai_report_v1(date,uuid,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.claim_shadow_growth_ai_report_v1(date,uuid) to service_role;
grant execute on function public.finish_shadow_growth_ai_report_v1(date,uuid,text,text,jsonb,text) to service_role;
commit;
