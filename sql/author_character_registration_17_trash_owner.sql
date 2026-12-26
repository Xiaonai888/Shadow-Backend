-- Apply after 16. New owner-only RPCs; v1-v5 stay untouched.
-- Caller is a trusted authenticated backend. Never expose these to clients directly.
begin;
create or replace function public.author_character_trash_list_v1(
  p_user_id text, p_page integer default 1, p_limit integer default 20
) returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $list$
declare
  v_author text;
  v_items jsonb;
  v_more boolean;
  v_limit integer:=least(20,greatest(1,coalesce(p_limit,20)));
  v_page integer:=least(100000,greatest(1,coalesce(p_page,1)));
begin
  select a.id::text into strict v_author from public.author_pages a
    where a.user_id::text=p_user_id and a.status='active';
  with page_rows as (
    select c.id,c.deleted_at,c.trash_expires_at,
      c.payload->>'name' as name,c.payload->>'visibility' as visibility,
      -- Only a verified attachment belonging to this owner can be signed by the API.
      m.url as profile_url
    from public.author_registered_characters c
    left join public.author_character_media m on m.url=c.payload->>'profile_url'
      and m.character_id=c.id and m.author_id=c.author_id and m.kind='profile' and m.state='attached'
    where c.author_id=v_author and c.trash_expires_at>now()
      and c.trash_author_hidden_at is null
    order by c.deleted_at desc,c.id
    offset (v_page-1)*v_limit limit v_limit+1
  ), numbered as (
    select q.*,row_number() over(order by q.deleted_at desc,q.id) as rn from page_rows q
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',n.id,'name',n.name,'visibility',n.visibility,'profile_url',n.profile_url,
    'deleted_at',n.deleted_at,'expires_at',n.trash_expires_at
    ) order by n.rn) filter(where n.rn<=v_limit),'[]'::jsonb),
    count(*)>v_limit into v_items,v_more from numbered n;
  return jsonb_build_object('ok',true,'items',v_items,'page',v_page,'limit',v_limit,
    'has_more',v_more,'server_time',now());
exception
  when no_data_found then raise exception 'CHARACTER_AUTHOR_REQUIRED';
  when too_many_rows then raise exception 'CHARACTER_ACCOUNT_CONFLICT';
end;
$list$;

