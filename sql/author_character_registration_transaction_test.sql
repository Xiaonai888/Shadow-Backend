-- Use ONLY a dedicated test reader/author account, preferably in staging.
-- Replace <TEST_READER_USER_ID> at the bottom with that account's user_id.
-- Required: active author page, existing wallet with >=10 diamonds, and staging capacity for two images.
-- All test mutations are rolled back in an inner PostgreSQL subtransaction, even on a successful test.
-- No R2 calls are made: the URLs below are synthetic. Do not run on a real customer's account.
-- External side effects of unrelated custom wallet triggers, if any, cannot be rolled back.
create temp table if not exists character_test_session_anchor (id integer);
create or replace function pg_temp.character_transaction_test(p_test_user text)
returns table(check_name text,result text,detail text)
language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_before bigint; v_after bigint; v_slots_before integer;
  v_receipt jsonb; v_replay jsonb; v_list jsonb; v_saved jsonb; v_edited jsonb; v_admin jsonb;
  v_id uuid; v_request uuid:=gen_random_uuid(); v_create uuid:=gen_random_uuid();
  v_profile_key text; v_gallery_key text; v_profile text; v_gallery text;
  v_payload jsonb; v_used integer; v_checks text[]:='{}'; v_step text:='Preconditions';
  v_success boolean:=false; v_error text; v_state text;
