-- Shadow: additive Pre-order gallery and per-book details.
-- Run in Supabase SQL Editor before deploying the new Backend or Web.
-- Existing tables, RLS, stock, order and payment logic are retained.
begin;

-- Fail before changes if the existing draft RPC is missing.
do $$
begin
  if to_regprocedure('public.author_preorder_save_draft(uuid,uuid,uuid,jsonb)') is null then
    raise exception 'Missing author_preorder_save_draft v1; install the existing campaign migration first';
  end if;
end;
$$;

alter table public.author_preorder_campaigns
  add column if not exists image_urls jsonb not null default '[]'::jsonb;

alter table public.author_preorder_books
  add column if not exists description text not null default '',
  add column if not exists genre text not null default '',
  add column if not exists author_note text not null default '';

-- Existing single-image campaigns become one-image galleries.
-- Never overwrite an already populated gallery.
update public.author_preorder_campaigns
set image_urls = jsonb_build_array(banner_url)
where image_urls = '[]'::jsonb and coalesce(banner_url, '') <> '';

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.author_preorder_campaigns'::regclass and conname = 'author_preorder_campaign_image_urls_chk') then
    alter table public.author_preorder_campaigns add constraint author_preorder_campaign_image_urls_chk
      check (case when jsonb_typeof(image_urls) = 'array' then jsonb_array_length(image_urls) <= 10 else false end);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.author_preorder_books'::regclass and conname = 'author_preorder_book_details_len_chk') then
    alter table public.author_preorder_books add constraint author_preorder_book_details_len_chk
      check (char_length(description) <= 500 and char_length(genre) <= 160 and char_length(author_note) <= 500);
  end if;
end;
$$;

