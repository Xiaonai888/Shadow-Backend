-- REPLACE existing RPC with an optimistic compare-and-swap implementation.
-- Run in Supabase SQL Editor BEFORE deploying the updated backend service.
begin;

create or replace function public.shadow_distribution_save_states(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved_count integer := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) > 100 then
    raise exception 'INVALID_LIFECYCLE_BATCH';
  end if;

  -- Reject malformed/duplicate inputs, rather than silently accepting a partial batch.
  if exists (
    select 1 from jsonb_array_elements(p_rows) as item(v)
    where jsonb_typeof(item.v) <> 'object'
       or nullif(item.v->>'story_id', '') is null
       or nullif(item.v->'state'->>'lastSampleId', '') is null
       or jsonb_typeof(item.v->'state') <> 'object'
       or nullif(item.v->>'updated_at', '') is null
       or not (item.v ? 'expected_sample_id')
       or (jsonb_typeof(item.v->'expected_sample_id') not in ('null', 'string'))
  ) then
    raise exception 'INVALID_LIFECYCLE_ROW';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) as item(v)
    group by item.v->>'story_id' having count(*) > 1
  ) then
    raise exception 'DUPLICATE_LIFECYCLE_STORY';
  end if;

  with incoming as (
    select story_id, state, updated_at, expected_sample_id
    from jsonb_to_recordset(p_rows) as row_data (
      story_id uuid, state jsonb, updated_at timestamptz, expected_sample_id text
    )
  )
  insert into public.story_distribution_lifecycle_state as existing
    (story_id, state, updated_at)
  select i.story_id, i.state, i.updated_at
  from incoming i
  where i.expected_sample_id is null
  on conflict (story_id) do nothing;

  get diagnostics saved_count = row_count;

  with incoming as (
    select story_id, state, updated_at, expected_sample_id
    from jsonb_to_recordset(p_rows) as row_data (
      story_id uuid, state jsonb, updated_at timestamptz, expected_sample_id text
    )
  ), updated as (
    update public.story_distribution_lifecycle_state as existing
    set state = i.state, updated_at = i.updated_at
    from incoming i
    where existing.story_id = i.story_id
      and i.expected_sample_id is not null
      and existing.state->>'lastSampleId' = i.expected_sample_id
      and existing.updated_at < i.updated_at
      and existing.state->>'lastSampleId' is distinct from i.state->>'lastSampleId'
    returning existing.story_id
  )
  select saved_count + count(*)::integer into saved_count from updated;

  return saved_count;
end;
$$;

revoke all on function public.shadow_distribution_save_states(jsonb) from public, anon, authenticated;
grant execute on function public.shadow_distribution_save_states(jsonb) to service_role;
commit;
