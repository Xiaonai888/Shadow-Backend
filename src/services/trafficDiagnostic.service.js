import http from 'node:http'
import https from 'node:https'
import { AsyncLocalStorage } from 'node:async_hooks'
import jwt from 'jsonwebtoken'
import { recordSystemUsage } from './systemUsageMonitor.service.js'
import { observePassiveRequest } from './passiveRequestMonitor.service.js'
import { observeProtectionReport } from './protectionReport.service.js'
import { protectionRuleFor, inspectProtectionPayload, readerAuthEvidence } from './protectionReportRules.service.js'
import { observeResourceOptimizationHttp, observeResourceOptimizationSupabaseRead } from './resourceOptimizationEvidence.service.js'
import { enableDatabaseIoTrafficEvidence, recordDatabaseIoTraffic } from './databaseIoTrafficEvidence.service.js'

const ENABLED =
  String(process.env.TRAFFIC_DIAGNOSTIC_ENABLED ?? 'true')
    .trim()
    .toLowerCase() !== 'false'

const FLUSH_MS = 60 * 1000
const MAX_ROWS = 25
const MAX_KEYS_PER_MAP = 500
const inbound = new Map()
const outbound = new Map()
const requestContext = new AsyncLocalStorage()
export function runOutsideRequestDiagnostics(callback) {
  return requestContext.exit(callback)
}
const TRACE_SLOW_MS = 1500
const TRACE_MAX_ERRORS_PER_MINUTE = 8
const TRACE_MAX_EXPENSIVE_PER_MINUTE = 4
const RECENT_EVIDENCE_LIMIT = 120
const RECENT_EVIDENCE_TTL_MS = 60 * 60 * 1000
const MAX_EVIDENCE_TARGETS = 12
const MAX_EXTERNAL_FAILURES = 6
const MAX_EXTERNAL_FAILURE_TEXT = 240
let traceMinute = 0
let traceErrors = 0
let traceExpensive = 0
let traceSequence = 0
const recentEvidence = []

const ERROR_EVIDENCE_WINDOW_MS =
  15 * 60 * 1000
const ERROR_EVIDENCE_TTL_MS =
  2 * 60 * 60 * 1000
const ERROR_EVIDENCE_LIMIT = 5000
const historicalErrorEvidence =
  new Map()

// Bounded, diagnostic-only 5xx rollups. Never writes a row per request.
const FIVE_XX_LOG_WINDOW_MS = 15 * 60 * 1000
const FIVE_XX_LOG_MAX_GROUPS = 80
const fiveXXLogGroups = new Map()
let fiveXXLogOverflow = 0
let fiveXXLogWindowStart =
  Math.floor(Date.now() / FIVE_XX_LOG_WINDOW_MS) * FIVE_XX_LOG_WINDOW_MS

function safeFiveXXCode(value, fallback = 'UNKNOWN_5XX') {
  return String(value || fallback)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_:-]/g, '_')
    .slice(0, 64) || fallback
}

function safeFiveXXStage(value) {
  return String(value || 'unknown')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_:-]/g, '_')
    .slice(0, 64) || 'unknown'
}


function resolveDiagnosticStage(context) {
  const marker = context?.diagnostic_marker || {}

  const candidates = [
    marker.stage, marker.session_stage, marker.error_stage,
    marker.income_stage, marker.phase, marker.progress_stage,
    marker.access_stage, marker.reaction_stage, context?.response_error_stage,
  ]

  for (const value of candidates) {
    const stage = safeFiveXXStage(value)
    if (stage !== 'unknown') return stage
  }

  // Observed dependency failures are evidence, not verified root causes.
  if (!(Number(context?.external_errors || 0) > 0)) return 'unknown'

  const failures = Array.isArray(context.external_failures)
    ? context.external_failures
    : []

  const failure = failures[0]

  if (!failure) return 'unknown'

  const provider = String(failure.provider || '')
  const target = String(failure.target || '')

  const method = target.match(
    /^[A-Z0-9_]+ (GET|HEAD|POST|PUT|PATCH|DELETE) /
  )?.[1]?.toLowerCase()

  if (provider === 'SUPABASE') {
    if (/^SUPABASE [A-Z]+ \/rest\/v1\/rpc\//.test(target)) {
      return 'observed_supabase_rpc_failure'
    }

    if (/^SUPABASE [A-Z]+ \/rest\/v1\//.test(target)) {
      return `observed_supabase_rest_${method || 'request'}_failure`
    }

    if (/^SUPABASE [A-Z]+ \/auth\/v1\//.test(target)) {
      return 'observed_supabase_auth_failure'
    }

    return 'observed_supabase_request_failure'
  }

  if (provider === 'CLOUDFLARE_R2') {
    return `observed_r2_${method || 'request'}_failure`
  }

  if (provider === 'CLOUDFLARE_API') {
    return 'observed_cloudflare_api_failure'
  }

  if (provider === 'TELEGRAM') {
    return 'observed_telegram_request_failure'
  }

  if (provider === 'IPWHO') {
    return 'observed_geoip_request_failure'
  }

  return 'observed_external_request_failure'
}


function flushFiveXXDiagnostics(now = Date.now()) {
  const newWindowStart =
    Math.floor(now / FIVE_XX_LOG_WINDOW_MS) * FIVE_XX_LOG_WINDOW_MS
  if (newWindowStart === fiveXXLogWindowStart) return

  if (fiveXXLogGroups.size || fiveXXLogOverflow) {
    const groups = [...fiveXXLogGroups.values()]
      .sort((a, b) => b.count - a.count)
    console.warn('SHADOW_5XX_SUMMARY_15M', JSON.stringify({
      from: new Date(fiveXXLogWindowStart).toISOString(),
      to: new Date(fiveXXLogWindowStart + FIVE_XX_LOG_WINDOW_MS).toISOString(),
      total: groups.reduce((sum, row) => sum + row.count, fiveXXLogOverflow),
      overflow: fiveXXLogOverflow,
      groups,
    }))
  }

  fiveXXLogGroups.clear()
  fiveXXLogOverflow = 0
  fiveXXLogWindowStart = newWindowStart
}

function recordFiveXXDiagnostic(context, status, elapsedMs) {
  if (status < 500 || !context ||
      context.route.startsWith('GET /api/admin/system-control')) return

  const now = Date.now()
  flushFiveXXDiagnostics(now)
  const failure = (context.external_failures || []).find(
    (item) => Number(item?.status || 0) >= 400
  ) || context.external_failures?.[0] || null
  const marker = context.diagnostic_marker || {}
  const errorCode = safeFiveXXCode(
    failure?.code || marker.error_code || context.response_error_code || `HTTP_${status}`
  )
  const stage = resolveDiagnosticStage(context)
  const feature = safeFiveXXStage(marker.feature || 'unknown')
  const provider = safeFiveXXCode(failure?.provider || 'APPLICATION', 'APPLICATION')
  const target = String(failure?.target || context.route).slice(0, 180)
  const key = [context.route, status, errorCode, stage, feature, provider, target].join('\u001f')
  const existing = fiveXXLogGroups.get(key)
  if (existing) {
    existing.count += 1
    existing.last_seen = new Date(now).toISOString()
    existing.max_duration_ms = Math.max(existing.max_duration_ms, elapsedMs)
    return
  }
  if (fiveXXLogGroups.size >= FIVE_XX_LOG_MAX_GROUPS) {
    fiveXXLogOverflow += 1
    return
  }
  const item = {
    route: context.route,
    http_status: status,
    error_code: errorCode,
    stage,
    feature,
    provider,
    target,
    provider_status: Number(failure?.status || 0),
    count: 1,
    first_seen: new Date(now).toISOString(),
    last_seen: new Date(now).toISOString(),
    max_duration_ms: Math.max(0, Number(elapsedMs) || 0),
    request_id: context.request_id || null,
  }
  fiveXXLogGroups.set(key, item)
  // One immediate notice per unique failure signature, never per request.
  console.warn('SHADOW_5XX_FIRST', JSON.stringify(item))
}

