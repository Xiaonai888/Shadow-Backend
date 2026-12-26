import { randomUUID } from 'node:crypto'

// Admin-only internal writer. Never mount these methods directly as HTTP handlers.
// The caller must derive actorId and attempt/link identifiers from verified server context.
const ATTEMPTS = 'social_connection_diagnostic_attempts'
const EVENTS = 'social_connection_diagnostic_events'
const ACTIVE = ['processing', 'waiting', 'review']
const TERMINAL = ['success', 'partial', 'failed', 'timeout', 'cancelled']
const PLATFORMS = new Set(['facebook', 'instagram', 'threads', 'tiktok', 'telegram'])
const OPERATIONS = new Set(['connect', 'reconnect', 'verify', 'disconnect'])
const SOURCES = new Set(['browser', 'admin', 'backend', 'database', 'provider'])
const STAGES = new Set([
  'connect_click', 'admin_authentication', 'admin_permission', 'environment_check',
  'token_vault_check', 'provider_configuration', 'create_oauth_session',
  'generate_authorization_url', 'open_login_window', 'receive_callback', 'validate_oauth_state',
  'exchange_token', 'extend_token', 'verify_permissions', 'fetch_accounts', 'fetch_pages',
  'encrypt_token', 'stage_connections', 'review_confirm', 'save_connections', 'refresh_admin',
  'verify_bot', 'verify_destination', 'refresh_token', 'disconnect_connection', 'cancel_session'
])
const EVENT_STATES = new Set(['pending', 'processing', 'waiting', 'success', 'partial', 'failed', 'timeout', 'cancelled', 'skipped'])
// Add known internal error codes explicitly as each provider is instrumented.
const ERROR_CODES = new Set([
  'DIAGNOSTIC_STAGE_FAILED', 'DIAGNOSTIC_STAGE_TIMEOUT', 'OAUTH_CALLBACK_TIMEOUT', 'OAUTH_POPUP_BLOCKED',
  'SOCIAL_ADMIN_PERMISSION_REQUIRED', 'SOCIAL_OAUTH_ADMIN_DISABLED', 'SOCIAL_LINK_DISABLED',
  'SOCIAL_OAUTH_VAULT_UNAVAILABLE', 'SOCIAL_MEDIA_KEY_INVALID', 'SOCIAL_OAUTH_META_CONFIG_REQUIRED',
  'SOCIAL_LINK_CALLBACK_CONFIG_REQUIRED', 'SOCIAL_OAUTH_META_UNAVAILABLE', 'SOCIAL_OAUTH_META_REJECTED',
  'SOCIAL_FB_ACCESS_TOKEN_MALFORMED', 'SOCIAL_FB_ACCESS_TOKEN_MISSING',
  'SOCIAL_FB_APP_MISMATCH', 'SOCIAL_FB_DEBUG_INVALID',
  'SOCIAL_FB_DEBUG_REJECTED', 'SOCIAL_FB_DEBUG_UNAVAILABLE',
  'SOCIAL_FB_EXPIRY_INVALID', 'SOCIAL_FB_EXPIRY_OUT_OF_RANGE',
  'SOCIAL_FB_EXPIRY_UNCONFIRMED', 'SOCIAL_FB_TOKEN_EXPIRED',
  'SOCIAL_FB_USER_TOKEN_REQUIRED',
  'SOCIAL_OAUTH_TOKEN_RESPONSE_INVALID', 'SOCIAL_OAUTH_PUBLISH_PERMISSIONS_REQUIRED',
  'SOCIAL_OAUTH_STATE_INVALID', 'SOCIAL_OAUTH_STATE_DATABASE_FAILED', 'SOCIAL_LINK_STATE_INVALID',
  'SOCIAL_LINK_DATABASE_FAILED', 'SOCIAL_LINK_CALLBACK_FAILED', 'SOCIAL_LINK_NO_ACCOUNTS',
  'SOCIAL_LINK_EXPIRED_OR_USED', 'SOCIAL_OAUTH_IMPORT_DATABASE_FAILED', 'SOCIAL_OAUTH_REQUEST_FAILED',
  'SOCIAL_OAUTH_GRANTS_UNAVAILABLE', 'SOCIAL_OAUTH_GRANTS_INVALID',
  'SOCIAL_FACEBOOK_PROFILE_UNAVAILABLE', 'SOCIAL_FACEBOOK_PROFILE_REJECTED', 'SOCIAL_FACEBOOK_PROFILE_INVALID',
  'SOCIAL_OAUTH_ACCOUNT_RESPONSE_INVALID', 'SOCIAL_OAUTH_ACCOUNT_CURSOR_INVALID',
  'SOCIAL_OAUTH_ACCOUNT_DUPLICATE', 'SOCIAL_OAUTH_ACCOUNT_LIMIT', 'SOCIAL_OAUTH_ACCOUNT_QUERY_INVALID',
  'SOCIAL_OAUTH_CODE_INVALID', 'SOCIAL_OAUTH_TOKEN_INVALID', 'SOCIAL_OAUTH_CLOCK_INVALID',
  'SOCIAL_THREADS_CONFIG_REQUIRED', 'SOCIAL_THREADS_NETWORK_FAILED', 'SOCIAL_THREADS_REAUTH_REQUIRED',
  'SOCIAL_THREADS_API_REJECTED', 'SOCIAL_THREADS_TOKEN_RESPONSE_INVALID', 'SOCIAL_THREADS_TOKEN_INVALID',
  'SOCIAL_THREADS_ACCOUNT_INVALID', 'SOCIAL_THREADS_PERMISSIONS_REQUIRED', 'SOCIAL_THREADS_ACCOUNT_MISMATCH',
  'SOCIAL_TIKTOK_CONFIG_INVALID', 'SOCIAL_TIKTOK_PROVIDER_UNAVAILABLE', 'SOCIAL_TIKTOK_PROVIDER_REJECTED',
  'SOCIAL_TIKTOK_TOKEN_REJECTED', 'SOCIAL_TIKTOK_PROFILE_REJECTED',
  'SOCIAL_TIKTOK_OAUTH_DISABLED', 'SOCIAL_TIKTOK_SESSION_INVALID', 'SOCIAL_TIKTOK_INPUT_INVALID',
  'SOCIAL_TIKTOK_STATE_INVALID', 'SOCIAL_TIKTOK_STATE_LIMIT', 'SOCIAL_TIKTOK_CODE_INVALID',
  'SOCIAL_TIKTOK_DATABASE_FAILED', 'SOCIAL_TIKTOK_DATABASE_RESPONSE_INVALID',
  'SOCIAL_TIKTOK_TOKEN_RESPONSE_INVALID', 'SOCIAL_TIKTOK_RESPONSE_INVALID', 'SOCIAL_TIKTOK_TOKEN_INVALID',
  'SOCIAL_TIKTOK_CLOCK_INVALID', 'SOCIAL_TIKTOK_ACCOUNT_MISMATCH', 'SOCIAL_TIKTOK_ACCOUNT_INVALID',
  'SOCIAL_TIKTOK_VAULT_CONTEXT_INVALID', 'SOCIAL_TIKTOK_VAULT_TOKEN_INVALID', 'TELEGRAM_CONNECTION_DATABASE_FAILED',
  'TELEGRAM_CONNECTION_INPUT_INVALID', 'TELEGRAM_CONNECTION_DUPLICATE', 'TELEGRAM_CONNECTION_VERIFY_INVALID',
  'TELEGRAM_CONNECTION_CHAT_MISMATCH', 'TELEGRAM_CONNECTION_VERIFY_FAILED', 'TELEGRAM_CONNECTION_VERIFY_PARTIAL',
  'TELEGRAM_CONNECTION_BOT_VERIFY_FAILED', 'TELEGRAM_CONNECTION_SAVE_NOT_CONFIRMED', 'TELEGRAM_CONNECTION_RESPONSE_INVALID',
  'TELEGRAM_DESTINATION_BOT_NOT_CONFIGURED', 'TELEGRAM_DESTINATION_BOT_INVALID', 'TELEGRAM_DESTINATION_VERIFY_UNAVAILABLE',
  'TELEGRAM_DESTINATION_VERIFY_REJECTED', 'TELEGRAM_DESTINATION_CHAT_UNSUPPORTED', 'TELEGRAM_DESTINATION_BOT_PERMISSION_REQUIRED',
  'EVENT_BOT_DISABLED', 'EVENT_DESTINATION_UNAVAILABLE', 'EVENT_DESTINATION_NOT_VERIFIED', 'EVENT_DESTINATION_WRONG_TYPE',
  'EVENT_DESTINATION_PERMISSION', 'EVENT_DESTINATION_INVALID'
])
const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const actorValid = v => typeof v === 'string' && v.length >= 1 && v.length <= 128 && v.trim() === v && !/[\x00-\x1f\x7f]/.test(v)
const integerIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max
// Strictly limited to the failed Facebook exchange, never accept provider text.
const exchangeExpiry = /^SOCIAL_FB_EX_IN_(MISSING|NULL|ZERO|TEXTZERO)_AT_(MISSING|NULL|EMPTY|ZERO|TEXTZERO|TYPE|NEGATIVE|BADTEXT|BADNUMBER)_DATA_(MISSING|NULL|EMPTY|ZERO|TEXTZERO|TYPE|NEGATIVE|BADTEXT|BADNUMBER|PAST|FUTURE)$/
const fallback = (status, code) => ERROR_CODES.has(code) ? code : status === 'timeout' ? 'DIAGNOSTIC_STAGE_TIMEOUT' : 'DIAGNOSTIC_STAGE_FAILED'