-- New entry point, not a replacement of the existing stock/draft RPC.
-- Both the original draft operation and the added metadata updates take place
-- in the same transaction. A failure rolls back the entire save.
create or replace function public.author_preorder_save_draft_v2(
  p_author_page_id uuid,
  p_owner_user_id uuid,
  p_campaign_id uuid,
  p_payload jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_campaign_id uuid;
  v_payload jsonb;
  v_images jsonb;
  v_banner text;
  v_old_banner text;
  v_old_images jsonb := '[]'::jsonb;
  v_old_books jsonb := '[]'::jsonb;
  v_book jsonb;
  v_field text;
  v_limits integer[] := array[500,160,500];
  v_fields text[] := array['description','genre','author_note'];
  v_index integer;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or jsonb_typeof(p_payload->'books') is distinct from 'array' then
    raise exception 'PRE_ORDER_INVALID_PAYLOAD';
  end if;
  if jsonb_array_length(p_payload->'books') not between 1 and 10 then
    raise exception 'PRE_ORDER_INVALID_PAYLOAD';
  end if;

  -- Lock the same owned draft before reading legacy metadata; v1 rechecks
  -- author ownership and draft status before it performs any writes.
  if p_campaign_id is not null then
    select banner_url, image_urls into v_old_banner, v_old_images
    from public.author_preorder_campaigns
    where id = p_campaign_id and author_page_id = p_author_page_id
      and owner_user_id = p_owner_user_id
    for update;
    if not found then
      raise exception 'PRE_ORDER_NOT_FOUND';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
      'position', position, 'title', title, 'cover_url', cover_url,
      'description', description, 'genre', genre, 'author_note', author_note
    )), '[]'::jsonb) into v_old_books
    from public.author_preorder_books where campaign_id = p_campaign_id;
  end if;

  v_banner := coalesce(p_payload->>'banner_url', '');
  if p_payload ? 'image_urls' then
    v_images := p_payload->'image_urls';
    if jsonb_typeof(v_images) is distinct from 'array' then
      raise exception 'PRE_ORDER_INVALID_IMAGE_LIST';
    end if;
    if jsonb_array_length(v_images) > 10 then
      raise exception 'PRE_ORDER_INVALID_IMAGE_LIST';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_images) as x(value)
      where jsonb_typeof(x.value) <> 'string'
         or char_length(x.value #>> '{}') > 2048
         or (x.value #>> '{}') !~ '^https://[^[:space:]]+$'
    ) then
      raise exception 'PRE_ORDER_INVALID_IMAGE_LIST';
    end if;
    if (select count(distinct x.value) from jsonb_array_elements(v_images) as x(value)) <> jsonb_array_length(v_images) then
      raise exception 'PRE_ORDER_DUPLICATE_IMAGE';
    end if;
    v_banner := coalesce(v_images->>0, '');
  elsif v_old_banner = v_banner and coalesce(v_old_images->>0, '') = v_banner then
    -- An older Web client can save unrelated fields without losing its gallery.
    v_images := coalesce(v_old_images, '[]'::jsonb);
  else
    -- A legacy single-cover replacement intentionally becomes a one-image gallery.
    v_images := case when v_banner = '' then '[]'::jsonb else jsonb_build_array(v_banner) end;
  end if;

  for v_book in select value from jsonb_array_elements(p_payload->'books') loop
    if jsonb_typeof(v_book) <> 'object' then
      raise exception 'PRE_ORDER_INVALID_PAYLOAD';
    end if;
    for v_index in 1..3 loop
      v_field := v_fields[v_index];
      if v_book ? v_field then
        if jsonb_typeof(v_book->v_field) is distinct from 'string'
           or char_length(v_book->>v_field) > v_limits[v_index] then
          raise exception 'PRE_ORDER_INVALID_BOOK_DETAILS';
        end if;
      end if;
    end loop;
  end loop;

  -- Keep the old cover column canonical for existing listings/readers.
  v_payload := jsonb_set(p_payload, '{banner_url}', to_jsonb(v_banner), true);
  v_campaign_id := public.author_preorder_save_draft(
    p_author_page_id, p_owner_user_id, p_campaign_id, v_payload
  );
  if v_campaign_id is null then
    raise exception 'PRE_ORDER_SAVE_FAILED';
  end if;

  update public.author_preorder_campaigns
  set image_urls = v_images
  where id = v_campaign_id and author_page_id = p_author_page_id
    and owner_user_id = p_owner_user_id;
  if not found then
    raise exception 'PRE_ORDER_SAVE_FAILED';
  end if;

  -- v1 replaces draft book rows. Add metadata to the newly saved positions.
  -- If an old client omits the new fields, retain metadata only for the same
  -- position/title/cover to avoid copying details to a different book.
  update public.author_preorder_books as b set
    description = coalesce(n.item->>'description', prior.item->>'description', ''),
    genre = coalesce(n.item->>'genre', prior.item->>'genre', ''),
    author_note = coalesce(n.item->>'author_note', prior.item->>'author_note', '')
  from jsonb_array_elements(p_payload->'books') with ordinality as n(item, ord)
  left join lateral (
    select x.item from jsonb_array_elements(v_old_books) as x(item)
    where (x.item->>'position')::integer = n.ord - 1
      and x.item->>'title' = coalesce(n.item->>'title','')
      and x.item->>'cover_url' = coalesce(n.item->>'cover_url','')
    limit 1
  ) as prior on true
  where b.campaign_id = v_campaign_id and b.position = n.ord - 1;

  return v_campaign_id;
end;
$$;

revoke all on function public.author_preorder_save_draft_v2(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.author_preorder_save_draft_v2(uuid,uuid,uuid,jsonb) to service_role;

commit;

-- Read-only verification (one result row, all booleans should be true).
select
  exists (select 1 from information_schema.columns where table_schema='public' and table_name='author_preorder_campaigns' and column_name='image_urls' and data_type='jsonb') as gallery_column_ready,
  (select count(*) = 3 from information_schema.columns where table_schema='public' and table_name='author_preorder_books' and column_name in ('description','genre','author_note') and data_type='text') as book_details_ready,
  to_regprocedure('public.author_preorder_save_draft(uuid,uuid,uuid,jsonb)') is not null as old_rpc_preserved,
  to_regprocedure('public.author_preorder_save_draft_v2(uuid,uuid,uuid,jsonb)') is not null as new_rpc_ready,
  has_function_privilege('service_role', 'public.author_preorder_save_draft_v2(uuid,uuid,uuid,jsonb)', 'EXECUTE') as backend_can_execute,
  not has_function_privilege('anon', 'public.author_preorder_save_draft_v2(uuid,uuid,uuid,jsonb)', 'EXECUTE') and not has_function_privilege('authenticated', 'public.author_preorder_save_draft_v2(uuid,uuid,uuid,jsonb)', 'EXECUTE') as public_access_blocked,
  not exists (select 1 from public.author_preorder_campaigns where coalesce(banner_url,'') <> '' and image_urls = '[]'::jsonb) as existing_covers_preserved;
