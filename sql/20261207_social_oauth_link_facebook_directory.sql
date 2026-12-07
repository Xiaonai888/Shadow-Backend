begin;
-- Preserve the existing review/approval contract and legacy staged links.
-- For a partial selection, add mappings without deleting earlier mappings.
create or replace function public.social_oauth_link_approve_v7(p_id uuid,p_actor_id text,p_session_hash text,p_keys text[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  prior public.social_oauth_connection_links%rowtype;
  selected jsonb;
  outcome jsonb;
  profile_id text;
  profile_name text;
  profile_key uuid;
  expected integer;
  mapped integer;
begin
  if p_keys is null or cardinality(p_keys) not between 1 and 200 or array_position(p_keys,null) is not null or (select count(distinct k) from unnest(p_keys) k)<>cardinality(p_keys) then return null; end if;
  select * into prior from public.social_oauth_connection_links where id=p_id and actor_id=p_actor_id and session_hash=p_session_hash and expires_at>clock_timestamp() for update;
  if not found then return null; end if;
  if prior.status='approved' then return prior.result; end if;
  if prior.status<>'review' then return null; end if;
  select jsonb_agg(x) into selected from jsonb_array_elements(prior.staged_rows) x where (x->>'platform')||':'||(x->>'external_id')=any(p_keys);
  if selected is null or jsonb_array_length(selected)<>cardinality(p_keys) then return null; end if;

  if prior.provider='facebook' and exists(select 1 from jsonb_array_elements(selected) x where x->>'platform'='facebook') and exists(select 1 from jsonb_array_elements(prior.staged_rows) x where x ? 'facebook_profile_id' or x ? 'facebook_profile_name') then
    profile_id:=prior.staged_rows->0->>'facebook_profile_id';
    profile_name:=prior.staged_rows->0->>'facebook_profile_name';
    if profile_id is null or profile_id !~ '^[0-9]{1,40}$' or profile_name is null or char_length(trim(profile_name)) not between 1 and 300 or char_length(profile_name)>300 or exists(select 1 from jsonb_array_elements(prior.staged_rows) x where x->>'facebook_profile_id' is distinct from profile_id or x->>'facebook_profile_name' is distinct from profile_name) then
      raise exception using errcode='22023',message='SOCIAL_FACEBOOK_PROFILE_INVALID';
    end if;
    perform pg_advisory_xact_lock(721104,33009);
  end if;

  outcome:=public.social_oauth_import_admin_v2(selected);

  if profile_id is not null then
    insert into public.social_facebook_accounts(external_id,display_name,status)
    values(profile_id,trim(profile_name),'connected')
    on conflict(external_id) do update set display_name=excluded.display_name,status='connected',updated_at=clock_timestamp()
    returning id into profile_key;

    select count(*) into expected from jsonb_array_elements(selected) x where x->>'platform'='facebook';
    insert into public.social_facebook_account_pages(account_id,connection_id)
    select profile_key,c.id from jsonb_array_elements(selected) x
    join public.social_media_connections c on c.owner_type='admin' and c.owner_id='shadow' and c.platform='facebook' and c.external_id=x->>'external_id'
    where x->>'platform'='facebook'
    on conflict(account_id,connection_id) do update set updated_at=clock_timestamp();
    get diagnostics mapped=row_count;
    if mapped<>expected then raise exception using errcode='23514',message='SOCIAL_FACEBOOK_ACCOUNT_MAPPING_FAILED'; end if;
  end if;

  update public.social_oauth_connection_links set status='approved',staged_rows=null,result=outcome where id=p_id;
  return outcome;
end;
$$;
revoke all on function public.social_oauth_link_approve_v7(uuid,text,text,text[]) from public,anon,authenticated;
grant execute on function public.social_oauth_link_approve_v7(uuid,text,text,text[]) to service_role;
commit;