export function createSocialConnectionDiagnostics({ db, clock = Date.now, makeId = randomUUID, onError = () => {} } = {}) {
  if (typeof db?.from !== 'function' || typeof db?.rpc !== 'function' || typeof clock !== 'function' || typeof makeId !== 'function' || typeof onError !== 'function') {
    throw new TypeError('SOCIAL_DIAGNOSTICS_DEPENDENCIES')
  }
  // Diagnostic failure is never allowed to turn a valid connection into a failed one.
  // Log only a fixed operational code; never log raw database/provider exceptions.
  function warn(code) { try { onError(code) } catch {} }
  async function safe(code, otherwise, work) {
    try { return await work() } catch { warn(code); return otherwise }
  }
  async function query(builder) {
    // Supabase PostgREST supports abortSignal. Fail fast if diagnostic storage is slow.
    const result = await builder.abortSignal(AbortSignal.timeout(2000))
    if (!result || result.error) throw new Error('SOCIAL_DIAGNOSTICS_DATABASE_FAILED')
    return result.data
  }
  const stamp = () => new Date(clock()).toISOString()
  return {
    async begin({ actorId, platform, operation = 'connect' } = {}) {
      if (!actorValid(actorId) || !PLATFORMS.has(platform) || !OPERATIONS.has(operation)) return null
      return safe('SOCIAL_DIAGNOSTICS_BEGIN_FAILED', null, async () => {
        const id = makeId()
        if (!uuid(id)) throw new Error('SOCIAL_DIAGNOSTICS_ID_INVALID')
        const now = stamp()
        await query(db.from(ATTEMPTS).insert({ id, actor_id: actorId, platform, operation, status: 'processing', created_at: now, updated_at: now }))
        return id
      })
    },
    async attachLink(attemptId, linkId) {
      if (!uuid(attemptId) || !uuid(linkId)) return false
      return safe('SOCIAL_DIAGNOSTICS_LINK_FAILED', false, async () => {
        const rows = await query(db.from(ATTEMPTS).update({ link_id: linkId, updated_at: stamp() })
          .eq('id', attemptId).is('link_id', null).in('status', ACTIVE).select('id'))
        if (Array.isArray(rows) && rows.length === 1) return true
        // Retry of the same association is harmless; a different link cannot overwrite it.
        const existing = await query(db.from(ATTEMPTS).select('id').eq('id', attemptId).eq('link_id', linkId).limit(1))
        return Array.isArray(existing) && existing.length === 1
      })
    },
    async findByLink(linkId) {
      // Used only after server-side verification/claim of an OAuth link.
      if (!uuid(linkId)) return null
      return safe('SOCIAL_DIAGNOSTICS_LOOKUP_FAILED', null, async () => {
        const rows = await query(db.from(ATTEMPTS).select('id,platform').eq('link_id', linkId).limit(2))
        // Refuse ambiguous association rather than attaching to the wrong attempt.
        return Array.isArray(rows) && rows.length === 1 && uuid(rows[0].id) && PLATFORMS.has(rows[0].platform)
          ? { id: rows[0].id, platform: rows[0].platform } : null
      })
    },
    async record(attemptId, { stage, status, source, durationMs, errorCode, httpStatus, providerErrorCode, providerErrorSubcode, providerTraceId } = {}) {
      if (!uuid(attemptId) || !STAGES.has(stage) || !EVENT_STATES.has(status) || !SOURCES.has(source)) return false
      return safe('SOCIAL_DIAGNOSTICS_EVENT_FAILED', false, async () => {
        const row = { attempt_id: attemptId, stage, status, source }
        if (integerIn(durationMs, 0, 86400000)) row.duration_ms = durationMs
        if (
    (stage === 'exchange_token' || stage === 'extend_token') &&
    source === 'provider' &&
    status === 'failed' &&
    typeof errorCode === 'string' &&
    errorCode.length <= 80 &&
    exchangeExpiry.test(errorCode)
) {
          row.error_code = errorCode
        } else if (status === 'failed' || status === 'timeout') row.error_code = fallback(status, errorCode)
        else if (ERROR_CODES.has(errorCode)) row.error_code = errorCode
        if (integerIn(httpStatus, 100, 599)) row.http_status = httpStatus
        // These three values must come from specific, verified provider response fields,
        // never from a browser body, headers, arbitrary error message or URL.
        if (source === 'provider') {
          const code = typeof providerErrorCode === 'number' && integerIn(providerErrorCode, 0, 2147483647) ? String(providerErrorCode) : providerErrorCode
          if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(code)) row.provider_error_code = code
          if (integerIn(providerErrorSubcode, 0, 2147483647)) row.provider_error_subcode = providerErrorSubcode
          if (typeof providerTraceId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(providerTraceId)) row.provider_trace_id = providerTraceId
        }
        // First observation wins. Never update an existing event on retry.
        await query(db.from(EVENTS).upsert(row, { onConflict: 'attempt_id,stage,status', ignoreDuplicates: true }))
        return true
      })
    },
    async setStatus(attemptId, status) {
      if (!uuid(attemptId) || ![...ACTIVE, ...TERMINAL].includes(status)) return false
      return safe('SOCIAL_DIAGNOSTICS_STATUS_FAILED', false, async () => {
        const now = stamp()
        const allowed = ['waiting', 'processing'].includes(status) ? ['processing', 'waiting'] : ACTIVE
        const rows = await query(db.from(ATTEMPTS).update({ status, updated_at: now, finished_at: TERMINAL.includes(status) ? now : null })
          .eq('id', attemptId).in('status', allowed).select('id'))
        if (Array.isArray(rows) && rows.length === 1) return true
        // Terminal results are immutable; repeat of the same result is idempotent.
        const existing = await query(db.from(ATTEMPTS).select('id').eq('id', attemptId).eq('status', status).limit(1))
        return Array.isArray(existing) && existing.length === 1
      })
    },
    async cleanup() {
      // One bounded batch (<=500 attempts) from Batch 01; no scheduler in this file.
      return safe('SOCIAL_DIAGNOSTICS_CLEANUP_FAILED', null, async () => {
        const count = await query(db.rpc('social_connection_diagnostics_cleanup_v1'))
        if (!integerIn(count, 0, 500)) throw new Error('SOCIAL_DIAGNOSTICS_CLEANUP_INVALID')
        return count
      })
    }
  }
}