if (ENABLED) {
  const fiveXXLogTimer = setInterval(flushFiveXXDiagnostics, 60 * 1000)
  fiveXXLogTimer.unref?.()
}

const GUEST_TRAFFIC_WINDOW_MS = 60 * 1000
const GUEST_TRAFFIC_MAX_WINDOWS = 60
const GUEST_TRAFFIC_MAX_ROUTES = 160
const guestTrafficWindows = new Map()
const PAGE_REQUEST_WINDOW_MS = 60 * 1000
const PAGE_REQUEST_MAX_WINDOWS = 60
const PAGE_REQUEST_MAX_ROUTES = 180
const pageRequestWindows = new Map()

function pageRequestLabel(req) {
  const value = String(req.headers['x-shadow-page'] || '').trim()
  const match = /^(ADMIN|WEB):(\/[a-z0-9_/:.-]{0,180})$/i.exec(value)
  if (!match) return 'UNATTRIBUTED'
  return `${match[1].toUpperCase()}:${normalizePath(match[2]).slice(0, 160)}`
}

function observeSupabaseRows(context, response) {
  if (!context || !response?.ok) return
  const range = String(response.headers?.get('content-range') || '').trim()
  const match = /^(\d+)-(\d+)\/(?:\d+|\*)$/.exec(range)
  if (!match) return
  const first = Number(match[1])
  const last = Number(match[2])
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first) return
  const count = last - first + 1
  if (count > 1000000) return
  context.supabase_observed_rows += count
  context.supabase_range_responses += 1
}

function trackPageRequest(req, res, context, durationMs, responseBytes) {
  if (!context || req.method === 'OPTIONS' || context.route.startsWith('GET /api/admin/system-control')) return
  const now = Date.now()
  const windowKey = Math.floor(now / PAGE_REQUEST_WINDOW_MS) * PAGE_REQUEST_WINDOW_MS
  let window = pageRequestWindows.get(windowKey)
  if (!window) {
    window = new Map()
    pageRequestWindows.set(windowKey, window)
    while (pageRequestWindows.size > PAGE_REQUEST_MAX_WINDOWS) {
      pageRequestWindows.delete(pageRequestWindows.keys().next().value)
    }
  }
  let page = context.page
  let route = context.route
  let key = `${page}\u001f${route}`
  if (!window.has(key) && window.size >= PAGE_REQUEST_MAX_ROUTES - 1) {
    page = 'OVERFLOW'
    route = 'OTHER ROUTES'
    key = `${page}\u001f${route}`
  }
  const item = window.get(key) || {
    page,
    route,
    requests: 0,
    supabase_calls: 0,
    external_calls: 0,
    external_errors: 0,
    observed_supabase_rows: 0,
    supabase_range_responses: 0,
    errors_4xx: 0,
    errors_5xx: 0,
    response_bytes: 0,
    duration_total_ms: 0,
    duration_max_ms: 0,
    last_seen_at: null,
  }
  const status = Number(res.statusCode || 0)
  item.requests += 1
  item.supabase_calls += Number(context.supabase_calls || 0)
  item.external_calls += Number(context.external_calls || 0)
  item.external_errors += Number(context.external_errors || 0)
  item.observed_supabase_rows += Number(context.supabase_observed_rows || 0)
  item.supabase_range_responses += Number(context.supabase_range_responses || 0)
  item.errors_4xx += status >= 400 && status < 500 && !isExpectedEpisodeLock(context, res) ? 1 : 0
  item.errors_5xx += status >= 500 ? 1 : 0
  item.response_bytes += Math.max(0, Number(responseBytes) || 0)
  item.duration_total_ms += Math.max(0, Number(durationMs) || 0)
  item.duration_max_ms = Math.max(item.duration_max_ms, Number(durationMs) || 0)
  item.last_seen_at = new Date(now).toISOString()
  window.set(key, item)
}

export function getPageRequestSnapshot(minutes = 60, bounds = null) {
  const windowMinutes = Math.min(PAGE_REQUEST_MAX_WINDOWS, Math.max(1, Math.floor(Number(minutes) || 60)))
  const now = Date.now()
  const from = Math.floor(now / PAGE_REQUEST_WINDOW_MS) * PAGE_REQUEST_WINDOW_MS - (windowMinutes - 1) * PAGE_REQUEST_WINDOW_MS
  const effectiveFrom = Number.isFinite(bounds?.from) ? bounds.from : from
  const effectiveTo = Number.isFinite(bounds?.to) ? bounds.to : now
  const pages = new Map()
  const routes = new Map()
  const metrics = ['requests', 'supabase_calls', 'external_calls', 'external_errors', 'observed_supabase_rows', 'supabase_range_responses', 'errors_4xx', 'errors_5xx', 'response_bytes']
  const totals = Object.fromEntries(metrics.map((key) => [key, 0]))
  const combine = (map, key, item) => {
    const row = map.get(key) || { page: item.page, ...(item.route ? { route: item.route } : {}), ...Object.fromEntries(metrics.map((name) => [name, 0])), duration_total_ms: 0, duration_max_ms: 0, last_seen_at: null }
    for (const name of metrics) row[name] += item[name]
    row.duration_total_ms += item.duration_total_ms
    row.duration_max_ms = Math.max(row.duration_max_ms, item.duration_max_ms)
    if (!row.last_seen_at || row.last_seen_at < item.last_seen_at) row.last_seen_at = item.last_seen_at
    map.set(key, row)
  }
  for (const [windowKey, window] of pageRequestWindows) {
    if (windowKey < effectiveFrom || windowKey >= effectiveTo) continue
    for (const item of window.values()) {
      combine(pages, item.page, { ...item, route: '' })
      combine(routes, `${item.page}\u001f${item.route}`, item)
      for (const name of metrics) totals[name] += item[name]
    }
  }
  const format = (row) => {
    const { duration_total_ms, ...rest } = row
    return { ...rest, average_duration_ms: row.requests ? Math.round(duration_total_ms / row.requests) : 0 }
  }
  const rank = (a, b) => b.observed_supabase_rows - a.observed_supabase_rows || b.supabase_calls - a.supabase_calls || b.requests - a.requests
  return {
    measurement: 'client_reported_page_and_supabase_content_range_rows',
    persistence: 'in_memory_since_backend_restart',
    window_minutes: windowMinutes,
    from: new Date(effectiveFrom).toISOString(),
    to: new Date(effectiveTo).toISOString(),
    totals,
    pages: [...pages.values()].map(format).sort(rank).slice(0, 80),
    routes: [...routes.values()].map(format).sort(rank).slice(0, 120),
  }
}