begin
  if p_test_user is null or p_test_user='' or p_test_user='<TEST_READER_USER_ID>' then
    return query select 'Preconditions'::text,'SKIP'::text,'Replace the placeholder with a dedicated test account user_id.'::text; return;
  end if;
  begin
    select a.id::text into strict v_author from public.author_pages a where a.user_id::text=p_test_user and a.status='active';
    select w.diamond_balance into strict v_before from public.user_wallets w where w.user_id::text=p_test_user;
    if v_before is null or v_before<10 then raise exception 'Test wallet must contain at least 10 diamonds'; end if;
    v_list:=public.author_character_action_v1(p_test_user,'list');
    v_slots_before:=(v_list->'quota'->>'purchased_slots')::integer;
    v_used:=(v_list->'quota'->>'used')::integer;
    v_checks:=array_append(v_checks,'Active author and existing Reader Wallet');

    v_step:='10-diamond purchase and slot increment';
    v_receipt:=public.author_character_purchase_slots_v1(p_test_user,v_request,1,10);
    select w.diamond_balance into strict v_after from public.user_wallets w where w.user_id::text=p_test_user;
    if (v_receipt->>'ok')::boolean is distinct from true or (v_receipt->>'total_diamonds')::integer is distinct from 10 or v_after is distinct from v_before-10 or (v_receipt->>'purchased_slots_after')::integer is distinct from v_slots_before+1 then raise exception 'Purchase balance or quota mismatch'; end if;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Same request ID never debits twice';
    v_replay:=public.author_character_purchase_slots_v1(p_test_user,v_request,1,10);
    select w.diamond_balance into strict v_after from public.user_wallets w where w.user_id::text=p_test_user;
    if (v_replay->>'replayed')::boolean is distinct from true or v_replay->>'purchase_id' is distinct from v_receipt->>'purchase_id' or v_after is distinct from v_before-10 then raise exception 'Replay mismatch'; end if;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Wrong price rejected';
    begin
      perform public.author_character_purchase_slots_v1(p_test_user,gen_random_uuid(),1,9);
      raise exception 'Wrong price was accepted';
    exception when raise_exception then if sqlerrm<>'CHARACTER_PRICE_CHANGED' then raise; end if; end;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Same request ID with changed quantity rejected';
    begin
      perform public.author_character_purchase_slots_v1(p_test_user,v_request,2,10);
      raise exception 'Changed quantity was accepted';
    exception when raise_exception then if sqlerrm<>'CHARACTER_REQUEST_CONFLICT' then raise; end if; end;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Register staged profile and gallery media';
    v_profile_key:='author-characters/profile/'||v_author||'/'||floor(extract(epoch from clock_timestamp())*1000)::bigint::text||'-'||gen_random_uuid()::text||'.webp';
    v_gallery_key:='author-characters/gallery/'||v_author||'/'||floor(extract(epoch from clock_timestamp())*1000)::bigint::text||'-'||gen_random_uuid()::text||'.webp';
    v_profile:='https://example.invalid/'||v_profile_key;
    v_gallery:='https://example.invalid/'||v_gallery_key;
    if (public.author_character_register_media_v2(v_author,v_profile,v_profile_key,'profile',1000)->>'ok')::boolean is distinct from true then raise exception 'Profile registration failed'; end if;
    if (public.author_character_register_media_v2(v_author,v_gallery,v_gallery_key,'gallery',1000)->>'ok')::boolean is distinct from true then raise exception 'Gallery registration failed'; end if;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Create character and attach verified media';
    v_payload:=jsonb_build_object('name','Character smoke test','profile_url',v_profile,'gallery_urls',jsonb_build_array(v_gallery),'visibility','private');
    v_saved:=public.author_character_action_v1(p_test_user,'create',p_request_id=>v_create,p_payload=>v_payload);
    v_id:=(v_saved->'character'->>'id')::uuid;
    if v_id is null or (select count(*) from public.author_character_media m where m.character_id=v_id and m.state='attached')<>2 then raise exception 'Character or media attachment missing'; end if;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Create request replay does not use another slot';
    v_saved:=public.author_character_action_v1(p_test_user,'create',p_request_id=>v_create,p_payload=>v_payload);
    v_list:=public.author_character_action_v1(p_test_user,'list');
    if (v_saved->'character'->>'id')::uuid is distinct from v_id or (v_list->'quota'->>'used')::integer is distinct from v_used+1 then raise exception 'Duplicate create or slot count mismatch'; end if;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Edit character and retire removed gallery';
    v_payload:=v_payload||jsonb_build_object('name','Edited smoke test','gallery_urls','[]'::jsonb);
    v_edited:=public.author_character_action_v1(p_test_user,'update',p_id=>v_id,p_payload=>v_payload);
    if v_edited->'character'->>'name' is distinct from 'Edited smoke test' or not exists(select 1 from public.author_character_media m where m.url=v_gallery and m.state='retired' and m.character_id is null) then raise exception 'Edit or media retirement mismatch'; end if;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Unregistered image URL rejected';
    begin
      perform public.author_character_action_v1(p_test_user,'update',p_id=>v_id,p_payload=>v_payload||jsonb_build_object('profile_url','https://example.invalid/unregistered.webp'));
      raise exception 'Unregistered URL was accepted';
    exception when raise_exception then if sqlerrm<>'CHARACTER_INVALID_MEDIA' then raise; end if; end;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Delete character returns slot and retires profile';
    perform public.author_character_action_v1(p_test_user,'delete',p_id=>v_id);
    v_list:=public.author_character_action_v1(p_test_user,'list');
    if (v_list->'quota'->>'used')::integer is distinct from v_used or not exists(select 1 from public.author_character_media m where m.url=v_profile and m.state='retired' and m.character_id is null) then raise exception 'Slot or retirement mismatch'; end if;
    v_checks:=array_append(v_checks,v_step);

    v_step:='Admin monitoring RPC responds';
    v_admin:=public.admin_character_registration_overview_v1(v_author,1,20);
    if (v_admin->>'ok')::boolean is distinct from true or not exists(select 1 from jsonb_array_elements(v_admin->'items') x where x->>'author_id'=v_author and (x->>'purchased_slots')::integer=v_slots_before+1) then raise exception 'Admin overview mismatch'; end if;
    v_checks:=array_append(v_checks,v_step);
    v_success:=true;
    raise exception using errcode='ZX001',message='Rollback successful test';
  exception when others then
    get stacked diagnostics v_error=message_text,v_state=returned_sqlstate;
    -- Entering this handler has already rolled back every database mutation in the inner block.
  end;
  return query select x,'PASS'::text,'Verified inside rollback-only transaction'::text from unnest(v_checks) as t(x);
  if v_success and v_state='ZX001' then
    return query select 'All test database mutations rolled back'::text,'PASS'::text,'No test purchases, characters or media rows retained'::text;
  else
    return query select v_step,'FAIL'::text,coalesce(v_error,'Unknown error');
  end if;
end $$;
select * from pg_temp.character_transaction_test('<TEST_READER_USER_ID>');
