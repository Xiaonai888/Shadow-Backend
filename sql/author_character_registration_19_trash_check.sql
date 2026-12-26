-- STAGING ONLY. Do not use a real author or run on the production database.
-- Replace both placeholders with two dedicated active test-reader user IDs.
-- Requires migrations 16-18 and the already-corrected deployed v4 definition.
-- Calls no R2/network functions, changes no wallet, all DB test writes roll back.
begin;
do $test$
declare
  v_user text:='<TEST_AUTHOR_USER_ID>';
  v_other text:='<SECOND_TEST_AUTHOR_USER_ID>';
  v_author text;
  v_other_author text;
  v_list jsonb;
  v_result jsonb;
  v_deleted timestamptz;
  v_expiry timestamptz;
  v_recent_deleted timestamptz;
  v_public uuid;
  v_private uuid;
  v_edge uuid:=gen_random_uuid();
  v_request uuid;
  v_key text;
  v_profile text;
  v_gallery_key text;
  v_gallery text;
  v_payload jsonb;
  v_used integer;
  v_cap integer;
  v_mode text;
  v_old timestamptz;
begin
  if v_user like '<%' or v_other like '<%' or v_user=v_other then
    raise exception 'CHARACTER_TRASH_TEST: use two dedicated staging test author accounts';
  end if;
  select a.id::text into strict v_author from public.author_pages a where a.user_id::text=v_user and a.status='active';
  select a.id::text into strict v_other_author from public.author_pages a where a.user_id::text=v_other and a.status='active';
  if v_author=v_other_author then raise exception 'CHARACTER_TRASH_TEST: distinct authors required'; end if;
  -- Never run the worker test if unrelated archived records would be eligible.
  if exists(select 1 from public.author_registered_characters where trash_expires_at is not null)
    then raise exception 'CHARACTER_TRASH_TEST: use an isolated staging database with empty Trash'; end if;

  if has_function_privilege('anon','public.author_character_trash_list_v1(text,integer,integer)','EXECUTE')
    or has_function_privilege('authenticated','public.author_character_trash_action_v1(text,text,uuid,timestamptz)','EXECUTE')
    or has_function_privilege('authenticated','public.author_character_trash_expire_v1(integer)','EXECUTE')
    or not has_function_privilege('service_role','public.author_character_trash_list_v1(text,integer,integer)','EXECUTE')
    or not has_function_privilege('service_role','public.author_character_trash_action_v1(text,text,uuid,timestamptz)','EXECUTE')
    or not has_function_privilege('service_role','public.author_character_trash_expire_v1(integer)','EXECUTE')
    then raise exception 'CHARACTER_TRASH_TEST: privilege mismatch'; end if;
  raise notice 'PASS: RPC execution privileges';

  v_list:=public.author_character_action_v5(v_user,'list',p_limit=>1);
  v_used:=(v_list->'quota'->>'used')::integer;
  v_cap:=(v_list->'quota'->>'limit')::integer;
  if v_list->>'ok' is distinct from 'true' or v_cap is null or v_used is null or v_cap-v_used<2
    then raise exception 'CHARACTER_TRASH_TEST: two empty slots required'; end if;
  perform public.author_character_action_v5(v_other,'list',p_limit=>1);

  -- Regression: real v5 create for both visibility modes with two attached images.
  foreach v_mode in array array['public','private'] loop
    v_key:='author-characters/profile/'||v_author||'/'||floor(extract(epoch from clock_timestamp())*1000)::bigint::text||'-'||gen_random_uuid()::text||'.webp';
    v_gallery_key:='author-characters/gallery/'||v_author||'/'||floor(extract(epoch from clock_timestamp())*1000)::bigint::text||'-'||gen_random_uuid()::text||'.webp';
    v_profile:='https://character-media.invalid/'||v_key;
    v_gallery:='https://character-media.invalid/'||v_gallery_key;
    perform public.author_character_register_media_v2(v_author,v_profile,v_key,'profile',1000);
    perform public.author_character_register_media_v2(v_author,v_gallery,v_gallery_key,'gallery',1000);
    v_payload:=jsonb_build_object('name','Trash staging '||v_mode,'visibility',v_mode,
      'profile_url',v_profile,'gallery_urls',jsonb_build_array(v_gallery),'private_notes','synthetic');
    v_request:=gen_random_uuid();
    v_result:=public.author_character_action_v5(v_user,'create',p_request_id=>v_request,p_payload=>v_payload);
    if v_result->>'ok' is distinct from 'true' or v_result->'character'->>'id' is null
      then raise exception 'CHARACTER_TRASH_TEST: v5 create % failed',v_mode; end if;
    if v_mode='public' then v_public:=(v_result->'character'->>'id')::uuid;
    else v_private:=(v_result->'character'->>'id')::uuid; end if;
  end loop;
  if (select count(*) from public.author_character_media where character_id in (v_public,v_private) and state='attached')<>4
    then raise exception 'CHARACTER_TRASH_TEST: attachment mismatch'; end if;
  raise notice 'PASS: existing public/private v5 Publish and media attachment';

  insert into public.author_character_profile_relationships(author_id,source_character_id,id,target_character_id,target_name,relationship_type,position)
    values (v_author,v_private,v_edge,v_public,'Trash staging public','Friend',0);

  v_result:=public.author_character_trash_action_v1(v_user,'move',v_public);
  v_deleted:=(v_result->>'deleted_at')::timestamptz;
  v_expiry:=(v_result->>'expires_at')::timestamptz;
  if v_result->>'ok' is distinct from 'true' or v_expiry-v_deleted is distinct from interval '2160 hours'
    or (select count(*) from public.author_character_media where character_id=v_public and state='attached')<>2
    or not exists(select 1 from public.author_registered_characters where id=v_public and payload->>'name'='Trash staging public')
    then raise exception 'CHARACTER_TRASH_TEST: move or retention mismatch'; end if;
  if (public.author_character_trash_action_v1(v_user,'move',v_public)->>'expires_at')::timestamptz is distinct from v_expiry
    then raise exception 'CHARACTER_TRASH_TEST: move replay extended retention'; end if;
  v_list:=public.author_character_action_v5(v_user,'list',p_limit=>1);
  if (v_list->'quota'->>'used')::integer is distinct from v_used+1
    or public.author_character_public_detail_v3(v_public)->>'ok' is distinct from 'false'
    then raise exception 'CHARACTER_TRASH_TEST: active/public visibility or quota mismatch'; end if;
  v_list:=public.author_character_trash_list_v1(v_user,1,20);
  if jsonb_array_length(v_list->'items')<>1 or v_list->'items'->0->>'id' is distinct from v_public::text
    or (v_list->'items'->0) ? 'private_notes'
    then raise exception 'CHARACTER_TRASH_TEST: list mismatch'; end if;
  if jsonb_array_length(public.author_character_trash_list_v1(v_other,1,20)->'items')<>0
    then raise exception 'CHARACTER_TRASH_TEST: cross-owner list leak'; end if;
  begin
    perform public.author_character_trash_action_v1(v_other,'restore',v_public,v_deleted);
    raise exception 'CHARACTER_TRASH_TEST: unauthorized restore accepted';
  exception when raise_exception then if sqlerrm<>'CHARACTER_NOT_FOUND' then raise; end if; end;
  begin
    perform public.author_character_trash_action_v1(v_user,'restore',v_public,v_deleted-interval '1 second');
    raise exception 'CHARACTER_TRASH_TEST: stale restore accepted';
  exception when raise_exception then if sqlerrm<>'CHARACTER_TRASH_STALE' then raise; end if; end;
  raise notice 'PASS: move, replay, active/public exclusion, quota, list, owner scope and stale protection';

  v_result:=public.author_character_trash_action_v1(v_user,'restore',v_public,v_deleted);
  if v_result->>'restored' is distinct from 'true'
    or not exists(select 1 from public.author_registered_characters where id=v_public and deleted_at is null and trash_expires_at is null and payload->>'visibility'='public')
    or public.author_character_public_detail_v3(v_public)->>'ok' is distinct from 'true'
    or not exists(select 1 from public.author_character_profile_relationships where id=v_edge and source_character_id=v_private)
    then raise exception 'CHARACTER_TRASH_TEST: restore mismatch'; end if;
  raise notice 'PASS: restore original character, public visibility and relationship';

  v_result:=public.author_character_trash_action_v1(v_user,'move',v_private);
  v_recent_deleted:=(v_result->>'deleted_at')::timestamptz;
  v_expiry:=(v_result->>'expires_at')::timestamptz;
  v_result:=public.author_character_trash_action_v1(v_user,'hide',v_private,v_recent_deleted);
  if v_result->>'author_hidden' is distinct from 'true' or (v_result->>'expires_at')::timestamptz is distinct from v_expiry
    or jsonb_array_length(public.author_character_trash_list_v1(v_user,1,20)->'items')<>0
    or not exists(select 1 from public.author_registered_characters where id=v_private and trash_author_hidden_at is not null and payload->>'visibility'='private')
    or (select count(*) from public.author_character_media where character_id=v_private and state='attached')<>2
    then raise exception 'CHARACTER_TRASH_TEST: hide removed retention or remained visible'; end if;
  v_result:=public.author_character_trash_action_v1(v_user,'hide',v_private,v_recent_deleted);
  if (v_result->>'expires_at')::timestamptz is distinct from v_expiry then raise exception 'CHARACTER_TRASH_TEST: hide replay changed expiry'; end if;
  begin
    perform public.author_character_trash_action_v1(v_user,'restore',v_private,v_recent_deleted);
    raise exception 'CHARACTER_TRASH_TEST: hidden restore accepted';
  exception when raise_exception then if sqlerrm<>'CHARACTER_TRASH_NOT_FOUND' then raise; end if; end;
  if (public.author_character_trash_expire_v1(20)->>'expired_characters')::integer<>0
    then raise exception 'CHARACTER_TRASH_TEST: premature expiry'; end if;
  raise notice 'PASS: hide from author only, retention unchanged, early expiry rejected';

  -- Simulate aging only the synthetic private character, without waiting 90 days.
  v_old:=clock_timestamp()-interval '2161 hours';
  update public.author_registered_characters set deleted_at=v_old,
    trash_expires_at=v_old+interval '2160 hours',trash_author_hidden_at=v_old+interval '1 hour'
    where id=v_private and author_id=v_author;
  v_result:=public.author_character_trash_expire_v1(1);
  if (v_result->>'expired_characters')::integer<>1 or (v_result->>'retired_images')::integer<>2
    or not exists(select 1 from public.author_registered_characters where id=v_private and deleted_at is not null and trash_expires_at is null and payload='{}'::jsonb)
    or exists(select 1 from public.author_character_profile_relationships where id=v_edge and source_character_id=v_private)
    or not exists(select 1 from public.author_character_media where url=v_profile and state='retired' and character_id is null)
    or not exists(select 1 from public.author_character_media where url=v_gallery and state='retired' and character_id is null)
    then raise exception 'CHARACTER_TRASH_TEST: expiry or attachment retirement mismatch'; end if;
  if (public.author_character_trash_expire_v1(1)->>'expired_characters')::integer<>0
    then raise exception 'CHARACTER_TRASH_TEST: expiry replay repeated'; end if;
  raise notice 'PASS: 90-day expiry, image retirement, relationship cleanup and replay';
  raise notice 'All staging SQL assertions passed; rollback follows. Physical R2 deletion is not tested.';
end;
$test$;
rollback;