function isExpectedEpisodeLock(context, res) {
  const route = context?.route

  const isEpisodeRead =
    route === 'GET /api/public/stories/:id/episodes/:id'

  const isEpisodeView =
    route === 'POST /api/public/stories/:id/episodes/:id/view'

  return (
    (isEpisodeRead || isEpisodeView) &&
    context?.expected_episode_locked === true &&
    Number(res.statusCode || 0) === 423 &&
    Number(context.external_errors || 0) === 0
  )
}

function trackGuestRequest(req, res, context, durationMs, responseBytes) {
  if (req.user || req.admin || req.headers.authorization || req.method === 'OPTIONS') return

  const windowKey = Math.floor(Date.now() / GUEST_TRAFFIC_WINDOW_MS) * GUEST_TRAFFIC_WINDOW_MS
  let window = guestTrafficWindows.get(windowKey)

  if (!window) {
    window = new Map()
    guestTrafficWindows.set(windowKey, window)
    while (guestTrafficWindows.size > GUEST_TRAFFIC_MAX_WINDOWS) {
      guestTrafficWindows.delete(guestTrafficWindows.keys().next().value)
    }
  }

  const originalRoute = String(context?.route || `${req.method} ${normalizePath(req.path)}`)
  const route = window.has(originalRoute) || window.size < GUEST_TRAFFIC_MAX_ROUTES - 1
    ? originalRoute
    : 'OTHER ROUTES'
  const item = window.get(route) || {
    route,
    requests: 0,
    supabase_calls: 0,
    external_calls: 0,
    denied: 0,
    allowed: 0,
    errors_4xx: 0,
    errors_5xx: 0,
    response_bytes: 0,
    duration_total_ms: 0,
    duration_max_ms: 0,
  }
  const status = Number(res.statusCode || 0)
  const supabaseCalls = Number(context?.supabase_calls || 0)

  item.requests += 1
  item.supabase_calls += supabaseCalls
  item.external_calls += Number(context?.external_calls || 0)
  item.denied += [401, 403, 429].includes(status) ? 1 : 0
  item.allowed += status >= 200 && status < 400 ? 1 : 0
  item.errors_4xx += status >= 400 && status < 500 && !isExpectedEpisodeLock(context, res) ? 1 : 0
  item.errors_5xx += status >= 500 ? 1 : 0
  item.response_bytes += Math.max(0, Number(responseBytes) || 0)
  item.duration_total_ms += Math.max(0, Number(durationMs) || 0)
  item.duration_max_ms = Math.max(item.duration_max_ms, Number(durationMs) || 0)
  window.set(route, item)
}

export function getGuestRequestSnapshot(minutes = 60) {
  const windowMinutes = Math.min(GUEST_TRAFFIC_MAX_WINDOWS, Math.max(1, Math.floor(Number(minutes) || 60)))
  const now = Date.now()
  const from = Math.floor(now / GUEST_TRAFFIC_WINDOW_MS) * GUEST_TRAFFIC_WINDOW_MS - (windowMinutes - 1) * GUEST_TRAFFIC_WINDOW_MS
  const grouped = new Map()
  const totals = {
    requests: 0,
    supabase_calls: 0,
    external_calls: 0,
    denied: 0,
    allowed: 0,
    errors_4xx: 0,
    errors_5xx: 0,
    response_bytes: 0,
  }

  for (const [windowKey, window] of guestTrafficWindows) {
    if (windowKey < from || windowKey > now) continue
    for (const item of window.values()) {
      const row = grouped.get(item.route) || {
        ...item,
        requests: 0,
        supabase_calls: 0,
        external_calls: 0,
        denied: 0,
        allowed: 0,
        errors_4xx: 0,
        errors_5xx: 0,
        response_bytes: 0,
        duration_total_ms: 0,
        duration_max_ms: 0,
      }
      for (const key of Object.keys(totals)) {
        row[key] += item[key]
        totals[key] += item[key]
      }
      row.duration_total_ms += item.duration_total_ms
      row.duration_max_ms = Math.max(row.duration_max_ms, item.duration_max_ms)
      grouped.set(item.route, row)
    }
  }

  return {
    measurement: 'requests_without_authorization_header',
    persistence: 'in_memory_since_backend_restart',
    window_minutes: windowMinutes,
    from: new Date(from).toISOString(),
    to: new Date(now).toISOString(),
    totals,
    routes: [...grouped.values()]
      .map(({ duration_total_ms, ...row }) => ({
        ...row,
        average_duration_ms: row.requests ? Math.round(duration_total_ms / row.requests) : 0,
      }))
      .sort((a, b) => b.supabase_calls - a.supabase_calls || b.requests - a.requests)
      .slice(0, 60),
  }
}

function bytesOf(value, encoding) {
  if (value === null || value === undefined) return 0
  if (Buffer.isBuffer(value)) return value.length
  if (value instanceof Uint8Array) return value.byteLength
  if (value instanceof ArrayBuffer) return value.byteLength
  if (typeof value === 'string') return Buffer.byteLength(value, encoding)
  return 0
}

function normalizePath(value) {
  if (/^\/rest\/v1\/rpc\/[a-z][a-z0-9_]{0,79}$/.test(String(value || ''))) return String(value)
  return String(value || '/')
    .replace(/bot\d+(?::|%3a)[A-Za-z0-9_-]+/gi, 'bot[redacted]')
    .split('?')[0]
    .split('/')
    .map((part) => {
      if (!part) return part
      if (/^\d+$/.test(part)) return ':id'
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(part)) return ':id'
      if (/^[0-9a-f]{16,}$/i.test(part)) return ':id'
      if (/^[A-Za-z0-9_-]{32,}$/.test(part)) return ':id'
      return part.slice(0, 100)
    })
    .join('/') || '/'
}

function getPublicStoriesSort(req, normalizedPath) {
  if (normalizedPath !== '/api/public/stories') {
    return ''
  }

  let value = 'latest'

  try {
    const url = new URL(
      req.originalUrl || req.url || '/',
      'http://shadow.local'
    )

    value =
      url.searchParams.get('sort') ||
      'latest'
  } catch {
    value = 'latest'
  }

  const cleanValue = String(value || 'latest')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40)

  return cleanValue || 'latest'
}

function getPublicStoriesCacheState(res) {
  const value = String(
    res.getHeader(
      'X-Shadow-Public-Stories-Cache'
    ) || 'NONE'
  )
    .trim()
    .toUpperCase()

  return ['HIT', 'MISS', 'WAIT'].includes(
    value
  )
    ? value
    : 'NONE'
}

function isSseResponse(res) {
  const contentType = String(
    res?.getHeader?.('Content-Type') ||
      ''
  )
    .trim()
    .toLowerCase()

  return contentType.includes(
    'text/event-stream'
  )
}

function logSseLifecycleEvidence({
  context,
  res,
  startedAt,
  elapsedMs,
  closeReason,
  responseBytes,
}) {
  if (!context) return

  console.log(
    'SYSTEM_SSE_LIFECYCLE',
    JSON.stringify({
      request_id:
        context.request_id,
      route:
        context.route,
      http_status:
        Number(
          res?.statusCode || 0
        ),
      connected_at:
        new Date(
          startedAt
        ).toISOString(),
      disconnected_at:
        new Date().toISOString(),
      lifetime_ms:
        Math.max(
          0,
          Number(elapsedMs) || 0
        ),
      close_reason:
        String(
          closeReason || 'unknown'
        ).slice(0, 40),
      response_bytes:
        Math.max(
          0,
          Number(responseBytes) || 0
        ),
      observed_external_calls:
        Number(
          context.external_calls || 0
        ),
      observed_external_errors:
        Number(
          context.external_errors || 0
        ),
    })
  )
}

