BEGIN;
-- A claim is durable before the provider call. No automatic replay of an
-- interrupted send: a timeout/crash may mean the provider accepted it.
CREATE FUNCTION public.shadow_aap_claim_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.shadow_admin_auto_posts%ROWTYPE; t public.shadow_admin_auto_post_targets%ROWTYPE; c uuid;
BEGIN
 SELECT a.* INTO p FROM public.shadow_admin_auto_posts a
 WHERE a.status='scheduled' AND a.scheduled_at<=now()
 AND EXISTS (SELECT 1 FROM public.shadow_admin_auto_post_targets b WHERE b.post_id=a.id AND b.status='scheduled' AND b.attempts<5)
 ORDER BY a.scheduled_at,a.id LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO STRICT t FROM public.shadow_admin_auto_post_targets WHERE post_id=p.id AND status='scheduled' AND attempts<5 ORDER BY destination_id LIMIT 1 FOR UPDATE;
 c:=gen_random_uuid();
 UPDATE public.shadow_admin_auto_post_targets SET status='publishing',attempts=attempts+1,claim_id=c,claimed_at=now(),error_code=NULL WHERE post_id=p.id AND destination_id=t.destination_id;
 INSERT INTO public.shadow_admin_auto_post_history(post_id,destination_id,action) VALUES(p.id,t.destination_id,'claim');
 PERFORM public.shadow_aap_refresh_v1(p.id);
 RETURN jsonb_build_object('postId',p.id,'destinationId',t.destination_id,'claimId',c,'platform',t.platform,'type',t.destination_type,'language',p.language,'content',p.content,'media',p.media,'attempt',t.attempts+1);
END $$;
CREATE FUNCTION public.shadow_aap_finish_v1(p_id uuid,p_destination text,p_claim uuid,p_outcome text,p_remote_id text DEFAULT NULL,p_error text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t public.shadow_admin_auto_post_targets%ROWTYPE;
BEGIN
 IF p_claim IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('published','failed','unknown') OR (p_outcome='published' AND (coalesce(p_remote_id,'')='' OR length(p_remote_id)>500 OR p_error IS NOT NULL)) OR (p_outcome<>'published' AND (p_remote_id IS NOT NULL OR p_error IS NULL OR p_error !~ '^[A-Z0-9_]{1,100}$')) THEN RAISE EXCEPTION 'AAP_INVALID_OUTCOME'; END IF;
 PERFORM 1 FROM public.shadow_admin_auto_posts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'state','stale'); END IF;
 SELECT * INTO t FROM public.shadow_admin_auto_post_targets WHERE post_id=p_id AND destination_id=p_destination FOR UPDATE;
 IF NOT FOUND OR t.status<>'publishing' OR t.claim_id IS DISTINCT FROM p_claim THEN RETURN jsonb_build_object('ok',false,'state','stale'); END IF;
 UPDATE public.shadow_admin_auto_post_targets SET status=p_outcome,claim_id=NULL,claimed_at=NULL,remote_id=p_remote_id,error_code=p_error,published_at=CASE WHEN p_outcome='published' THEN now() ELSE NULL END WHERE post_id=p_id AND destination_id=p_destination;
 INSERT INTO public.shadow_admin_auto_post_history(post_id,destination_id,action,error_code) VALUES(p_id,p_destination,p_outcome,p_error);
 PERFORM public.shadow_aap_refresh_v1(p_id);
 RETURN jsonb_build_object('ok',true,'state',p_outcome);
END $$;
CREATE FUNCTION public.shadow_aap_expire_claims_v1() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p record; t record; n integer:=0;
BEGIN
 -- Worker deadline must be far shorter than the 15-minute stale-claim threshold.
 -- Unknown means manual reconciliation, never an automatic resend.
 FOR p IN SELECT a.id FROM public.shadow_admin_auto_posts a WHERE a.status='publishing' AND EXISTS(SELECT 1 FROM public.shadow_admin_auto_post_targets b WHERE b.post_id=a.id AND b.status='publishing' AND b.claimed_at<now()-interval '15 minutes') ORDER BY a.id LIMIT 20 FOR UPDATE OF a SKIP LOCKED LOOP
  FOR t IN UPDATE public.shadow_admin_auto_post_targets SET status='unknown',claim_id=NULL,claimed_at=NULL,error_code='AAP_SEND_UNCONFIRMED' WHERE post_id=p.id AND status='publishing' AND claimed_at<now()-interval '15 minutes' RETURNING destination_id LOOP
   INSERT INTO public.shadow_admin_auto_post_history(post_id,destination_id,action,error_code) VALUES(p.id,t.destination_id,'unknown','AAP_SEND_UNCONFIRMED');
   n:=n+1;
  END LOOP;
  PERFORM public.shadow_aap_refresh_v1(p.id);
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.shadow_aap_claim_v1(),public.shadow_aap_finish_v1(uuid,text,uuid,text,text,text),public.shadow_aap_expire_claims_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aap_claim_v1(),public.shadow_aap_finish_v1(uuid,text,uuid,text,text,text),public.shadow_aap_expire_claims_v1() TO service_role;
COMMIT;
