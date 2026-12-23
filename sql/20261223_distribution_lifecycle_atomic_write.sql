begin;

create or replace function public.shadow_distribution_save_states(
  p_rows jsonb
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved_count integer;
begin
  if p_rows is null
     or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'INVALID_LIFECYCLE_BATCH';
  end if;

  if jsonb_array_length(p_rows) > 100 then
    raise exception 'LIFECYCLE_BATCH_LIMIT';
  end if;

  insert into public.story_distribution_lifecycle_state as current_state (
    story_id,
    state,
    updated_at
  )
  select
    incoming.story_id,
    incoming.state,
    incoming.updated_at
  from jsonb_to_recordset(p_rows) as incoming (
    story_id uuid,
    state jsonb,
    updated_at timestamptz
  )
  where jsonb_typeof(incoming.state) = 'object'
    and incoming.state->>'lastSampleId' is not null
    and incoming.updated_at is not null

  on conflict (story_id)
  do update set
    state = excluded.state,
    updated_at = excluded.updated_at

  where current_state.updated_at < excluded.updated_at
    and (
      current_state.state->>'lastSampleId'
    ) is distinct from (
      excluded.state->>'lastSampleId'
    );

  get diagnostics saved_count = row_count;

  return saved_count;
end;
$$;

revoke all on function
  public.shadow_distribution_save_states(jsonb)
from public, anon, authenticated;

grant execute on function
  public.shadow_distribution_save_states(jsonb)
to service_role;

commit;