function destination(hostname) {
  const host = String(hostname || '').toLowerCase()
  if (!host) return 'UNKNOWN'
  if (host.endsWith('.supabase.co')) return 'SUPABASE'
  if (host.endsWith('.r2.cloudflarestorage.com')) return 'CLOUDFLARE_R2'
  if (host === 'api.cloudflare.com') return 'CLOUDFLARE_API'
  if (host === 'api.telegram.org') return 'TELEGRAM'
  if (host === 'ipwho.is' || host.endsWith('.ipwho.is')) return 'IPWHO'
  return `OTHER:${host}`
}

function add(map, key, bytes = 0, error = false, durationMs = 0) {
  const overflowKey = map === outbound ? 'OVERFLOW:OUTBOUND' : 'OVERFLOW:INBOUND'
  const mapKey = map.has(key) || map.size < MAX_KEYS_PER_MAP - 1
    ? key
    : overflowKey
  const current = map.get(mapKey) || {
    count: 0,
    bytes: 0,
    errors: 0,
    duration_ms: 0,
  }

  current.count += 1
  current.bytes += Math.max(0, Number(bytes) || 0)
  current.errors += error ? 1 : 0
  current.duration_ms += Math.max(0, Number(durationMs) || 0)
  map.set(mapKey, current)

  recordSystemUsage({
    kind: map === outbound ? 'external_request' : 'http_response',
    direction: 'outbound',
    key,
    bytes,
    error,
    duration_ms: durationMs,
  })
}

function recordDependency(context, target, failed, durationMs = 0) {
  if (!context) return

  context.external_calls += 1
  if (target.startsWith('SUPABASE ')) context.supabase_calls += 1
  if (failed) context.external_errors += 1

  if (!context.targets.has(target) && context.targets.size >= MAX_EVIDENCE_TARGETS) {
    context.dropped_targets += 1
    return
  }

  const current = context.targets.get(target) || {
    count: 0,
    errors: 0,
    duration_ms: 0,
  }

  current.count += 1
  current.errors += failed ? 1 : 0
  current.duration_ms += Math.max(0, Number(durationMs) || 0)
  context.targets.set(target, current)
}

function cleanExternalFailureText(value) {
  return String(value ?? '')
    .replace(/bot\d+(?::|%3a)[A-Za-z0-9_-]+/gi, 'bot[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_EXTERNAL_FAILURE_TEXT)
}

function recordExternalFailure(context, details = {}) {
  if (!context) return

  if (!Array.isArray(context.external_failures)) {
    context.external_failures = []
  }

  if (
    context.external_failures.length >=
    MAX_EXTERNAL_FAILURES
  ) {
    return
  }

  const status = Number(details.status || 0)
  const failure = {
    provider:
      cleanExternalFailureText(details.provider) ||
      'UNKNOWN',
    target:
      cleanExternalFailureText(details.target) ||
      'UNKNOWN',
    status:
      Number.isFinite(status) ? status : 0,
  }

  for (const key of [
    'status_text',
    'code',
    'message',
    'details',
    'hint',
    'error_name',
  ]) {
    const value =
      cleanExternalFailureText(details[key])

    if (value) failure[key] = value
  }

  context.external_failures.push(failure)
}

async function captureFetchFailure({
  context,
  response,
  target,
  provider,
}) {
  const failure = {
    provider,
    target,
    status: Number(response?.status || 0),
    status_text: response?.statusText || '',
  }

  if (provider === 'CLOUDFLARE_API' || provider === 'CLOUDFLARE_R2') {
    failure.code = `${provider}_HTTP_${failure.status || 0}`
  }

  if (provider === 'CLOUDFLARE_API' && response) {
    const size = Number(response.headers.get('content-length'))
    const type = String(response.headers.get('content-type') || '')

    if (size > 0 && size <= 8192 && /application\/json/i.test(type)) {
      try {
        const payload = await response.clone().json()
        const code = payload?.errors?.find(
          (entry) => /^\d{1,8}$/.test(String(entry?.code ?? ''))
        )?.code

        if (code !== undefined) {
          failure.code = `CLOUDFLARE_API_${code}`
        }
      } catch {}
    }
  }

  if (
    provider === 'SUPABASE' &&
    response
  ) {
    try {
      const payload =
        await response.clone().json()

      if (
        payload &&
        typeof payload === 'object'
      ) {
        failure.code =
          payload.code || ''
        failure.message =
          payload.message || ''
        failure.details =
          payload.details || ''
        failure.hint =
          payload.hint || ''
      }
    } catch {
      failure.code =
        failure.code ||
        'SUPABASE_HTTP_ERROR'
    }
  }

  recordExternalFailure(
    context,
    failure
  )
}

function diagnosticActor(req) {
  const userId = req.user?.user_id || req.user?.admin_id || req.user?.id
  if (userId) return { type: 'authenticated', id: String(userId).slice(0, 120) }

  try {
    const header = String(req.headers.authorization || '')
    if (!header.startsWith('Bearer ') || !process.env.JWT_SECRET) return { type: 'anonymous' }
    const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET)
    if (!['reader', 'admin'].includes(decoded?.type)) return { type: 'anonymous' }
    const verified = decoded.user_id || decoded.admin_id || decoded.id
    return verified
      ? { type: 'authenticated', id: String(verified).slice(0, 120) }
      : { type: 'anonymous' }
  } catch {
    return { type: 'anonymous' }
  }
}

