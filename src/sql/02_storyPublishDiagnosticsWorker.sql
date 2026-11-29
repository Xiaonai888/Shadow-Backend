BEGIN;
SELECT pg_advisory_xact_lock(763140291);
DO $$
DECLARE
  v_body_hash text;
BEGIN
  SELECT md5(regexp_replace(replace(replace(prosrc, chr(13) || chr(10), chr(10)), chr(13), chr(10)), '^[[:space:]]+|[[:space:]]+$', '', 'g')) INTO v_body_hash
  FROM pg_proc WHERE oid=to_regprocedure('public.publish_due_shadow_story_episodes(integer)');
  IF v_body_hash IS NULL OR v_body_hash NOT IN ('b8f74600e3603effdf19ecb621d58ef3','2ab6ae68617c4311012711e3c56b05e6') THEN
    RAISE EXCEPTION 'PUBLISH_WORKER_VERSION_MISMATCH: %',COALESCE(v_body_hash,'missing');
  END IF;
  IF to_regprocedure('public.record_story_publish_attempt_v1(uuid,text,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'PUBLISH_DIAGNOSTICS_SCHEMA_MISSING';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_due_shadow_story_episodes(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.story_publish_recovery_v1%ROWTYPE;
  v_ep public.episodes%ROWTYPE;
  v_story public.stories%ROWTYPE;
  v_id uuid;
  v_due timestamptz;
  v_now timestamptz;
  v_first timestamptz;
  v_attempt integer;
  v_done integer := 0;
  v_code text;
  v_sqlstate text;
  v_before_home bigint;
  v_before_stories bigint;
  v_after_home bigint;
  v_after_stories bigint;
  v_cache_repaired boolean;
  v_update_candidate boolean;
  v_published_at timestamptz;
  v_expected_first timestamptz;
  v_stage text;
  v_expected jsonb;
  v_observed jsonb;
  v_diag_state text;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'Invalid episode release limit';
  END IF;
  IF NOT pg_try_advisory_xact_lock(763140291) THEN RETURN 0; END IF;

  FOR v_id, v_due IN
    SELECT q.episode_id, q.due_at FROM public.story_publish_recovery_v1 q
    WHERE q.state IN ('pending','retrying') AND q.next_attempt_at <= clock_timestamp()
    ORDER BY q.next_attempt_at, q.episode_id LIMIT p_limit
  LOOP
    v_now := clock_timestamp();
    v_code := NULL;
    v_sqlstate := NULL;
    v_cache_repaired := false;

    SELECT * INTO v_ep FROM public.episodes WHERE id = v_id FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
      IF EXISTS (SELECT 1 FROM public.episodes WHERE id = v_id) THEN CONTINUE; END IF;
      UPDATE public.story_publish_recovery_v1 SET state='cancelled', last_error_code='EPISODE_REMOVED',
        next_attempt_at=NULL, finished_at=v_now, updated_at=v_now
      WHERE episode_id=v_id AND due_at=v_due AND state IN ('pending','retrying');
      CONTINUE;
    END IF;

    SELECT * INTO v_job FROM public.story_publish_recovery_v1
    WHERE episode_id=v_id AND due_at=v_due AND state IN ('pending','retrying')
      AND next_attempt_at <= v_now FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;

    IF v_ep.deleted_at IS NOT NULL OR v_ep.status IS DISTINCT FROM 'scheduled'
       OR v_ep.scheduled_at IS DISTINCT FROM v_job.due_at OR v_ep.story_id IS DISTINCT FROM v_job.story_id THEN
      UPDATE public.story_publish_recovery_v1 SET state='cancelled',
        last_error_code=CASE WHEN v_ep.status='published' THEN 'PUBLISHED_OUTSIDE_RECOVERY' ELSE 'SCHEDULE_CHANGED_OR_CANCELLED' END,
        next_attempt_at=NULL, finished_at=v_now, updated_at=v_now WHERE episode_id=v_id;
      CONTINUE;
    END IF;

    SELECT * INTO v_story FROM public.stories WHERE id=v_job.story_id FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
      IF EXISTS (SELECT 1 FROM public.stories WHERE id=v_job.story_id) THEN CONTINUE; END IF;
      v_code := 'STORY_REMOVED';
    ELSIF v_story.deleted_at IS NOT NULL OR COALESCE(v_story.admin_visibility_status,'active') <> 'active'
       OR v_story.status IS NULL OR v_story.status NOT IN ('draft','published') THEN
      v_code := 'STORY_NOT_ELIGIBLE';
    ELSIF v_story.status='draft' AND (NOT v_job.allow_initial_publish OR EXISTS (
      SELECT 1 FROM public.episodes e WHERE e.story_id=v_story.id
      AND (e.first_published_at IS NOT NULL OR e.published_at IS NOT NULL OR e.status='published')
    )) THEN
      v_code := 'STORY_UNPUBLISHED_OR_NOT_INITIAL';
    END IF;

    IF v_code IS NOT NULL THEN
      UPDATE public.story_publish_recovery_v1 SET state='cancelled', last_error_code=v_code,
        next_attempt_at=NULL, finished_at=v_now, updated_at=v_now WHERE episode_id=v_id;
      CONTINUE;
    END IF;

    v_first := COALESCE(v_job.first_attempt_at,v_now);
    v_attempt := v_job.attempt_count + 1;
    v_published_at := COALESCE(v_ep.published_at,v_job.due_at);
    v_expected_first := COALESCE(v_ep.first_published_at,v_published_at);

    v_stage := 'CACHE_BASELINE';
    v_expected := jsonb_build_object('home_version','readable','stories_version','readable');
    v_observed := '{}'::jsonb;
    BEGIN
      SELECT MAX(version) FILTER (WHERE content_key='home'), MAX(version) FILTER (WHERE content_key='stories')
        INTO v_before_home,v_before_stories FROM public.content_versions WHERE content_key IN ('home','stories');

      v_stage := 'STORY_PUBLISH';
      v_expected := jsonb_build_object('story_status','published');
      v_observed := jsonb_build_object('story_status_before',v_story.status);
      IF v_story.status='draft' THEN
        UPDATE public.stories SET status='published', updated_at=v_now WHERE id=v_story.id;
      END IF;

      v_stage := 'EPISODE_PUBLISH';
      v_expected := jsonb_build_object('episode_status','published','scheduled_at',NULL,'published_at',v_published_at,'first_published_at',v_expected_first);
      v_observed := jsonb_build_object('episode_status_before',v_ep.status,'scheduled_at_before',v_ep.scheduled_at);
      UPDATE public.episodes SET status='published', published_at=v_published_at,
        first_published_at=v_expected_first, scheduled_at=NULL, updated_at=v_now
      WHERE id=v_id AND status='scheduled' AND scheduled_at=v_job.due_at AND deleted_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'RECOVERY_EPISODE_WRITE_MISSED'; END IF;

      v_stage := 'STORY_TOUCH';
      v_expected := jsonb_build_object('story_updated_at',v_now);
      v_observed := '{}'::jsonb;
      IF v_story.status='published' THEN
        UPDATE public.stories SET updated_at=v_now WHERE id=v_story.id;
      END IF;

      v_stage := 'READ_PUBLISH_RESULT';
      v_expected := jsonb_build_object('episode_found',true,'story_found',true);
      v_observed := '{}'::jsonb;
      SELECT * INTO STRICT v_ep FROM public.episodes WHERE id=v_id;
      SELECT * INTO STRICT v_story FROM public.stories WHERE id=v_job.story_id;
      v_stage := 'EPISODE_VERIFY';
      v_expected := jsonb_build_object('episode_status','published','scheduled_at',NULL,'published_at',v_published_at,'first_published_at',v_expected_first,'deleted',false);
      v_observed := jsonb_build_object('episode_status',v_ep.status,'scheduled_at',v_ep.scheduled_at,'published_at',v_ep.published_at,'first_published_at',v_ep.first_published_at,'deleted',v_ep.deleted_at IS NOT NULL);
      IF v_ep.status IS DISTINCT FROM 'published' OR v_ep.deleted_at IS NOT NULL
         OR v_ep.scheduled_at IS NOT NULL OR v_ep.published_at IS DISTINCT FROM v_published_at
         OR v_ep.first_published_at IS DISTINCT FROM v_expected_first
         OR v_ep.published_at > clock_timestamp() OR v_ep.first_published_at > clock_timestamp() THEN
        RAISE EXCEPTION 'RECOVERY_EPISODE_VERIFY_FAILED';
      END IF;
      v_stage := 'STORY_VERIFY';
      v_expected := jsonb_build_object('story_status','published','deleted',false,'admin_visibility_status','active');
      v_observed := jsonb_build_object('story_status',v_story.status,'deleted',v_story.deleted_at IS NOT NULL,'admin_visibility_status',COALESCE(v_story.admin_visibility_status,'active'));
      IF v_story.status IS DISTINCT FROM 'published' OR v_story.deleted_at IS NOT NULL
         OR COALESCE(v_story.admin_visibility_status,'active') <> 'active' THEN
        RAISE EXCEPTION 'RECOVERY_STORY_VERIFY_FAILED';
      END IF;
      v_stage := 'AUTHOR_WORK_ELIGIBILITY';
      v_expected := jsonb_build_object('author_status','active');
      v_observed := jsonb_build_object('author_id',v_story.author_id);
      IF NOT EXISTS (SELECT 1 FROM public.author_pages a WHERE a.id=v_story.author_id AND a.status='active') THEN
        RAISE EXCEPTION 'RECOVERY_AUTHOR_WORK_NOT_ELIGIBLE';
      END IF;

      v_stage := 'CACHE_REPAIR';
      v_expected := jsonb_build_object('home_version_greater_than',COALESCE(v_before_home,0),'stories_version_greater_than',COALESCE(v_before_stories,0));
      v_observed := '{}'::jsonb;
      SELECT MAX(version) FILTER (WHERE content_key='home'), MAX(version) FILTER (WHERE content_key='stories')
        INTO v_after_home,v_after_stories FROM public.content_versions WHERE content_key IN ('home','stories');
      v_observed := jsonb_build_object('home_version',v_after_home,'stories_version',v_after_stories);
      IF v_after_home IS NULL OR v_after_home <= COALESCE(v_before_home,0)
         OR v_after_stories IS NULL OR v_after_stories <= COALESCE(v_before_stories,0) THEN
        INSERT INTO public.content_versions AS cv (content_key,version,updated_at)
        SELECT x.key,2,v_now FROM (VALUES ('home',v_before_home,v_after_home),('stories',v_before_stories,v_after_stories)) x(key,old_version,new_version)
        WHERE x.new_version IS NULL OR x.new_version <= COALESCE(x.old_version,0)
        ON CONFLICT (content_key) DO UPDATE SET version=COALESCE(cv.version,1)+1,updated_at=EXCLUDED.updated_at;
        v_cache_repaired := true;
      END IF;

      v_stage := 'CACHE_VERIFY';
      SELECT MAX(version) FILTER (WHERE content_key='home'), MAX(version) FILTER (WHERE content_key='stories')
        INTO v_after_home,v_after_stories FROM public.content_versions WHERE content_key IN ('home','stories');
      v_observed := jsonb_build_object('home_version',v_after_home,'stories_version',v_after_stories);
      IF v_after_home IS NULL OR v_after_home <= COALESCE(v_before_home,0)
         OR v_after_stories IS NULL OR v_after_stories <= COALESCE(v_before_stories,0) THEN
        RAISE EXCEPTION 'RECOVERY_CACHE_VERSION_FAILED';
      END IF;

      v_stage := 'UPDATE_TODAY_ELIGIBILITY';
      v_expected := jsonb_build_object('candidate_evaluated',true);
      v_observed := jsonb_build_object('first_published_at',v_ep.first_published_at,'published_at',v_ep.published_at,'shadow_exclusive',COALESCE(v_story.is_shadow_exclusive,false));
      v_update_candidate := NOT COALESCE(v_story.is_shadow_exclusive,false)
        AND (v_ep.first_published_at AT TIME ZONE 'Asia/Phnom_Penh')::date = (v_now AT TIME ZONE 'Asia/Phnom_Penh')::date
        AND (v_ep.published_at AT TIME ZONE 'Asia/Phnom_Penh')::date = (v_now AT TIME ZONE 'Asia/Phnom_Penh')::date;

      v_stage := 'QUEUE_FINALIZE';
      v_expected := jsonb_build_object('state','succeeded_or_recovered');
      v_observed := jsonb_build_object('update_today_candidate',v_update_candidate,'cache_repaired',v_cache_repaired);
      UPDATE public.story_publish_recovery_v1 SET
        state=CASE WHEN v_attempt>1 OR v_cache_repaired THEN 'recovered' ELSE 'succeeded' END,
        attempt_count=v_attempt, first_attempt_at=v_first, last_attempt_at=v_now,
        next_attempt_at=NULL, finished_at=clock_timestamp(), cache_repaired=v_cache_repaired,
        update_today_candidate=v_update_candidate, updated_at=clock_timestamp()
      WHERE episode_id=v_id;
      v_done := v_done + 1;
      IF v_attempt>1 OR v_cache_repaired THEN
        BEGIN
          PERFORM public.record_story_publish_attempt_v1(v_id,'RECOVERY_VERIFIED',jsonb_build_object('episode_status','published','story_status','published'),jsonb_build_object('episode_status',v_ep.status,'story_status',v_story.status,'cache_repaired',v_cache_repaired,'update_today_candidate',v_update_candidate));
        EXCEPTION WHEN OTHERS THEN
          GET STACKED DIAGNOSTICS v_diag_state=RETURNED_SQLSTATE;
          RAISE WARNING 'PUBLISH_DIAGNOSTICS_WRITE_FAILED episode=% sqlstate=%',v_id,v_diag_state;
        END;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate=RETURNED_SQLSTATE, v_code=MESSAGE_TEXT;
      IF v_code NOT IN ('RECOVERY_EPISODE_WRITE_MISSED','RECOVERY_EPISODE_VERIFY_FAILED','RECOVERY_STORY_VERIFY_FAILED','RECOVERY_AUTHOR_WORK_NOT_ELIGIBLE','RECOVERY_CACHE_VERSION_FAILED') THEN
        v_code := 'PUBLISH_TRANSACTION_FAILED';
      END IF;
      UPDATE public.story_publish_recovery_v1 SET
        state=CASE WHEN v_attempt>=6 OR v_now>=v_first+interval '15 minutes' THEN 'failed' ELSE 'retrying' END,
        attempt_count=v_attempt, first_attempt_at=v_first, last_attempt_at=v_now,
        next_attempt_at=CASE WHEN v_attempt>=6 OR v_now>=v_first+interval '15 minutes' THEN NULL
          ELSE v_first+make_interval(mins => CASE v_attempt WHEN 1 THEN 1 WHEN 2 THEN 3 WHEN 3 THEN 5 WHEN 4 THEN 10 ELSE 15 END) END,
        finished_at=CASE WHEN v_attempt>=6 OR v_now>=v_first+interval '15 minutes' THEN clock_timestamp() ELSE NULL END,
        last_error_code=v_code, last_sqlstate=v_sqlstate, updated_at=clock_timestamp()
      WHERE episode_id=v_id;
      BEGIN
        PERFORM public.record_story_publish_attempt_v1(v_id,v_stage,v_expected,v_observed);
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_diag_state=RETURNED_SQLSTATE;
        RAISE WARNING 'PUBLISH_DIAGNOSTICS_WRITE_FAILED episode=% sqlstate=%',v_id,v_diag_state;
      END;
    END;
  END LOOP;
  RETURN v_done;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_due_shadow_story_episodes(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_due_shadow_story_episodes(integer) TO service_role;
COMMIT;
