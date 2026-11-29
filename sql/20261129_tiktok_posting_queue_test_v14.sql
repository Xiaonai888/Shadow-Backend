BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE
  k text:='test_'||replace(gen_random_uuid()::text,'-','');
  a uuid:=gen_random_uuid();
  req uuid:=gen_random_uuid();
  src uuid:=gen_random_uuid();
  input jsonb;
  first_result jsonb;
  second_result jsonb;
  claimed jsonb;
  job_id uuid;
  lease uuid;
  hist jsonb;
  blocked boolean:=false;
  t timestamptz:=clock_timestamp();
BEGIN
  INSERT INTO public.social_tiktok_admin_connections(id,client_key,external_id,display_name,token_ciphertext,token_expires_at,refresh_expires_at,promotion_language)
  VALUES(a,k,'test_account','Test only','tt1.YQ.YQ.YQ',t+interval '1 hour',t+interval '1 day','km');
  input:=jsonb_build_object('account_id',a,'request_id',req,'actor_id','test-owner','source_id',src,'source_revision',to_char(t AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'source','promotion','language','km','approved_digest',repeat('a',64),'approved_at',t,'media',jsonb_build_object('source','promotion','language','km','mediaType','photo','title','Test','description','','photos',jsonb_build_array('https://example.com/test.jpg'),'coverIndex',0));
  first_result:=public.social_tiktok_post_enqueue_v14(k,input);
  job_id:=(first_result->>'id')::uuid;
  IF (first_result->>'created')::boolean IS DISTINCT FROM true OR job_id IS NULL THEN RAISE EXCEPTION 'TEST_ENQUEUE_FAILED'; END IF;
  second_result:=public.social_tiktok_post_enqueue_v14(k,input);
  IF (second_result->>'created')::boolean IS DISTINCT FROM false OR second_result->>'id' IS DISTINCT FROM first_result->>'id' THEN RAISE EXCEPTION 'TEST_IDEMPOTENCY_FAILED'; END IF;
  BEGIN
    PERFORM public.social_tiktok_post_enqueue_v14(k,jsonb_set(input,'{request_id}',to_jsonb(gen_random_uuid())));
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='SOCIAL_TIKTOK_DUPLICATE_PENDING' THEN blocked:=true; ELSE RAISE; END IF;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'TEST_DUPLICATE_FAILED'; END IF;
  claimed:=public.social_tiktok_post_claim_v14(k);
  lease:=(claimed->>'lease_id')::uuid;
  IF claimed->>'phase' IS DISTINCT FROM 'upload' OR claimed->>'id' IS DISTINCT FROM job_id::text OR lease IS NULL THEN RAISE EXCEPTION 'TEST_CLAIM_FAILED'; END IF;
  IF public.social_tiktok_post_claim_v14(k) IS NOT NULL THEN RAISE EXCEPTION 'TEST_DOUBLE_CLAIM_FAILED'; END IF;
  IF public.social_tiktok_post_finish_v14(k,job_id,gen_random_uuid(),'processing','p.test',NULL,NULL,NULL,NULL,30) THEN RAISE EXCEPTION 'TEST_WRONG_LEASE_FAILED'; END IF;
  IF NOT public.social_tiktok_post_finish_v14(k,job_id,lease,'processing','p.test',NULL,NULL,NULL,NULL,30) THEN RAISE EXCEPTION 'TEST_UPLOAD_FINISH_FAILED'; END IF;
  UPDATE public.social_tiktok_post_jobs SET available_at=clock_timestamp()-interval '1 second' WHERE id=job_id;
  claimed:=public.social_tiktok_post_claim_v14(k);
  lease:=(claimed->>'lease_id')::uuid;
  IF claimed->>'phase' IS DISTINCT FROM 'status' OR claimed->>'publish_id' IS DISTINCT FROM 'p.test' THEN RAISE EXCEPTION 'TEST_STATUS_CLAIM_FAILED'; END IF;
  IF NOT public.social_tiktok_post_finish_v14(k,job_id,lease,'awaiting_user','p.test','SEND_TO_USER_INBOX',NULL,NULL,NULL,900) THEN RAISE EXCEPTION 'TEST_INBOX_FAILED'; END IF;
  UPDATE public.social_tiktok_post_jobs SET available_at=clock_timestamp()-interval '1 second' WHERE id=job_id;
  claimed:=public.social_tiktok_post_claim_v14(k);
  lease:=(claimed->>'lease_id')::uuid;
  IF public.social_tiktok_post_finish_v14(k,job_id,lease,'published','p.other','PUBLISH_COMPLETE',NULL,NULL,NULL,NULL) THEN RAISE EXCEPTION 'TEST_PUBLISH_ID_CHANGE_FAILED'; END IF;
  IF NOT public.social_tiktok_post_finish_v14(k,job_id,lease,'published','p.test','PUBLISH_COMPLETE',NULL,NULL,NULL,NULL) THEN RAISE EXCEPTION 'TEST_PUBLISHED_FAILED'; END IF;
  hist:=public.social_tiktok_post_history_v14(k,'promotion','km','published',1,1);
  IF jsonb_array_length(hist)<>1 OR hist->0->>'status' IS DISTINCT FROM 'published' OR hist->0 ? 'token_ciphertext' OR hist->0 ? 'media' THEN RAISE EXCEPTION 'TEST_HISTORY_FAILED'; END IF;
  input:=jsonb_set(input,'{request_id}',to_jsonb(gen_random_uuid()));
  second_result:=public.social_tiktok_post_enqueue_v14(k,input);
  job_id:=(second_result->>'id')::uuid;
  claimed:=public.social_tiktok_post_claim_v14(k);
  UPDATE public.social_tiktok_post_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=job_id;
  IF public.social_tiktok_post_claim_v14(k) IS NOT NULL OR (SELECT status FROM public.social_tiktok_post_jobs WHERE id=job_id) IS DISTINCT FROM 'needs_review' THEN RAISE EXCEPTION 'TEST_UNCERTAIN_NO_RETRY_FAILED'; END IF;
  RAISE NOTICE 'PASS: enqueue, idempotency, duplicate, lease, upload, inbox, publication, history, uncertain-no-retry';
END;
$$;
SELECT 'PASS' AS result,'TikTok queue transaction test; all fixtures rolled back' AS detail;
ROLLBACK;
