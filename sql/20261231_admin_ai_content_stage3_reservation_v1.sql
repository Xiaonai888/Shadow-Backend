-- Shadow AI Content, Stage 3 / Batch 1.
-- Durable reservations only. This migration cannot publish to Facebook or Telegram.
-- Requires Stage 2 foundation and 20261231_admin_ai_content_settings_v1.sql.
-- Run manually in Supabase SQL Editor after review; auto_post_enabled remains OFF.
BEGIN;

CREATE TABLE IF NOT EXISTS public.shadow_ai_content_post_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  language text NOT NULL CHECK (language IN ('km','en','zh','ko','ja')),
  category_id text NOT NULL REFERENCES public.shadow_ai_content_categories(id) ON DELETE RESTRICT,
  content_id uuid NOT NULL UNIQUE REFERENCES public.shadow_ai_content_library(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('AI','MANUAL')),
  slot_at timestamptz NOT NULL,
  slot_key text NOT NULL CHECK (char_length(slot_key) BETWEEN 18 AND 128),
  local_date date NOT NULL,
  status text NOT NULL DEFAULT 'RESERVED'
    CHECK (status IN ('RESERVED','PUBLISHING','PUBLISHED','FAILED','CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (language,category_id,slot_key)
);
CREATE INDEX IF NOT EXISTS shadow_aic_jobs_local_quota_idx
  ON public.shadow_ai_content_post_jobs(language,category_id,local_date);
CREATE INDEX IF NOT EXISTS shadow_aic_jobs_unpublished_idx
  ON public.shadow_ai_content_post_jobs(created_at,id)
  WHERE status='RESERVED';
ALTER TABLE public.shadow_ai_content_post_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_ai_content_post_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.shadow_ai_content_post_jobs TO service_role;

-- This RPC is for a trusted server worker, NOT an Admin/browser endpoint.
-- Serializing on a settings row makes per-scope quota and FIFO decisions atomic.
-- Repeated local wall-clock slots (including DST fallback) have the same slot_key.
CREATE OR REPLACE FUNCTION public.shadow_aic_reserve_slot_v1(
  p_language text, p_category_id text, p_slot_at timestamptz, p_slot_key text
)
RETURNS TABLE(job_id uuid, content_id uuid, slot_key text, source text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_setting public.shadow_ai_content_settings%ROWTYPE;
  v_local timestamp without time zone;
  v_time text;
  v_day text;
  v_tz text;
  v_mode text;
  v_weekday text;
  v_expected_key text;
  v_daily_count integer;
  v_total_count integer;
  v_last_source text;
  v_first text;
  v_second text;
  v_source text;
  v_item public.shadow_ai_content_library%ROWTYPE;
  v_job uuid;
  v_interval integer;
  v_start_minutes integer;
  v_elapsed bigint;
BEGIN
  -- No catch-up beyond 20 minutes. No publishing or flag changes here.
  IF p_slot_at IS NULL OR p_language IS NULL OR p_category_id IS NULL
    OR p_slot_key IS NULL OR char_length(p_slot_key)>128
    OR p_slot_at <> date_trunc('minute', p_slot_at)
    OR p_slot_at > clock_timestamp() + interval '1 minute'
    OR p_slot_at < clock_timestamp() - interval '20 minutes' THEN
    RETURN;
  END IF;

  SELECT s.* INTO v_setting
  FROM public.shadow_ai_content_settings s
  JOIN public.shadow_ai_content_categories c ON c.id=s.category_id AND c.active=true
  WHERE s.language=p_language AND s.category_id=p_category_id
  FOR UPDATE OF s;
  IF NOT FOUND OR v_setting.auto_post_enabled IS DISTINCT FROM true THEN RETURN; END IF;

  v_tz := v_setting.schedule->>'timezone';
  v_mode := v_setting.schedule->>'mode';
  IF v_tz IS NULL OR char_length(v_tz)>80 OR v_mode IS NULL THEN RETURN; END IF;
  v_local := p_slot_at AT TIME ZONE v_tz;
  v_time := to_char(v_local,'HH24:MI');
  v_day := to_char(v_local,'YYYY-MM-DD');
  v_expected_key := v_day || 'T' || v_time || '@' || v_tz;
  IF p_slot_key IS DISTINCT FROM v_expected_key THEN RETURN; END IF;

  IF v_mode='SINGLE' THEN
    IF v_setting.schedule->>'date' IS DISTINCT FROM v_day
      OR v_setting.schedule->>'startTime' IS DISTINCT FROM v_time THEN RETURN; END IF;
  ELSIF v_mode='DAILY' THEN
    IF NOT coalesce((v_setting.schedule->'times') ? v_time,false) THEN RETURN; END IF;
  ELSIF v_mode='WEEKLY' THEN
    v_weekday := (ARRAY['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[extract(isodow from v_local)::integer];
    IF NOT coalesce((v_setting.schedule->'times') ? v_time,false)
      OR NOT coalesce((v_setting.schedule->'days') ? v_weekday,false) THEN RETURN; END IF;
  ELSIF v_mode='INTERVAL' THEN
    IF v_setting.schedule->>'startTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      OR v_setting.schedule->>'intervalHours' !~ '^[0-9]{1,3}$' THEN RETURN; END IF;
    v_interval := (v_setting.schedule->>'intervalHours')::integer;
    IF v_interval<1 OR v_interval>168 THEN RETURN; END IF;
    v_start_minutes := split_part(v_setting.schedule->>'startTime',':',1)::integer*60
      + split_part(v_setting.schedule->>'startTime',':',2)::integer;
    v_elapsed := floor(extract(epoch from (v_local - timestamp '2020-01-06 00:00:00'))/60)::bigint
      - v_start_minutes;
    IF mod(mod(v_elapsed, v_interval*60) + v_interval*60, v_interval*60) <> 0 THEN RETURN; END IF;
  ELSE
    RETURN;
  END IF;

  IF EXISTS(SELECT 1 FROM public.shadow_ai_content_post_jobs j
      WHERE j.language=p_language AND j.category_id=p_category_id AND j.slot_key=p_slot_key) THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_daily_count FROM public.shadow_ai_content_post_jobs j
    WHERE j.language=p_language AND j.category_id=p_category_id AND j.local_date=v_local::date;
  IF v_daily_count>=v_setting.daily_limit THEN RETURN; END IF;

  IF v_setting.source_mode='AI' THEN
    v_first:='AI';
  ELSIF v_setting.source_mode='MANUAL' THEN
    v_first:='MANUAL';
  ELSIF v_setting.source_mode='MIX' THEN
    IF v_setting.mix_strategy='AI_FIRST' THEN v_first:='AI';
    ELSIF v_setting.mix_strategy='MANUAL_FIRST' THEN v_first:='MANUAL';
    ELSIF v_setting.mix_strategy='ALTERNATE' THEN
      SELECT j.source INTO v_last_source FROM public.shadow_ai_content_post_jobs j
        WHERE j.language=p_language AND j.category_id=p_category_id
        ORDER BY j.created_at DESC,j.id DESC LIMIT 1;
      v_first:=CASE WHEN v_last_source='MANUAL' THEN 'AI' ELSE 'MANUAL' END;
    ELSIF v_setting.mix_strategy='RATIO' THEN
      SELECT count(*) INTO v_total_count FROM public.shadow_ai_content_post_jobs j
        WHERE j.language=p_language AND j.category_id=p_category_id;
      v_first:=CASE WHEN mod(v_total_count,v_setting.ai_ratio+1)<v_setting.ai_ratio
        THEN 'AI' ELSE 'MANUAL' END;
    ELSE RETURN;
    END IF;
  ELSE RETURN;
  END IF;

  v_second := CASE WHEN v_setting.source_mode='MIX' AND v_setting.allow_fallback=true
    THEN CASE WHEN v_first='AI' THEN 'MANUAL' ELSE 'AI' END ELSE NULL END;

  -- Each READY content may only ever get one reservation, even across different slots.
  FOR v_source IN SELECT unnest(ARRAY[v_first,v_second]) LOOP
    IF v_source IS NULL THEN CONTINUE; END IF;
    SELECT l.* INTO v_item FROM public.shadow_ai_content_library l
      WHERE l.language=p_language AND l.category_id=p_category_id
        AND l.source=v_source AND l.status='READY'
        AND NOT EXISTS (SELECT 1 FROM public.shadow_ai_content_post_jobs j WHERE j.content_id=l.id)
      ORDER BY l.created_at,l.id
      LIMIT 1 FOR UPDATE OF l SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    v_job:=NULL;
    INSERT INTO public.shadow_ai_content_post_jobs
      (language,category_id,content_id,source,slot_at,slot_key,local_date)
      VALUES(p_language,p_category_id,v_item.id,v_item.source,p_slot_at,p_slot_key,v_local::date)
      ON CONFLICT DO NOTHING RETURNING id INTO v_job;
    IF v_job IS NOT NULL THEN
      RETURN QUERY SELECT v_job,v_item.id,p_slot_key,v_item.source;
      RETURN;
    END IF;
  END LOOP;
END
$function$;
REVOKE ALL ON FUNCTION public.shadow_aic_reserve_slot_v1(text,text,timestamptz,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_reserve_slot_v1(text,text,timestamptz,text)
  TO service_role;
COMMIT;