function buildTargetEvidence(context) {
  return [...context.targets.entries()]
    .map(([target, value]) => ({
      target,
      count: Number(value?.count || 0),
      errors: Number(value?.errors || 0),
      avg_ms: value?.count
        ? Number((Number(value.duration_ms || 0) / Number(value.count)).toFixed(1))
        : 0,
    }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.errors - a.errors ||
        b.avg_ms - a.avg_ms
    )
}

function cleanDiagnosticMarker(details = {}) {
  const result = {}

  for (const [rawKey, rawValue] of Object.entries(details)) {
    const key = String(rawKey || '')
      .trim()
      .replace(/[^a-zA-Z0-9_]/g, '')
      .slice(0, 60)

    if (!key || rawValue === null || rawValue === undefined || rawValue === '') {
      continue
    }

    if (typeof rawValue === 'number') {
      if (Number.isFinite(rawValue)) result[key] = rawValue
      continue
    }

    if (typeof rawValue === 'boolean') {
      result[key] = rawValue
      continue
    }

    result[key] = String(rawValue).slice(0, 160)
  }

  return result
}

export function markRequestDiagnostic(details = {}) {
  const context = requestContext.getStore()

  if (!context) return false

  context.diagnostic_marker = {
    ...(context.diagnostic_marker || {}),
    ...cleanDiagnosticMarker(details),
  }

  return true
}

function cleanHistoricalErrorText(
  value,
  maxLength = 180
) {
  return String(value ?? '')
    .replace(/bot\d+(?::|%3a)[A-Za-z0-9_-]+/gi, 'bot[redacted]')
    .replace(
      /Bearer\s+\S+/gi,
      'Bearer [redacted]'
    )
    .replace(
      /\b[A-Za-z0-9_-]{48,}\b/g,
      '[redacted]'
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

function isRecoveredEpisodeCacheMiss(context, res) {
  if (
    context?.route !== 'GET /api/public/stories/:id/episodes/:id' ||
    Number(res?.statusCode || 0) !== 200 ||
    res?.writableFinished !== true ||
    context?.diagnostic_marker?.episode_shared_content_fill !== 'stored' ||
    Number(context.external_errors || 0) !== 1
  ) {
    return false
  }

  const failures = context.external_failures

  if (!Array.isArray(failures) || failures.length !== 1) {
    return false
  }

  const failure = failures[0]

  return (
    failure.provider === 'CLOUDFLARE_R2' &&
    Number(failure.status) === 404 &&
    /^CLOUDFLARE_R2 GET \/episode-content-v1\/(?:[:\w-]+)\/(?:[:\w-]+)\/(?:legacy|:id|[0-9a-f-]{36})\.json$/i.test(
      String(failure.target || '')
    )
  )
}

function historicalErrorClass(
  status,
  context
) {
  const marker = context?.diagnostic_marker
  if (
    Number(status) >= 400 &&
    marker?.endpoint === 'GET /api/public/stories/:storyId' &&
    marker?.responsible_party === 'ADMIN'
  ) return 'internal_error'
  if (
    Number(status) >= 500 ||
    Number(
      context?.external_errors || 0
    ) > 0
  ) {
    return 'internal_error'
  }

  if (Number(status) === 429) {
    return 'rate_limited'
  }

  if (Number(status) >= 400) {
    return 'user_error'
  }

  return 'external_error'
}

function pruneHistoricalErrorEvidence(
  now = Date.now()
) {
  const cutoff =
    now - ERROR_EVIDENCE_TTL_MS

  for (
    const [key, entry]
    of historicalErrorEvidence
  ) {
    if (
      Number(
        entry?.window_end_ms || 0
      ) <= cutoff
    ) {
      historicalErrorEvidence.delete(
        key
      )
    }
  }

  while (
    historicalErrorEvidence.size >
    ERROR_EVIDENCE_LIMIT
  ) {
    historicalErrorEvidence.delete(
      historicalErrorEvidence
        .keys()
        .next()
        .value
    )
  }
}

function recordHistoricalErrorEvidence(
  req,
  res,
  context,
  elapsedMs
) {
  if (
    !context ||
    context.route.startsWith(
      'GET /api/admin/system-control'
    )
  ) {
    return
  }

  const status =
    Number(res.statusCode || 0)
  const externalErrors =
    Number(
      context.external_errors || 0
    )

    if (isExpectedEpisodeLock(context, res)) return

  if (isRecoveredEpisodeCacheMiss(context, res)) return
  if (
    status < 400 &&
    externalErrors <= 0
  ) {
    return
  }

  const now = Date.now()
  const windowStart =
    Math.floor(
      now /
      ERROR_EVIDENCE_WINDOW_MS
    ) *
    ERROR_EVIDENCE_WINDOW_MS
  const windowEnd =
    windowStart +
    ERROR_EVIDENCE_WINDOW_MS
  const failures =
    Array.isArray(
      context.external_failures
    )
      ? context.external_failures
      : []
  const firstFailure =
    failures[0] || null
  const provider =
    cleanHistoricalErrorText(
      firstFailure?.provider ||
      (
        externalErrors > 0
          ? 'EXTERNAL'
          : 'APPLICATION'
      ),
      80
    ) || 'APPLICATION'
  const target =
    cleanHistoricalErrorText(
      firstFailure?.target ||
      context.route,
      300
    ) || context.route
  const responseCode =
    context.response_error_code || ''
  const marker =
    context.diagnostic_marker &&
    typeof context.diagnostic_marker ===
      'object'
      ? context.diagnostic_marker
      : null
  const rootCauseCode = safeFiveXXCode(
    firstFailure?.code || marker?.error_code || responseCode ||
      `HTTP_${status}`
  )
  const diagnosticStage = resolveDiagnosticStage(context)
  const sampleError =
    cleanHistoricalErrorText(
      ([401, 403].includes(status)
        ? [responseCode, context.response_error_message].filter(Boolean).join(': ')
        : '') ||
      firstFailure?.message ||
      firstFailure?.details ||
      context.response_error_message ||
      firstFailure?.code ||
      firstFailure?.status_text ||
      responseCode ||
      marker?.error_code ||
      (
        marker?.feed_result === 'error'
          ? 'feed_result:error'
          : ''
      ) ||
      `HTTP ${status || 0}`
    )
  const errorClass =
    historicalErrorClass(
      status,
      context
    )
  const key = [
    windowStart,
    context.route,
    status,
    responseCode,
    errorClass,
    provider,
    target,
    rootCauseCode,
    diagnosticStage,
  ].join('\u001f')

  const current =
    historicalErrorEvidence.get(
      key
    ) || {
      window_start_ms:
        windowStart,
      window_end_ms:
        windowEnd,
      route: context.route,
      http_status: status,
      response_code: responseCode || null,
      root_cause_code: rootCauseCode,
      diagnostic_stage: diagnosticStage,
      provider_http_status: Number(firstFailure?.status || 0),
      error_class:
        errorClass,
      provider,
      target,
      count: 0,
      first_seen_at:
        new Date(now).toISOString(),
      last_seen_at:
        new Date(now).toISOString(),
      sample_request_id:
        context.request_id || null,
      sample_error:
        sampleError || null,
      sample_duration_ms:
        Math.max(
          0,
          Number(elapsedMs) || 0
        ),
      external_error_count: 0,
    }

  current.count += 1
  current.last_seen_at =
    new Date(now).toISOString()
  current.external_error_count +=
    externalErrors

  if (
    !current.sample_error &&
    sampleError
  ) {
    current.sample_error =
      sampleError
  }

  historicalErrorEvidence.set(
    key,
    current
  )

  pruneHistoricalErrorEvidence(
    now
  )
}

function logRequestEvidence(req, res, context, elapsedMs) {
  if (!context || context.route.startsWith('GET /api/admin/system-control')) return

  recordHistoricalErrorEvidence(
    req,
    res,
    context,
    elapsedMs
  )

  const status = Number(res.statusCode || 0)
  // Guaranteed 5xx aggregation independent of the sampled-request log cap.
  // This does not change HTTP responses or send extra database requests.
  try {
    recordFiveXXDiagnostic(context, status, elapsedMs)
  } catch (diagnosticError) {
    console.warn('SHADOW_5XX_DIAGNOSTIC_FAILURE',
      String(diagnosticError?.message || diagnosticError).slice(0, 120))
  }
  const sseResponse =
    isSseResponse(res)
 const storySystemFailure =
  status >= 400 &&
  context.diagnostic_marker?.endpoint === 'GET /api/public/stories/:storyId' &&
  context.diagnostic_marker?.responsible_party === 'ADMIN'

const failed = storySystemFailure || [401, 403, 429].includes(status) || status >= 500 || context.external_errors > 0
  const expensive = context.external_calls >= 8 ||
    (
      !sseResponse &&
      elapsedMs >= TRACE_SLOW_MS &&
      context.external_calls > 0
    )
  if (!failed && !expensive) return

  const minute = Math.floor(Date.now() / 60000)
  if (minute !== traceMinute) {
    traceMinute = minute
    traceErrors = 0
    traceExpensive = 0
  }

  if (failed) {
    if (traceErrors >= TRACE_MAX_ERRORS_PER_MINUTE) return
    traceErrors += 1
  } else {
    if (traceExpensive >= TRACE_MAX_EXPENSIVE_PER_MINUTE) return
    traceExpensive += 1
  }

  const visitor = String(req.headers['x-shadow-visitor-id'] || '')
  const visitorClaim = /^[a-zA-Z0-9._:-]{6,80}$/.test(visitor) ? visitor : null
  const cacheState = String(
    res.getHeader('X-Shadow-Recommendations-Cache') || 'NONE'
  ).toUpperCase()
  const targets = buildTargetEvidence(context)
  const supabaseCalls = Number(context.supabase_calls || 0)
  const externalFailures =
    Array.isArray(context.external_failures)
      ? context.external_failures
      : []
  const firstExternalFailure =
    externalFailures[0] || null
  const firstSupabaseFailure =
    externalFailures.find(
      (item) =>
        item.provider === 'SUPABASE'
    ) || null
  const diagnosticMarker =
    context.diagnostic_marker &&
    typeof context.diagnostic_marker === 'object'
      ? context.diagnostic_marker
      : null
  const reactionDiagnosticKind =
    diagnosticMarker?.feature === 'story_reaction_toggle'
      ? failed
        ? String(
            diagnosticMarker.error_code ||
              'reaction_toggle_failed'
          )
            .trim()
            .toLowerCase()
        : supabaseCalls >= 8
          ? 'reaction_high_db_fanout'
          : elapsedMs >= TRACE_SLOW_MS
            ? 'reaction_slow'
            : ''
      : ''
  const diagnosticKind =
    reactionDiagnosticKind ||
    (firstSupabaseFailure
      ? 'supabase_error'
      : firstExternalFailure
        ? 'external_error'
        : failed
          ? 'request_failure'
          : supabaseCalls >= 8
            ? 'database_fanout'
            : (
                !sseResponse &&
                elapsedMs >= TRACE_SLOW_MS
              )
              ? 'slow_request'
              : 'expensive_request')

  const evidence = {
  request_id: context.request_id,
  time: new Date().toISOString(),
  deployed_commit: /^[a-f0-9]{7,64}$/i.test(process.env.RENDER_GIT_COMMIT || '')
    ? process.env.RENDER_GIT_COMMIT
    : 'unknown',
  process_uptime_seconds: Math.floor(process.uptime()),
    route: context.route,
    page: context.page,
    observed_supabase_rows: context.supabase_observed_rows,
    supabase_range_responses: context.supabase_range_responses,
    http_status: status,
    response_error_code: context.response_error_code || null,
    duration_ms: elapsedMs,
    account: diagnosticActor(req),
    visitor_claim: visitorClaim,
    cache: ['HIT', 'MISS', 'WAIT'].includes(cacheState) ? cacheState : 'NONE',
    diagnostic_kind: diagnosticKind,
    diagnostic_marker: diagnosticMarker,
    diagnostic_stage: resolveDiagnosticStage(context),
    root_cause_code: failed || firstExternalFailure
      ? safeFiveXXCode(firstExternalFailure?.code || diagnosticMarker?.error_code || context.response_error_code || `HTTP_${status}`)
      : null,
    evidence_semantics: 'single_http_request_not_loop_proof',
    observed_external_calls: context.external_calls,
    observed_supabase_calls: supabaseCalls,
    observed_external_errors: context.external_errors,
    likely_failure_source:
      firstExternalFailure?.target || null,
    external_failures: externalFailures,
    dropped_targets: context.dropped_targets,
    targets,
  }

  recentEvidence.push(evidence)
  if (recentEvidence.length > RECENT_EVIDENCE_LIMIT) recentEvidence.shift()
  const groupKey = `${context.route}:${status}:${diagnosticKind}:${context.response_error_code || firstExternalFailure?.code || ''}`
if (logRequestEvidence.groupMinute !== minute) {
  logRequestEvidence.groupMinute = minute
  logRequestEvidence.groups = new Set()
}
if (logRequestEvidence.groups.has(groupKey)) return
logRequestEvidence.groups.add(groupKey)
console.warn('SYSTEM_REQUEST_EVIDENCE', JSON.stringify(evidence))
}

export function getHistoricalErrorEvidence({
  from,
  to,
} = {}) {
  const fromMs =
    Number.isFinite(Number(from))
      ? Number(from)
      : new Date(from || 0).getTime()
  const toMs =
    Number.isFinite(Number(to))
      ? Number(to)
      : new Date(
          to || Date.now()
        ).getTime()

  if (
    !Number.isFinite(fromMs) ||
    !Number.isFinite(toMs) ||
    toMs <= fromMs
  ) {
    return []
  }

  pruneHistoricalErrorEvidence()

  return [
    ...historicalErrorEvidence.values(),
  ]
    .filter(
      (entry) =>
        Number(
          entry.window_end_ms || 0
        ) > fromMs &&
        Number(
          entry.window_start_ms || 0
        ) < toMs
    )
    .map((entry) => ({
      window_start:
        new Date(
          entry.window_start_ms
        ).toISOString(),
      window_end:
        new Date(
          entry.window_end_ms
        ).toISOString(),
      route: entry.route,
      http_status:
        entry.http_status,
      response_code:
        entry.response_code || null,
      root_cause_code: entry.root_cause_code || null,
      diagnostic_stage: entry.diagnostic_stage || 'unknown',
      provider_http_status: Number(entry.provider_http_status || 0),
      error_class:
        entry.error_class,
      provider:
        entry.provider,
      target:
        entry.target,
      count:
        Number(entry.count || 0),
      external_error_count:
        Number(
          entry.external_error_count || 0
        ),
      first_seen_at:
        entry.first_seen_at,
      last_seen_at:
        entry.last_seen_at,
      sample_request_id:
        entry.sample_request_id,
      sample_error:
        entry.sample_error,
      sample_duration_ms:
        Number(
          entry.sample_duration_ms || 0
        ),
    }))
    .sort(
      (a, b) =>
        Number(b.count || 0) -
          Number(a.count || 0) ||
        new Date(
          b.last_seen_at || 0
        ).getTime() -
          new Date(
            a.last_seen_at || 0
          ).getTime()
    )
}

export function getRecentRequestEvidence() {
  const cutoff = Date.now() - RECENT_EVIDENCE_TTL_MS
  return recentEvidence.filter((entry) => Date.parse(entry.time) >= cutoff)
}

function rows(map) {
  return [...map.entries()]
    .map(([key, value]) => ({
      key,
      count: value.count,
      mb: Number((value.bytes / 1024 / 1024).toFixed(3)),
      errors: value.errors,
      avg_ms: value.count
        ? Number((value.duration_ms / value.count).toFixed(1))
        : 0,
    }))
    .sort((a, b) => b.mb - a.mb || b.count - a.count)
    .slice(0, MAX_ROWS)
}

function flush() {
  if (!ENABLED) return

  const snapshot = {
    window_seconds: FLUSH_MS / 1000,
    inbound: rows(inbound),
    outbound: rows(outbound),
  }

  console.log('TRAFFIC_DIAG_60S', JSON.stringify(snapshot))
  inbound.clear()
  outbound.clear()
}

function fetchRequestBytes(input, init = {}) {
  let total = bytesOf(init.body)

  try {
    const request = input instanceof Request ? input : null
    const url = new URL(request?.url || String(input))
    total += Buffer.byteLength(`${init.method || request?.method || 'GET'} ${url.pathname}${url.search}`)

    const headers = new Headers(init.headers || request?.headers || undefined)
    headers.forEach((value, key) => {
      total += Buffer.byteLength(key) + Buffer.byteLength(value) + 4
    })
  } catch {
    return total
  }

  return total
}

function installFetchDiagnostic() {
  if (!ENABLED || globalThis.__shadowTrafficFetchInstalled) return
  if (typeof globalThis.fetch !== 'function') return

  globalThis.__shadowTrafficFetchInstalled = true
  const nativeFetch = globalThis.fetch.bind(globalThis)

  globalThis.fetch = async (input, init = {}) => {
    const startedAt = Date.now()
    let url = null

    try {
      url = new URL(input instanceof Request ? input.url : String(input))
    } catch {
      return nativeFetch(input, init)
    }

    const method = String(
      init.method || (input instanceof Request ? input.method : 'GET') || 'GET'
    ).toUpperCase()
    const provider =
      destination(url.hostname)
    const target = `${provider} ${method} ${normalizePath(url.pathname)}`
    const context =
      requestContext.getStore()
    const key = `${context?.route || 'BACKGROUND'} -> ${target}`
    const requestBytes = fetchRequestBytes(input, init)

    try {
      const response = await nativeFetch(input, init)
      const elapsedMs = Date.now() - startedAt
      if (provider === 'SUPABASE') observeSupabaseRows(context, response)
      if (provider === 'SUPABASE' && context && method === 'GET' && response.ok) {
  try {
    observeResourceOptimizationSupabaseRead({
      url: url.href,
      method,
      headers: init.headers ?? (input instanceof Request ? input.headers : undefined),
      context,
      status: response.status,
    })
  } catch {}
}

if (provider === 'SUPABASE' && elapsedMs >= 2500) {
  const minute = Math.floor(Date.now() / 60000)
  if (installFetchDiagnostic.slowMinute !== minute) {
    installFetchDiagnostic.slowMinute = minute
    installFetchDiagnostic.slowCount = 0
  }
  if (installFetchDiagnostic.slowCount++ < 4) {
    console.warn('SUPABASE_SLOW_REQUEST', JSON.stringify({
      target, duration_ms: elapsedMs, status: response.status
    }))
  }
}

if (!response.ok) {
        await captureFetchFailure({
          context,
          response,
          target,
          provider,
        })
      }

      if (provider === 'SUPABASE') recordDatabaseIoTraffic({ kind: 'supabase', route: context?.route || 'BACKGROUND', target, status: response.status, durationMs: elapsedMs })
      recordDependency(
        context,
        target,
        !response.ok,
        elapsedMs
      )
      add(
        outbound,
        key,
        requestBytes,
        !response.ok,
        elapsedMs
      )
      return response
    } catch (error) {
      const elapsedMs = Date.now() - startedAt

      const causeCodes = provider === 'TELEGRAM'
        ? [error?.cause, ...(Array.isArray(error?.cause?.errors) ? error.cause.errors.slice(0, 3) : []), error]
          .map((item) => String(item?.code || ''))
          .filter((code) => /^[A-Z][A-Z0-9_]{1,63}$/.test(code))
        : []

      recordExternalFailure(
        context,
        {
          provider,
          target,
          status: 0,
          code: causeCodes[0] || 'FETCH_REJECTED',
          details: [...new Set(causeCodes)].join(', '),
          message:
            error?.message ||
            'External fetch failed',
          error_name:
            error?.name || 'Error',
        }
      )

      if (provider === 'SUPABASE') recordDatabaseIoTraffic({ kind: 'supabase', route: context?.route || 'BACKGROUND', target, status: 0, durationMs: elapsedMs })
      recordDependency(
        context,
        target,
        true,
        elapsedMs
      )
      add(outbound, key, requestBytes, true, elapsedMs)
      throw error
    }
  }
}

function httpMeta(args) {
  const first = args[0]

  try {
    if (first instanceof URL || typeof first === 'string') {
      const url = new URL(first)
      const options =
        args[1] && typeof args[1] === 'object' && !(args[1] instanceof Function)
          ? args[1]
          : {}

      return {
        hostname: url.hostname,
        method: String(options.method || 'GET').toUpperCase(),
        path: url.pathname,
      }
    }

    const options = first && typeof first === 'object' ? first : {}
    const rawHost = String(
      options.hostname || options.host || options.headers?.host || ''
    ).replace(/^\[|\]$/g, '')
    const hostname = rawHost.split(':')[0]

    return {
      hostname,
      method: String(options.method || 'GET').toUpperCase(),
      path: normalizePath(options.path || '/'),
    }
  } catch {
    return {
      hostname: '',
      method: 'GET',
      path: '/',
    }
  }
}

function installHttpDiagnostic(moduleObject) {
  if (!ENABLED || !moduleObject?.request) return

  const nativeRequest = moduleObject.request

  moduleObject.request = function wrappedRequest(...args) {
    const meta = httpMeta(args)
    const target = `${destination(meta.hostname)} ${meta.method} ${normalizePath(meta.path)}`
    const key = `${requestContext.getStore()?.route || 'BACKGROUND'} -> ${target}`
    const startedAt = Date.now()
    const context = requestContext.getStore()
    const request = nativeRequest.apply(this, args)
    let writtenBytes = 0
    let recorded = false

    const nativeWrite = request.write.bind(request)
    const nativeEnd = request.end.bind(request)

    request.write = (chunk, encoding, callback) => {
      writtenBytes += bytesOf(chunk, encoding)
      return nativeWrite(chunk, encoding, callback)
    }

    request.end = (chunk, encoding, callback) => {
      if (chunk !== undefined && chunk !== null) {
        writtenBytes += bytesOf(chunk, encoding)
      }
      return nativeEnd(chunk, encoding, callback)
    }

    const record = (error = false, status = 0) => {
      if (recorded) return
      recorded = true
      const elapsedMs = Date.now() - startedAt
      if (target.startsWith('SUPABASE ')) recordDatabaseIoTraffic({ kind: 'supabase', route: context?.route || 'BACKGROUND', target, status, durationMs: elapsedMs })
      recordDependency(context, target, error, elapsedMs)
      add(outbound, key, writtenBytes, error, elapsedMs)
    }

    request.once('response', (response) => {
      const status =
        Number(response.statusCode || 0)
      const failed = status >= 400

      if (failed) {
        recordExternalFailure(
          context,
          {
            provider:
              destination(meta.hostname),
            target,
            status,
            status_text:
              response.statusMessage || '',
                        code: ['CLOUDFLARE_API', 'CLOUDFLARE_R2'].includes(destination(meta.hostname))
              ? `${destination(meta.hostname)}_HTTP_${status}`
              : 'HTTP_ERROR',
          }
        )
      }

      record(failed, status)
    })
    request.once('error', (error) => {
      recordExternalFailure(
        context,
        {
          provider:
            destination(meta.hostname),
          target,
          status: 0,
          code: 'HTTP_REQUEST_ERROR',
          message:
            error?.message ||
            'HTTP request failed',
          error_name:
            error?.name || 'Error',
        }
      )
      record(true)
    })
    request.once('close', () => record(true))
    return request
  }
}

export function trafficDiagnosticMiddleware(req, res, next) {
  if (!ENABLED) return next()

  const startedAt = Date.now()
  const method = String(
    req.method || 'GET'
  ).toUpperCase()

  const normalizedPath = normalizePath(
    req.originalUrl ||
      req.url ||
      req.path
  )

  const publicStoriesSort =
    getPublicStoriesSort(
      req,
      normalizedPath
    )

  const sourceKey = publicStoriesSort
    ? `${method} ${normalizedPath}?sort=${publicStoriesSort}`
    : `${method} ${normalizedPath}`

  const context = {
    route: sourceKey,
    page: pageRequestLabel(req),
    supabase_observed_rows: 0,
    supabase_range_responses: 0,
    request_id: `${process.pid}-${startedAt}-${++traceSequence}`,
    external_calls: 0,
    supabase_calls: 0,
    external_errors: 0,
    external_failures: [],
    dropped_targets: 0,
    targets: new Map(),
    diagnostic_marker: null,
    expected_episode_locked: false,
    response_error_code: '',
    response_error_stage: '',
    response_error_message: '',
  }

  const protectionRule = protectionRuleFor(method, req.originalUrl || req.url || req.path)
  const protectionMemberEnabled = process.env.SHADOW_MEMBER_CONTENT_PROTECTION_ENABLED === 'true'
  let protectionPayload = 'not_observed'

  const originalJson = res.json.bind(res)
  res.json = (body) => {
    const status = Number(res.statusCode || 0)
    // Inspect only the selected response shape. Do not retain or serialize content.
    if (protectionRule) {
      try { protectionPayload = inspectProtectionPayload(protectionRule, body, status) } catch {}
    }
    if (status >= 400 && status < 600) {
      if (typeof body?.stage === 'string' && /^[a-zA-Z0-9_:-]{1,64}$/.test(body.stage)) {
        context.response_error_stage = body.stage
      }
      if (typeof body?.code === 'string') {
        const code = body.code.trim()
        if (code.length <= 64 && /^[A-Z][A-Z0-9_]*$/.test(code)) {
          context.response_error_code = code
        }
      }

      const message = [body?.message, body?.error]
        .filter((value) => typeof value === 'string' && value.trim())
        .join(' | ')
      if (message) {
        context.response_error_message = cleanHistoricalErrorText(message, 180)
      }
    }

        const isEpisodeRead =
      sourceKey === 'GET /api/public/stories/:id/episodes/:id'

    const isEpisodeView =
      sourceKey === 'POST /api/public/stories/:id/episodes/:id/view'

    if (
      (isEpisodeRead || isEpisodeView) &&
      Number(res.statusCode || 0) === 423 &&
      body?.code === 'EPISODE_LOCKED' &&
      (isEpisodeView || body?.locked === true)
    ) {
      context.expected_episode_locked = true
    }
    return originalJson(body)
  }

  let responseBytes = 0
  let recorded = false

  const nativeWrite = res.write.bind(res)
  const nativeEnd = res.end.bind(res)

  res.write = (chunk, encoding, callback) => {
    responseBytes += bytesOf(
      chunk,
      encoding
    )
    return nativeWrite(
      chunk,
      encoding,
      callback
    )
  }

  res.end = (chunk, encoding, callback) => {
    if (
      chunk !== undefined &&
      chunk !== null
    ) {
      responseBytes += bytesOf(
        chunk,
        encoding
      )
    }

    return nativeEnd(
      chunk,
      encoding,
      callback
    )
  }

  const record = (
    closeReason = 'finish'
  ) => {
    if (recorded) return
    recorded = true

    const recommendationCache = normalizedPath.endsWith('/recommendations')
      ? String(
          res.getHeader('X-Shadow-Recommendations-Cache') || 'NONE'
        ).toUpperCase()
      : ''

    const key = recommendationCache
      ? `${sourceKey}?cache=${recommendationCache}&status=${Number(res.statusCode || 0)}`
      : publicStoriesSort
        ? `${sourceKey}&cache=${getPublicStoriesCacheState(
            res
          )}&status=${Number(
            res.statusCode || 0
          )}`
        : sourceKey

    const elapsedMs =
      Date.now() - startedAt
    const sseResponse =
      isSseResponse(res)
    const usageDurationMs =
      sseResponse
        ? 0
        : elapsedMs

    add(
      inbound,
      key,
      responseBytes,
      res.statusCode >= 400 && !isExpectedEpisodeLock(context, res),
      usageDurationMs
    )

    if (sseResponse) {
      logSseLifecycleEvidence({
        context,
        res,
        startedAt,
        elapsedMs,
        closeReason,
        responseBytes,
      })
    }

    recordDatabaseIoTraffic({ kind: 'http', route: context.route, status: closeReason === 'finish' ? res.statusCode : 0, durationMs: elapsedMs })
    trackGuestRequest(req, res, context, elapsedMs, responseBytes)
    trackPageRequest(req, res, context, elapsedMs, responseBytes)
    try { observePassiveRequest(req, res, context, { responseBytes }) } catch {}
    if (protectionRule) {
      try {
        const status = Number(res.statusCode || 0)
        // No extra JWT verification on ordinary catalogue/metadata requests.
        const verifyReader = protectionPayload === 'content_field_present' || protectionRule.policy === 'reader_required'
          ? token => process.env.JWT_SECRET ? jwt.verify(token, process.env.JWT_SECRET) : null
          : undefined
        const auth = closeReason === 'finish'
          ? readerAuthEvidence(req, status, verifyReader) : 'credential_unverified'
        observeProtectionReport({
          rule: protectionRule, status, auth, payload: protectionPayload,
          memberEnabled: protectionMemberEnabled, supabaseCalls: context.supabase_calls,
          responseBytes, closeReason,
        })
      } catch {} // Monitoring must never alter the reader response.
    }
    try {
  const cacheState = String(
    res.getHeader('X-Shadow-Public-Stories-Cache') ||
    res.getHeader('X-Shadow-Recommendations-Cache') ||
    'UNKNOWN'
  ).toUpperCase()

  observeResourceOptimizationHttp(req, res, context, {
    responseBytes,
    closeReason,
    cacheState: cacheState === 'WAIT' ? 'COALESCED' : cacheState,
  })
} catch {}

    logRequestEvidence(
      req,
      res,
      context,
      elapsedMs
    )
  }

  res.once(
    'finish',
    () => record('finish')
  )
  res.once(
    'close',
    () => record('close')
  )
  req.once(
    'aborted',
    () => record('aborted')
  )

  requestContext.run(
    context,
    next
  )
}

if (ENABLED) {
  enableDatabaseIoTrafficEvidence()
  installFetchDiagnostic()
  installHttpDiagnostic(http)
  installHttpDiagnostic(https)
  const timer = setInterval(flush, FLUSH_MS)
  timer.unref?.()
  console.log('TRAFFIC_DIAG: enabled')
}
