-- Shadow Admin: additive diagnostics storage only.
-- Does not modify OAuth sessions, existing connections, credentials, or posting rules.
-- Run as the project database owner. No scheduler is enabled by this migration.
BEGIN;

CREATE TABLE IF NOT EXISTS public.social_connection_diagnostic_attempts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id text NOT NULL CHECK (char_length(actor_id) BETWEEN 1 AND 128),
    platform text NOT NULL CHECK (platform IN ('facebook','instagram','threads','tiktok','telegram')),
    operation text NOT NULL CHECK (operation IN ('connect','reconnect','verify','disconnect')),
    -- Optional internal reference; not the OAuth state or authorization code.
    link_id uuid,
    status text NOT NULL DEFAULT 'processing' CHECK (status IN (
        'processing','waiting','review','success','partial','failed','timeout','cancelled'
    )),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz,
    CHECK (updated_at >= created_at),
    CHECK (finished_at IS NULL OR finished_at >= created_at),
    CHECK ((status IN ('success','partial','failed','timeout','cancelled')) = (finished_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.social_connection_diagnostic_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    attempt_id uuid NOT NULL REFERENCES public.social_connection_diagnostic_attempts(id) ON DELETE CASCADE,
    stage text NOT NULL CHECK (stage IN (
        'connect_click','admin_authentication','admin_permission','environment_check',
        'token_vault_check','provider_configuration','create_oauth_session',
        'generate_authorization_url','open_login_window','receive_callback','validate_oauth_state',
        'exchange_token','extend_token','verify_permissions','fetch_accounts','fetch_pages',
        'encrypt_token','stage_connections','review_confirm','save_connections','refresh_admin',
        'verify_bot','verify_destination','refresh_token','disconnect_connection','cancel_session'
    )),
    status text NOT NULL CHECK (status IN (
        'pending','processing','waiting','success','partial','failed','timeout','cancelled','skipped'
    )),
    source text NOT NULL CHECK (source IN ('browser','admin','backend','database','provider')),
    duration_ms integer CHECK (duration_ms BETWEEN 0 AND 86400000),
    -- Only controlled codes and sanitized provider metadata. Never raw response bodies.
    error_code text CHECK (error_code ~ '^[A-Z][A-Z0-9_]{0,99}$'),
    http_status smallint CHECK (http_status BETWEEN 100 AND 599),
    provider_error_code text CHECK (provider_error_code ~ '^[A-Za-z0-9_.-]{1,80}$'),
    provider_error_subcode integer CHECK (provider_error_subcode >= 0),
    provider_trace_id text CHECK (provider_trace_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    -- Each stage/status pair is recorded once per attempt; retry starts a new attempt.
    UNIQUE (attempt_id, stage, status),
    CHECK (status NOT IN ('failed','timeout') OR error_code IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS social_conn_diag_attempts_created_v1_idx
    ON public.social_connection_diagnostic_attempts (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS social_conn_diag_attempts_platform_v1_idx
    ON public.social_connection_diagnostic_attempts (platform, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS social_conn_diag_attempts_actor_v1_idx
    ON public.social_connection_diagnostic_attempts (actor_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS social_conn_diag_attempts_link_v1_idx
    ON public.social_connection_diagnostic_attempts (link_id) WHERE link_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS social_conn_diag_events_attempt_v1_idx
    ON public.social_connection_diagnostic_events (attempt_id, created_at, id);

ALTER TABLE public.social_connection_diagnostic_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_connection_diagnostic_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.social_connection_diagnostic_attempts,
    public.social_connection_diagnostic_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.social_connection_diagnostic_attempts TO service_role;
GRANT UPDATE (link_id, status, updated_at, finished_at)
    ON TABLE public.social_connection_diagnostic_attempts TO service_role;
GRANT SELECT, INSERT ON TABLE public.social_connection_diagnostic_events TO service_role;

-- Bounded cleanup of diagnostics ONLY; cascade removes associated diagnostic events.
-- Future backend scheduler can call this once per day, with a bounded drain if needed.
CREATE OR REPLACE FUNCTION public.social_connection_diagnostics_cleanup_v1()
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE deleted_count integer;
BEGIN
    DELETE FROM public.social_connection_diagnostic_attempts
    WHERE id IN (
        SELECT id FROM public.social_connection_diagnostic_attempts
        WHERE created_at < clock_timestamp() - interval '30 days'
        ORDER BY created_at, id
        LIMIT 500 FOR UPDATE SKIP LOCKED
    );
    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$;
REVOKE ALL ON FUNCTION public.social_connection_diagnostics_cleanup_v1() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.social_connection_diagnostics_cleanup_v1() TO service_role;

COMMIT;