create or replace function public.author_character_trash_action_v1(
  p_user_id text, p_action text, p_id uuid,
  p_expected_deleted_at timestamptz default null
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $action$
declare
  v_author text;
  v_row public.author_registered_characters%rowtype;
  v_quota public.author_character_quotas%rowtype;
  v_now timestamptz;
  v_used bigint;
  v_cap integer;
  v_urls text[];
begin
  if p_action is null or p_action not in ('move','hide','restore') or p_id is null
    then raise exception 'CHARACTER_TRASH_INVALID_ACTION'; end if;
  select a.id::text into strict v_author from public.author_pages a
    where a.user_id::text=p_user_id and a.status='active';

  -- Same author lock as the existing CRUD/purchase RPCs. No wallet changes.
  select q.* into v_quota from public.author_character_quotas q
    where q.author_id=v_author for update;
  if not found then raise exception 'CHARACTER_NOT_FOUND'; end if;
  select c.* into v_row from public.author_registered_characters c
    where c.id=p_id and c.author_id=v_author for update;
  if not found then raise exception 'CHARACTER_NOT_FOUND'; end if;
  v_now:=clock_timestamp();

  if p_action='move' then
    if v_row.deleted_at is not null then
      -- Only a same-owner Trash row may be replayed. Never revive a tombstone.
      if v_row.trash_expires_at is not null and v_row.trash_expires_at>v_now then
        return jsonb_build_object('ok',true,'id',p_id,'deleted_at',v_row.deleted_at,
          'expires_at',v_row.trash_expires_at,'author_hidden',v_row.trash_author_hidden_at is not null);
      end if;
      raise exception 'CHARACTER_NOT_FOUND';
    end if;
    update public.author_registered_characters
      set deleted_at=v_now,updated_at=v_now,trash_expires_at=v_now+interval '2160 hours',
          trash_author_hidden_at=null
      where id=p_id and author_id=v_author;
    -- Existing triggers clear public SEO-image consent and mark the shard dirty.
    -- Intentionally DO NOT touch attachments, payload, story link or edges.
    return jsonb_build_object('ok',true,'id',p_id,'deleted_at',v_now,
      'expires_at',v_now+interval '2160 hours','author_hidden',false);
  end if;

  if v_row.trash_expires_at is null or v_row.trash_expires_at<=v_now
    then raise exception 'CHARACTER_TRASH_NOT_FOUND'; end if;
  -- Protect against a stale card operating on a different deletion generation.
  if p_expected_deleted_at is null or p_expected_deleted_at is distinct from v_row.deleted_at
    then raise exception 'CHARACTER_TRASH_STALE'; end if;

  if p_action='hide' then
    if v_row.trash_author_hidden_at is null then
      update public.author_registered_characters set trash_author_hidden_at=v_now
        where id=p_id and author_id=v_author;
    end if;
    return jsonb_build_object('ok',true,'id',p_id,'author_hidden',true,
      'expires_at',v_row.trash_expires_at);
  end if;

  if v_row.trash_author_hidden_at is not null then raise exception 'CHARACTER_TRASH_NOT_FOUND'; end if;

  -- Deleted characters free a slot, like the old Delete. Restoring requires a
  -- currently available slot under the same per-author lock. The existing
  -- list RPC is responsible for qualification/unlock; no payment is performed.
  v_cap:=(case when v_quota.unlocked_at is null then 10 else 100 end)+v_quota.purchased_slots;
  select count(*) into v_used from public.author_registered_characters c
    where c.author_id=v_author and c.deleted_at is null;
  if v_used>=v_cap then raise exception 'CHARACTER_QUOTA_FULL'; end if;

  -- Refuse a partial restore if the recorded attachments are inconsistent.
  -- Actual storage existence is checked separately during staging verification.
  if jsonb_typeof(v_row.payload->'profile_url') is distinct from 'string'
    or jsonb_typeof(v_row.payload->'gallery_urls') is distinct from 'array'
    then raise exception 'CHARACTER_TRASH_MEDIA_MISSING'; end if;
  if jsonb_array_length(v_row.payload->'gallery_urls')>4
    or exists(select 1 from jsonb_array_elements(v_row.payload->'gallery_urls') x where jsonb_typeof(x)<>'string')
    then raise exception 'CHARACTER_TRASH_MEDIA_MISSING'; end if;
  v_urls:=array[v_row.payload->>'profile_url']||array(select jsonb_array_elements_text(v_row.payload->'gallery_urls'));
  if cardinality(v_urls)<>(select count(distinct x) from unnest(v_urls) x)
    or (select count(*) from public.author_character_media m where m.character_id=p_id
      and m.author_id=v_author and m.state='attached' and m.url=any(v_urls)
      and m.kind=case when m.url=v_urls[1] then 'profile' else 'gallery' end)<>cardinality(v_urls)
    then raise exception 'CHARACTER_TRASH_MEDIA_MISSING'; end if;

  -- Restore the original visibility, but not old consent for public SEO images.
  update public.author_registered_characters set deleted_at=null,updated_at=v_now,
    trash_expires_at=null,trash_author_hidden_at=null,seo_public_profile_key=null
    where id=p_id and author_id=v_author;
  return jsonb_build_object('ok',true,'id',p_id,'restored',true);
exception
  when no_data_found then raise exception 'CHARACTER_AUTHOR_REQUIRED';
  when too_many_rows then raise exception 'CHARACTER_ACCOUNT_CONFLICT';
end;
$action$;

revoke all on function public.author_character_trash_list_v1(text,integer,integer),
  public.author_character_trash_action_v1(text,text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.author_character_trash_list_v1(text,integer,integer),
  public.author_character_trash_action_v1(text,text,uuid,timestamptz) to service_role;
commit;
