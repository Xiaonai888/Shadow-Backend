import { protectionHistory } from './protectionReportHistoryIntegration.service.js'
import { createProtectionHistoryTick } from './protectionReportHistoryTick.service.js'
import {
  createSystemUsageArchiveRecoveryGate,
  scanRecentSystemUsageArchives,
} from './systemUsageArchiveRecovery.service.js'
import { supabase } from '../config/supabase.js'
import { materializeCompletedUsageHour } from './systemUsageCompletedHour.service.js'
import { groupSourceRows } from './systemUsageRollup.service.js'
import { persistResourceCostProviderObservations } from './resourceCostProviderSync.service.js'
import {
  parseSupabaseUsageCountsStrict,
  parseCloudflareR2StorageStrict,
  hasValidCloudflareR2Operations,
} from './resourceCostProviderPayload.service.js'
import { getSystemUsageSnapshot, getSystemUsageArchiveMinutes } from './systemUsageMonitor.service.js'
import { createSystemUsageGroupArchive } from './systemUsageGroupedArchive.service.js'
import { persistSystemUsageGroupedArchive } from './systemUsageArchivePipeline.service.js'
import { listSystemUsageArchiveIndex } from './systemUsageArchiveIndex.service.js'
import { buildResourceCostWindowAttribution } from './resourceCostAttributionWindow.service.js'
import { getPassiveRequestSnapshot } from './passiveRequestMonitor.service.js'
import { getResourceOptimizationEvidenceSnapshot } from './resourceOptimizationEvidence.service.js'
import { buildResourceOptimizationHistory } from './resourceOptimizationHistory.service.js'
import {
  getHistoricalErrorEvidence,
  getPageRequestSnapshot,
} from './trafficDiagnostic.service.js'
import {
  getSystemUsageRetentionPolicy,
  loadArchivedUsageHistory,
  runSystemUsageRetention,
} from './systemUsageRollup.service.js'
import { flushResourceCostUploadAudit } from './resourceCostUploadAudit.service.js'
import { summarizeStoredErrorEvidence } from './systemUsageHistoricalErrorEvidence.service.js'
import { getRuntimeMemoryEvidenceSnapshot } from './runtimeMemoryEvidence.service.js'
import { getRuntimeMemoryGrowthSnapshot } from './runtimeMemoryGrowth.service.js'
import { createSystemUsageHistoryCache } from './systemUsageHistoryCache.service.js'
import {
  packStoredResourceCostAttribution,
  unpackStoredResourceCostAttribution,
} from './resourceCostAttributionStorage.service.js'
import { processSystemUsageSummaryBackfill } from './systemUsageSummaryBackfillRuntime.service.js'
import {
  getPromotionSchedulerDiagnosticWindow,
  buildPromotionSchedulerDiagnosticHistory,
} from './telegramPromotion/schedulerDiagnostics.service.js'

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const SNAPSHOT_MS = 15 * MINUTE_MS
const PROVIDER_SYNC_MS = HOUR_MS
const PROVIDER_WINDOW_MS = 60 * 60 * 1000
const PROVIDER_TIMEOUT_MS = 10 * 1000
const RETENTION_RUN_MS = 6 * HOUR_MS
const RETENTION_RETRY_MS = HOUR_MS
const HISTORY_MAX_RANGE_MS = 31 * DAY_MS
const HISTORY_PAGE_SIZE = 1000
const MAX_DETAIL_ROWS = 100
const MAX_SUMMARY_ROWS = 30
const MAX_ERROR_EVIDENCE_ROWS = 250

let startTimer = null
let intervalTimer = null
let writing = false
let providerSyncing = false
let retentionRunning = false
let lastRetentionAt = 0
let lastRenderFullBackfillAt = 0
let lastRenderBackfillServiceKey = ''
let renderBreakdownQueryParam = 'resource'
const preservedUsageArchiveWindows = new Map()
const archiveRecoveryRetryAfter = new Map()
const ARCHIVE_RECOVERY_LOOKBACK_MS = 90 * MINUTE_MS
const ARCHIVE_RECOVERY_RETRY_MS = 5 * MINUTE_MS
const ARCHIVE_RECOVERY_LIMIT = 2

const providerState = {
  last_sync_at: null,
  next_sync_at: null,
  render: {
    status: 'not_configured',
    checked_at: null,
  },
  supabase: {
    status: 'not_configured',
    checked_at: null,
  },
  cloudflare_r2: {
    status: 'not_configured',
    checked_at: null,
  },
  reconciliation: null,
  poll_requests: 0,
  poll_errors: 0,
}

function alignedWindowEnd(now = Date.now()) {
  return Math.floor(now / SNAPSHOT_MS) * SNAPSHOT_MS
}

function safeNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, number) : 0
}

function toMb(bytes) {
  return Number((safeNumber(bytes) / 1024 / 1024).toFixed(4))
}

function cloneProviderState() {
  return JSON.parse(JSON.stringify(providerState))
}

function compactProviderStateForSnapshot() {
  const render = providerState.render || {}
  const supabaseState = providerState.supabase || {}
  const r2 = providerState.cloudflare_r2 || {}

  return {
    last_sync_at: providerState.last_sync_at || null,
    next_sync_at: providerState.next_sync_at || null,
    poll_requests: Number(providerState.poll_requests || 0),
    poll_errors: Number(providerState.poll_errors || 0),
    render: {
      status: render.status || 'unknown',
      checked_at: render.checked_at || null,
      service_id: render.service_id || null,
      provider_bytes: render.provider_bytes ?? null,
      billing_breakdown: render.billing_breakdown || null,
      hourly_history: render.hourly_history ? {
        status: render.hourly_history.status || null,
        saved: render.hourly_history.saved ?? null,
      } : null,
      error: render.error || null,
    },
    supabase: {
      status: supabaseState.status || 'unknown',
      checked_at: supabaseState.checked_at || null,
      total_requests: supabaseState.total_requests ?? null,
      error: supabaseState.error || null,
    },
    cloudflare_r2: {
      status: r2.status || 'unknown',
      checked_at: r2.checked_at || null,
      storage_bytes: r2.storage?.total?.total_bytes ?? null,
      operation_requests: r2.operations?.requests ?? null,
      errors: Array.isArray(r2.errors) ? r2.errors.slice(0, 8) : [],
    },
    reconciliation: providerState.reconciliation || null,
  }
}
function rowKey(row) {
  return [
    row.kind || 'unknown',
    row.feature || 'unknown',
    row.source_route || 'UNKNOWN',
    row.dependency || 'UNKNOWN',
    row.operation_method || 'UNKNOWN',
    row.target_path || 'UNKNOWN',
  ].join('\u001f')
}

function mergeRows(target, rows = []) {
  for (const row of rows) {
    const key = rowKey(row)

    const current = target.get(key) || {
      kind: row.kind || 'unknown',
      feature: row.feature || 'unknown',
      source_route: row.source_route || 'UNKNOWN',
      source_method: row.source_method || 'UNKNOWN',
      source_path: row.source_path || 'UNKNOWN',
      dependency: row.dependency || 'UNKNOWN',
      operation_method: row.operation_method || 'UNKNOWN',
      target_path: row.target_path || 'UNKNOWN',
      count: 0,
      bytes: 0,
      errors: 0,
      weighted_ms: 0,
    }

    const count = safeNumber(row.count)

    current.count += count
    current.bytes += safeNumber(row.bytes)
    current.errors += safeNumber(row.errors)
    current.weighted_ms += safeNumber(row.avg_ms) * count

    target.set(key, current)
  }
}

function serializeRows(map) {
  return [...map.values()]
    .map((row) => ({
      kind: row.kind,
      feature: row.feature,
      source_route: row.source_route,
      source_method: row.source_method,
      source_path: row.source_path,
      dependency: row.dependency,
      operation_method: row.operation_method,
      target_path: row.target_path,
      count: row.count,
      bytes: row.bytes,
      mb: toMb(row.bytes),
      errors: row.errors,
      avg_ms: row.count
        ? Number((row.weighted_ms / row.count).toFixed(1))
        : 0,
    }))
    .sort((a, b) => b.count - a.count || b.bytes - a.bytes)
    .slice(0, MAX_DETAIL_ROWS)
}

function compactUsageSummary(groups, totals) {
  const summary = new Map()
  let observedCount = 0
  let observedBytes = 0
  let observedErrors = 0

  for (const row of groups) {
    const kind = String(row.kind || 'unknown')
    const feature = String(row.feature || 'unknown')
    const dependency = String(row.dependency || 'UNKNOWN')
    const key = `${kind}\u001f${feature}\u001f${dependency}`
    const current = summary.get(key) || {
      kind,
      feature,
      dependency,
      count: 0,
      bytes: 0,
      errors: 0,
    }
    const count = safeNumber(row.count)
    const bytes = safeNumber(row.bytes)
    const errors = safeNumber(row.errors)
    current.count += count
    current.bytes += bytes
    current.errors += errors
    observedCount += count
    observedBytes += bytes
    observedErrors += errors
    summary.set(key, current)
  }

  const ranked = [...summary.values()]
    .filter((row) => row.kind !== 'unclassified')
    .sort((a, b) => b.count - a.count || b.bytes - a.bytes)
  const selected = ranked.slice(0, MAX_SUMMARY_ROWS)
  const groupedOverflow = new Map()

  for (const row of ranked.slice(MAX_SUMMARY_ROWS)) {
    const key = `${row.kind}\u001f${row.dependency}`
    const overflow = groupedOverflow.get(key) || {
      kind: row.kind,
      feature: 'OTHER_CLASSIFIED',
      dependency: row.dependency,
      count: 0,
      bytes: 0,
      errors: 0,
    }
    overflow.count += safeNumber(row.count)
    overflow.bytes += safeNumber(row.bytes)
    overflow.errors += safeNumber(row.errors)
    groupedOverflow.set(key, overflow)
  }

  selected.push(...groupedOverflow.values())

  const classified = selected.reduce((sum, row) => ({
    count: sum.count + safeNumber(row.count),
    bytes: sum.bytes + safeNumber(row.bytes),
    errors: sum.errors + safeNumber(row.errors),
  }), { count: 0, bytes: 0, errors: 0 })

  const unclassified = {
    kind: 'unclassified',
    feature: 'OTHER',
    dependency: 'UNKNOWN',
    count: Math.max(0, safeNumber(totals.count) - classified.count),
    bytes: Math.max(0, safeNumber(totals.bytes) - classified.bytes),
    errors: Math.max(0, safeNumber(totals.errors) - classified.errors),
  }
  if (unclassified.count || unclassified.bytes || unclassified.errors) {
    selected.push(unclassified)
  }

  return {
    rows: selected,
    detail_capped: ranked.length > MAX_SUMMARY_ROWS ||
      observedCount < safeNumber(totals.count) ||
      observedBytes < safeNumber(totals.bytes),
    source_row_groups: ranked.length,
    raw_unclassified_events: unclassified.count,
    classified_events: Math.min(classified.count, safeNumber(totals.count)),
    classified_bytes: Math.min(classified.bytes, safeNumber(totals.bytes)),
    classified_errors: Math.min(classified.errors, safeNumber(totals.errors)),
  }
}

function summarizeUsageMinutes(minutes) {
  const rows = []

  for (const minute of minutes) {
    const detailedRows = Array.isArray(minute?.rows) ? minute.rows : []
    rows.push(...detailedRows)

    const sources = Array.isArray(minute?.source_totals) ? minute.source_totals : []
    if (!sources.length) continue

    const missingBySource = new Map()
    for (const source of sources) {
      const kind = String(source.kind || 'unknown')
      const dependency = String(source.dependency || 'UNKNOWN')
      const key = `${kind}\u001f${dependency}`
      const current = missingBySource.get(key) || {
        kind,
        dependency,
        count: 0,
        bytes: 0,
        errors: 0,
      }
      current.count += safeNumber(source.count)
      current.bytes += safeNumber(source.bytes)
      current.errors += safeNumber(source.errors)
      missingBySource.set(key, current)
    }

    for (const row of detailedRows) {
      const key = `${String(row.kind || 'unknown')}\u001f${String(row.dependency || 'UNKNOWN')}`
      const current = missingBySource.get(key)
      if (!current) continue
      current.count -= safeNumber(row.count)
      current.bytes -= safeNumber(row.bytes)
      current.errors -= safeNumber(row.errors)
    }

    for (const current of missingBySource.values()) {
      const count = Math.max(0, current.count)
      const bytes = Math.max(0, current.bytes)
      const errors = Math.max(0, current.errors)
      if (count || bytes || errors) {
        rows.push({
          kind: current.kind,
          feature: 'OTHER_FEATURE',
          dependency: current.dependency,
          count,
          bytes,
          errors,
        })
      }
    }
  }

  return compactUsageSummary(rows, summarizeMinutes(minutes))
}

function summarizeUsageHistory(persisted, liveMinutes, totals) {
  const groups = []
  let legacyWindows = 0
  for (const window of persisted) {
    if (Array.isArray(window.payload?.summary_rows)) {
      groups.push(...window.payload.summary_rows)
    } else {
      legacyWindows += 1
      groups.push(...(window.payload?.top_rows || []))
      const listed = (window.payload?.top_rows || []).reduce(
        (sum, row) => ({
          count: sum.count + safeNumber(row.count),
          bytes: sum.bytes + safeNumber(row.bytes),
          errors: sum.errors + safeNumber(row.errors),
        }), { count: 0, bytes: 0, errors: 0 }
      )
      groups.push({
        kind: 'unclassified',
        feature: 'OTHER',
        dependency: 'UNKNOWN',
        count: Math.max(0, safeNumber(window.request_count) - listed.count),
        bytes: Math.max(0, safeNumber(window.bytes) - listed.bytes),
        errors: Math.max(0, safeNumber(window.errors) - listed.errors),
      })
    }
  }
  for (const minute of liveMinutes) {
    const usage = summarizeUsageMinutes([minute])
    groups.push(...usage.rows)
  }
  const summarized = compactUsageSummary(groups, totals)
  const tracked = summarized.rows.filter((row) => row.kind !== 'unclassified')
  const http = tracked.filter((row) => row.kind === 'http_response')
    .reduce((sum, row) => sum + row.count, 0)
  const external = tracked.filter((row) => row.kind === 'external_request')
    .reduce((sum, row) => sum + row.count, 0)
  const supabaseCalls = tracked.filter(
    (row) => row.kind === 'external_request' && row.dependency === 'SUPABASE'
  ).reduce((sum, row) => sum + row.count, 0)
  return {
    measurement: 'backend_measured_events_not_provider_billing',
    complete_detail: !summarized.detail_capped && legacyWindows === 0,
    legacy_windows: legacyWindows,
    source_row_groups: summarized.source_row_groups,
    totals: {
      events: safeNumber(totals.count),
      http_responses_observed: http,
      external_calls_observed: external,
      supabase_calls_observed: supabaseCalls,
      unclassified_events: Math.max(0, safeNumber(totals.count) - http - external),
    },
    rows: summarized.rows,
  }
}

function compactHistorySeries(series, rangeMs) {
  const bucketMs = rangeMs > DAY_MS
    ? DAY_MS
    : rangeMs > 6 * HOUR_MS
      ? HOUR_MS
      : 0
  if (!bucketMs) return series
  const groups = new Map()
  for (const item of series) {
    const started = Date.parse(item.started_at || '')
    if (!Number.isFinite(started)) continue
    const start = Math.floor(started / bucketMs) * bucketMs
    const current = groups.get(start) || {
      started_at: new Date(start).toISOString(),
      ended_at: new Date(start + bucketMs).toISOString(),
      count: 0,
      bytes: 0,
      errors: 0,
      source: bucketMs === DAY_MS ? 'daily_summary' : 'hourly_summary',
    }
    current.count += safeNumber(item.count)
    current.bytes += safeNumber(item.bytes)
    current.errors += safeNumber(item.errors)
    groups.set(start, current)
  }
  return [...groups.values()]
    .sort((a, b) => a.started_at.localeCompare(b.started_at))
    .map((row) => ({ ...row, mb: toMb(row.bytes) }))
}

function aggregateRows(minutes) {
  const rows = new Map()

  for (const minute of minutes) {
    mergeRows(rows, minute.rows || [])
  }

  return serializeRows(rows)
}

function summarizeMinutes(minutes = []) {
  return minutes.reduce(
    (result, minute) => {
      result.count += safeNumber(minute.count)
      result.bytes += safeNumber(minute.bytes)
      result.errors += safeNumber(minute.errors)
      return result
    },
    { count: 0, bytes: 0, errors: 0 }
  )
}

function summarizeDependency(minutes = [], dependency) {
  const expected = String(dependency || '').toUpperCase()

  return minutes.reduce(
    (result, minute) => {
      for (const row of minute.rows || []) {
        if (
          String(row.dependency || '').toUpperCase() !==
          expected
        ) {
          continue
        }

        result.count += safeNumber(row.count)
        result.bytes += safeNumber(row.bytes)
        result.errors += safeNumber(row.errors)
      }

      return result
    },
    { count: 0, bytes: 0, errors: 0 }
  )
}

function recentProviderMinutes(source, now = Date.now()) {
  const cutoff = now - PROVIDER_WINDOW_MS

  return (source.recent_minutes || []).filter(
    (minute) =>
      safeNumber(minute.started_at) >= cutoff &&
      safeNumber(minute.started_at) < now
  )
}

function packUsageRows(rows) {
  if (!Array.isArray(rows) || rows.length < 4) return rows

  const fields = [...new Set(
    rows.flatMap((row) => Object.keys(row || {}))
  )]

  return {
    format: 'columns-v1',
    fields,
    values: rows.map((row) =>
      fields.map((field) => row?.[field] ?? null)
    ),
  }
}

function unpackUsageRows(value) {
  if (Array.isArray(value)) return value

  if (
    value?.format !== 'columns-v1' ||
    !Array.isArray(value.fields) ||
    !Array.isArray(value.values)
  ) {
    return value
  }

  return value.values.map((values) =>
    Object.fromEntries(
      value.fields.map((field, index) => [
        field,
        values[index] ?? null,
      ])
    )
  )
}

function packUsageSnapshotPayload(payload) {
  return {
    ...payload,
    version: 4,
    resource_cost_attribution:
      packStoredResourceCostAttribution(
        payload.resource_cost_attribution
      ),
    page_requests: {
      ...payload.page_requests,
      pages: packUsageRows(payload.page_requests?.pages),
      routes: packUsageRows(payload.page_requests?.routes),
    },
    passive_request_monitor: {
      ...payload.passive_request_monitor,
      rows: packUsageRows(payload.passive_request_monitor?.rows),
    },
  }
}

function unpackUsageSnapshotPayload(payload) {
  if (!payload || typeof payload !== 'object') return payload

  return {
    ...payload,
    resource_cost_attribution:
      unpackStoredResourceCostAttribution(
        payload.resource_cost_attribution
      ),
    page_requests: {
      ...payload.page_requests,
      pages: unpackUsageRows(payload.page_requests?.pages),
      routes: unpackUsageRows(payload.page_requests?.routes),
    },
    passive_request_monitor: {
      ...payload.passive_request_monitor,
      rows: unpackUsageRows(payload.passive_request_monitor?.rows),
    },
  }
}


function buildStoredMemoryEvidence(from, to) {
  try {
    const evidence = getRuntimeMemoryEvidenceSnapshot({ limit: 8 })
    const growth = getRuntimeMemoryGrowthSnapshot({ limit: 1 })

    const contexts = evidence.history
      .filter(row =>
        Number.isFinite(row.time_ms) &&
        row.time_ms >= from &&
        row.time_ms < to
      )
      .map(row => ({
        captured_at: row.captured_at,
        pid: row.pid,
        sequence: row.sequence,
        reason: row.reason,
        pressure: row.pressure,
        process: row.process,
        container: row.container,
        inspectables_registered: row.inspectables_registered,
        inspectables: row.inspectables.slice(0, 12),
        running_job_count: row.tracked_jobs?.running_count ?? null,
        active_request_count: row.requests?.active_count ?? null,
      }))

    const incident = growth.latest_incident
    const time = incident?.sample?.time_ms

    const latestGrowth =
      Number.isFinite(time) && time >= from && time < to
        ? incident
        : null

    return {
      version: 1,
      status: contexts.length || latestGrowth
        ? 'observed'
        : 'no_retained_evidence',
      source: 'bounded_runtime_memory_evidence',
      evidence_semantics: 'correlation_not_cause_proof',
      coverage: 'retained_contexts_only',
      contexts,
      latest_growth_incident: latestGrowth,
    }
  } catch {
    return {
      version: 1,
      status: 'unavailable',
      contexts: [],
      latest_growth_incident: null,
    }
  }
}


function buildSnapshot(now = Date.now()) {
  const windowEnd = alignedWindowEnd(now)
  const windowStart = windowEnd - SNAPSHOT_MS

  const source = getSystemUsageSnapshot({
    completedMinutesOnly: true,
    from: windowStart,
    to: windowEnd,
  })

  const minutes = (source.recent_minutes || []).filter(
    (minute) =>
      safeNumber(minute.started_at) >= windowStart &&
      safeNumber(minute.started_at) < windowEnd
  )

  const totals = summarizeMinutes(minutes)
  const errorEvidence =
    getHistoricalErrorEvidence({
      from: windowStart,
      to: windowEnd,
    })
      .slice(
        0,
        MAX_ERROR_EVIDENCE_ROWS
      )
  const errorEvidenceTotal =
    errorEvidence.reduce(
      (sum, item) =>
        sum +
        safeNumber(item.count),
      0
    )

  return {
    source,
    windowStart,
    windowEnd,
    totals,
    payload: {
      version: 3,
      interval_minutes: 15,
      available_minutes: minutes.length,
      detail_limit: MAX_DETAIL_ROWS,
      error_evidence_limit:
        MAX_ERROR_EVIDENCE_ROWS,
      error_evidence_total:
        errorEvidenceTotal,
            error_evidence:
        errorEvidence,
      page_requests: (() => {
        const data = getPageRequestSnapshot(15, { from: windowStart, to: windowEnd })
        return {
          ...data,
          persistence: 'stored_15_minute_snapshot',
          pages: data.pages.slice(0, 20),
          routes: data.routes.slice(0, 40),
        }
      })(),
      passive_request_monitor: {
        ...getPassiveRequestSnapshot({
          minutes: 15,
          from: windowStart,
          to: windowEnd,
          limit: 40,
        }),
        persistence: 'stored_15_minute_snapshot',
      },
      resource_optimization: getResourceOptimizationEvidenceSnapshot({
        now,
        from: windowStart,
        to: windowEnd,
        limit: 10,
      }),
      telegram_promotion_scheduler: getPromotionSchedulerDiagnosticWindow(windowStart, windowEnd),
      runtime_memory_evidence: buildStoredMemoryEvidence(
  windowStart,
  windowEnd
),
monitor: source.monitor,
      top_rows: aggregateRows(minutes),
      summary_rows: summarizeUsageMinutes(minutes).rows,
      resource_cost_attribution: buildResourceCostWindowAttribution(minutes),
      provider_reconciliation:
        compactProviderStateForSnapshot(),
    },
  }
}

function projectRefFromUrl() {
  const explicit = String(
    process.env.SUPABASE_PROJECT_REF || ''
  ).trim()

  if (explicit) return explicit

  try {
    const url = new URL(String(process.env.SUPABASE_URL || ''))
    const host = url.hostname.toLowerCase()

    if (!host.endsWith('.supabase.co')) return ''

    return host.slice(0, -'.supabase.co'.length)
  } catch {
    return ''
  }
}

async function fetchJson(url, token) {
  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(),
    PROVIDER_TIMEOUT_MS
  )

  timeout.unref?.()

  try {
    providerState.poll_requests += 1

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    })

    const data = await response.json().catch(() => null)

    if (!response.ok) {
      throw new Error(
        `Provider request failed with HTTP ${response.status}.`
      )
    }

    return data
  } catch (error) {
    providerState.poll_errors += 1
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

async function fetchCloudflareGraphql(
  token,
  query,
  variables
) {
  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(),
    PROVIDER_TIMEOUT_MS
  )

  timeout.unref?.()

  try {
    providerState.poll_requests += 1

    const response = await fetch(
      'https://api.cloudflare.com/client/v4/graphql',
      {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query,
          variables,
        }),
      }
    )

    const payload =
      await response.json().catch(() => null)

    if (!response.ok) {
      throw new Error(
        `Cloudflare GraphQL failed with HTTP ${response.status}.`
      )
    }

    if (
      !payload ||
      !payload.data ||
      (
        Array.isArray(payload.errors) &&
        payload.errors.length > 0
      )
    ) {
      const message =
        Array.isArray(payload?.errors) &&
        payload.errors.length > 0
          ? payload.errors
              .map((item) => item?.message)
              .filter(Boolean)
              .join('; ')
          : 'Cloudflare GraphQL returned no data.'

      throw new Error(message)
    }

    return payload.data
  } catch (error) {
    providerState.poll_errors += 1
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

function bytesMultiplier(unit) {
  const normalized = String(unit || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')

  if (
    normalized === 'b' ||
    normalized === 'byte' ||
    normalized === 'bytes'
  ) {
    return 1
  }

  if (normalized === 'kb') return 1000
  if (normalized === 'kib') return 1024
  if (normalized === 'mb') return 1000 ** 2
  if (normalized === 'mib') return 1024 ** 2
  if (normalized === 'gb') return 1000 ** 3
  if (normalized === 'gib') return 1024 ** 3
  if (normalized === 'tb') return 1000 ** 4
  if (normalized === 'tib') return 1024 ** 4

  return null
}

function parseRenderBandwidth(data) {
  if (!Array.isArray(data)) {
    return {
      comparable: false,
      series_count: 0,
      provider_bytes: null,
      units: [],
    }
  }

  let totalBytes = 0
  let comparableSeries = 0
  const units = new Set()

  for (const series of data) {
    const unit = String(series?.unit || '').trim()
    const multiplier = bytesMultiplier(unit)

    if (unit) units.add(unit)
    if (!multiplier || !Array.isArray(series?.values)) {
      continue
    }

    const nativeTotal = series.values.reduce(
      (sum, point) => sum + safeNumber(point?.value),
      0
    )

    totalBytes += nativeTotal * multiplier
    comparableSeries += 1
  }

  return {
    comparable: comparableSeries > 0,
    series_count: data.length,
    comparable_series: comparableSeries,
    provider_bytes:
      comparableSeries > 0
        ? Math.round(totalBytes)
        : null,
    units: [...units].slice(0, 10),
  }
}

function parseRenderBandwidthSources(data) {
  const rows = Array.isArray(data?.data)
    ? data.data
    : []

  const raw = {
    total: 0,
    http: 0,
    websocket: 0,
    nat: 0,
    privatelink: 0,
  }

  for (const row of rows) {
    const source = String(
      row?.labels?.trafficSource || ''
    )
      .trim()
      .toLowerCase()

    if (!Object.prototype.hasOwnProperty.call(raw, source)) {
      continue
    }

    raw[source] += (Array.isArray(row?.values)
      ? row.values
      : []
    ).reduce(
      (sum, point) =>
        sum + safeNumber(point?.value),
      0
    )
  }

  const categoryRawTotal =
    raw.http +
    raw.websocket +
    raw.nat +
    raw.privatelink

  return {
    available:
      rows.length > 0 &&
      categoryRawTotal > 0,
    series_count: rows.length,
    raw,
    category_raw_total: categoryRawTotal,
  }
}

function renderBillingBreakdown(
  providerBytes,
  sources
) {
  const officialTotal =
    Number.isFinite(providerBytes)
      ? Math.max(0, providerBytes)
      : null

  if (
    officialTotal === null ||
    !sources?.available ||
    safeNumber(sources.category_raw_total) <= 0
  ) {
    return null
  }

  const rawTotal =
    safeNumber(sources.category_raw_total)

  const scale =
    officialTotal > 0
      ? officialTotal / rawTotal
      : 0

  const httpBytes = Math.round(
    safeNumber(sources.raw?.http) * scale
  )
  const websocketBytes = Math.round(
    safeNumber(sources.raw?.websocket) * scale
  )
  const serviceBytes = Math.round(
    safeNumber(sources.raw?.nat) * scale
  )
  const privateLinkBytes = Math.round(
    safeNumber(sources.raw?.privatelink) * scale
  )

  const attributedBytes =
    httpBytes +
    websocketBytes +
    serviceBytes +
    privateLinkBytes

  const unattributedBytes = Math.max(
    0,
    Math.round(
      officialTotal - attributedBytes
    )
  )

  return {
    source: 'render_provider',
    measured_window: 'provider_hourly',
    total_bytes: Math.round(officialTotal),
    total_mb: toMb(officialTotal),
    http_response_bytes: httpBytes,
    http_response_mb: toMb(httpBytes),
    websocket_response_bytes:
      websocketBytes,
    websocket_response_mb:
      toMb(websocketBytes),
    service_initiated_bytes:
      serviceBytes,
    service_initiated_mb:
      toMb(serviceBytes),
    private_link_bytes:
      privateLinkBytes,
    private_link_mb:
      toMb(privateLinkBytes),
    unattributed_bytes:
      unattributedBytes,
    unattributed_mb:
      toMb(unattributedBytes),
    source_series_count:
      sources.series_count,
  }
}

function parseSupabaseUsageCounts(data) {
  const rows = Array.isArray(data?.result)
    ? data.result
    : []

  const latest = rows.at(-1) || null

  if (!latest) {
    return {
      available: false,
      rows: 0,
      timestamp: null,
      total_requests: null,
      breakdown: null,
    }
  }

  const breakdown = {
    auth: safeNumber(latest.total_auth_requests),
    realtime: safeNumber(latest.total_realtime_requests),
    rest: safeNumber(latest.total_rest_requests),
    storage: safeNumber(latest.total_storage_requests),
  }

  return {
    available: true,
    rows: rows.length,
    timestamp: latest.timestamp || null,
    total_requests:
      breakdown.auth +
      breakdown.realtime +
      breakdown.rest +
      breakdown.storage,
    breakdown,
  }
}

function renderMetricLabel(series, field) {
  const labels = series?.labels
  const target = String(field).toLowerCase()

  if (Array.isArray(labels)) {
    const match = labels.find(
      (item) => String(item?.field || '').toLowerCase() === target
    )
    return String(match?.value || '').trim()
  }

  if (labels && typeof labels === 'object') {
    const key = Object.keys(labels).find(
      (item) => item.toLowerCase() === target
    )
    return key ? String(labels[key] || '').trim() : ''
  }

  return ''
}

function renderMetricService(series, serviceIds) {
  const serviceId =
    renderMetricLabel(series, 'service') ||
    renderMetricLabel(series, 'resource') ||
    renderMetricLabel(series, 'serviceId') ||
    String(series?.serviceId || '').trim()

  if (serviceIds.includes(serviceId)) return serviceId
  return serviceIds.length === 1 && !serviceId ? serviceIds[0] : ''
}

function renderMetricHour(point, now) {
  const raw = point?.timestamp
  const numeric = Number(raw)
  const timestamp =
    raw !== null && raw !== undefined && String(raw).trim() !== '' &&
    Number.isFinite(numeric)
      ? numeric < 1e11 ? numeric * 1000 : numeric
      : Date.parse(String(raw || ''))

  if (!Number.isFinite(timestamp) || timestamp > now + HOUR_MS) {
    return null
  }

  const hourStart = Math.floor(timestamp / HOUR_MS) * HOUR_MS - HOUR_MS
  return hourStart >= now - 7 * DAY_MS && hourStart >= 0 &&
    hourStart + HOUR_MS <= now
    ? hourStart
    : null
}

function renderBandwidthSourceSeries(payload) {
  if (Array.isArray(payload)) return payload
  return Array.isArray(payload?.data) ? payload.data : []
}

function collectRenderHourly(data, sourcesData, serviceIds, now) {
  const rows = new Map()
  const sourceRows = renderBandwidthSourceSeries(sourcesData)
  const sourceTotals = new Map()

  for (const series of Array.isArray(data) ? data : []) {
    const serviceId = renderMetricService(series, serviceIds)
    const multiplier = bytesMultiplier(series?.unit)
    if (!serviceId || !multiplier || !Array.isArray(series?.values)) continue

    for (const point of series.values) {
      const hourStart = renderMetricHour(point, now)
      const value = Number(point?.value)
      if (
        hourStart === null ||
        point?.value === null ||
        point?.value === undefined ||
        !Number.isFinite(value) ||
        value < 0
      ) continue

      const key = `${serviceId}:${hourStart}`
      const row = rows.get(key) || {
        service_id: serviceId,
        hour_start: new Date(hourStart).toISOString(),
        total_bytes: 0,
        http_response_bytes: null,
        websocket_response_bytes: null,
        service_initiated_bytes: null,
        private_link_bytes: null,
        breakdown_available: false,
      }

      row.total_bytes += value * multiplier
      rows.set(key, row)
    }
  }

  const categories = ['http', 'websocket', 'nat', 'privatelink']

  for (const series of sourceRows) {
    const serviceId = renderMetricService(series, serviceIds)
    const category = (
      renderMetricLabel(series, 'trafficSource') ||
      String(series?.trafficSource || '')
    ).trim().toLowerCase()
    if (!serviceId || !categories.includes(category)) continue

    const multiplier = bytesMultiplier(series?.unit) || 1
    for (const point of Array.isArray(series?.values) ? series.values : []) {
      const hourStart = renderMetricHour(point, now)
      const value = Number(point?.value)
      if (
        hourStart === null ||
        point?.value === null ||
        point?.value === undefined ||
        !Number.isFinite(value) ||
        value < 0
      ) continue

      const key = `${serviceId}:${hourStart}`
      if (!rows.has(key)) continue
      const current = sourceTotals.get(key) || {
        http: 0,
        websocket: 0,
        nat: 0,
        privatelink: 0,
      }
      current[category] += value * multiplier
      sourceTotals.set(key, current)
    }
  }

  for (const [key, row] of rows) {
    row.total_bytes = Math.round(row.total_bytes)
    const totals = sourceTotals.get(key)
    if (!totals) continue

    const sum = categories.reduce(
      (total, category) => total + totals[category],
      0
    )
    if (row.total_bytes > 0 && !(sum > 0)) continue

    if (row.total_bytes === 0) {
      row.http_response_bytes = 0
      row.websocket_response_bytes = 0
      row.service_initiated_bytes = 0
      row.private_link_bytes = 0
      row.breakdown_available = true
      continue
    }

    const amounts = categories.map(
      (category) => Math.floor(row.total_bytes * totals[category] / sum)
    )
    const remainder = row.total_bytes - amounts.reduce((a, b) => a + b, 0)
    const largestIndex = categories.reduce(
      (best, category, index) =>
        totals[category] > totals[categories[best]] ? index : best,
      0
    )
    amounts[largestIndex] += remainder

    row.http_response_bytes = amounts[0]
    row.websocket_response_bytes = amounts[1]
    row.service_initiated_bytes = amounts[2]
    row.private_link_bytes = amounts[3]
    row.breakdown_available = true
  }

  return [...rows.values()].sort(
    (a, b) => a.hour_start.localeCompare(b.hour_start)
  )
}

async function saveRenderHourly(rows) {
  if (!rows.length) return { saved: 0, status: 'no_data' }

  const complete = rows.filter((row) => row.breakdown_available)
  const incomplete = rows.filter((row) => !row.breakdown_available)

  for (let index = 0; index < complete.length; index += 100) {
    const { error } = await supabase
      .from('render_bandwidth_hourly')
      .upsert(complete.slice(index, index + 100), {
        onConflict: 'service_id,hour_start',
      })
    if (error) throw error
  }

  for (let index = 0; index < incomplete.length; index += 100) {
    const { error } = await supabase
      .from('render_bandwidth_hourly')
      .upsert(incomplete.slice(index, index + 100), {
        onConflict: 'service_id,hour_start',
        ignoreDuplicates: true,
      })
    if (error) throw error
  }

  return { saved: rows.length, status: 'ok' }
}

async function syncRenderProviderObservedImpl(now) {
  const apiKey = String(
    process.env.RENDER_API_KEY ||
      process.env.SYSTEM_RENDER_API_KEY ||
      ''
  ).trim()

  const configuredIds = String(process.env.RENDER_SERVICE_IDS || '')
    .split(/[\s,;]+/)
    .map((value) => value.trim())
    .filter((value) => /^srv-[a-z0-9-]+$/i.test(value))

  const serviceIds = [...new Set([
    process.env.RENDER_SERVICE_ID,
    process.env.SYSTEM_RENDER_SERVICE_ID,
    ...configuredIds,
  ].map((value) => String(value || '').trim())
    .filter((value) => /^srv-[a-z0-9-]+$/i.test(value)))].slice(0, 20)

  if (!apiKey || !serviceIds.length) {
    providerState.render = {
      status: 'not_configured',
      checked_at: new Date(now).toISOString(),
      missing: [
        !apiKey ? 'RENDER_API_KEY' : null,
        !serviceIds.length ? 'RENDER_SERVICE_ID_OR_RENDER_SERVICE_IDS' : null,
      ].filter(Boolean),
    }
    return
  }

  const serviceKey = serviceIds.join(',')
  const fullBackfill = serviceKey !== lastRenderBackfillServiceKey ||
    now - lastRenderFullBackfillAt >= DAY_MS
  const backfillWindow = fullBackfill
    ? 7 * DAY_MS - 5 * MINUTE_MS
    : 6 * HOUR_MS
  const start = new Date(now - backfillWindow).toISOString()
  const end = new Date(now).toISOString()
  const query = new URLSearchParams({ startTime: start, endTime: end })
  for (const serviceId of serviceIds) query.append('resource', serviceId)

  try {
    let bandwidthSourcesFetchError = null
    let breakdownFallbackAttempted = false
    const fetchBandwidthSources = async () => {
      const sourceParams = new URLSearchParams({ startTime: start, endTime: end })
      for (const serviceId of serviceIds) sourceParams.append(renderBreakdownQueryParam, serviceId)
      try {
        return await fetchJson(`https://api.render.com/v1/metrics/bandwidth-sources?${sourceParams}`, apiKey)
      } catch (error) {
        if (renderBreakdownQueryParam !== 'resource' || !/HTTP 400\b/.test(String(error?.message || ''))) throw error
        breakdownFallbackAttempted = true
        const legacyParams = new URLSearchParams({ startTime: start, endTime: end })
        for (const serviceId of serviceIds) legacyParams.append('service', serviceId)
        const result = await fetchJson(`https://api.render.com/v1/metrics/bandwidth-sources?${legacyParams}`, apiKey)
        renderBreakdownQueryParam = 'service'
        return result
      }
    }
    const [bandwidthData, bandwidthSourcesData] = await Promise.all([
      fetchJson(`https://api.render.com/v1/metrics/bandwidth?${query}`, apiKey),
      fetchBandwidthSources().catch((error) => {
        bandwidthSourcesFetchError = String(error?.message || error).slice(0, 200)
        return null
      }),
    ])

    if (!Array.isArray(bandwidthData)) {
      throw new Error('Render returned an invalid bandwidth response.')
    }

    const hourlyRows = collectRenderHourly(
      bandwidthData,
      bandwidthSourcesData,
      serviceIds,
      now
    )
    const sourceSeries = renderBandwidthSourceSeries(bandwidthSourcesData)
    const sourceResponseValid = Array.isArray(bandwidthSourcesData) ||
      Array.isArray(bandwidthSourcesData?.data)
    const syncDiagnostics = {
      requested_service_ids: serviceIds,
      bandwidth_series_received: bandwidthData.length,
      unmatched_service_series: bandwidthData.filter(s => !renderMetricService(s, serviceIds)).length,
      unsupported_unit_series: bandwidthData.filter(s => !bytesMultiplier(s?.unit)).length,
      missing_values_series: bandwidthData.filter(s => !Array.isArray(s?.values)).length,
      ignored_points: bandwidthData.reduce((n, s) => n + (Array.isArray(s?.values) ? s.values : []).filter(p => renderMetricHour(p, now) === null || p?.value == null || !Number.isFinite(Number(p.value)) || Number(p.value) < 0).length, 0),
      hourly_rows_after_parse: hourlyRows.length,
      breakdown_series_received: sourceSeries.length,
      breakdown_endpoint_available: sourceResponseValid,
      breakdown_fetch_error: bandwidthSourcesFetchError,
      breakdown_query_parameter: renderBreakdownQueryParam,
      breakdown_fallback_attempted: breakdownFallbackAttempted,
      breakdown_response_shape: Array.isArray(bandwidthSourcesData) ? 'array' : Array.isArray(bandwidthSourcesData?.data) ? 'data_array' : bandwidthSourcesData == null ? 'no_response' : 'unexpected_shape',
      breakdown_unmatched_service_series: sourceSeries.filter(s => !renderMetricService(s, serviceIds)).length,
      breakdown_unrecognized_traffic_source_series: sourceSeries.filter(s => !['http', 'websocket', 'nat', 'privatelink', 'total'].includes((renderMetricLabel(s, 'trafficSource') || String(s?.trafficSource || '')).trim().toLowerCase())).length,
      breakdown_invalid_points: sourceSeries.reduce((n, s) => n + (Array.isArray(s?.values) ? s.values : []).filter(p => renderMetricHour(p, now) === null || p?.value == null || !Number.isFinite(Number(p.value)) || Number(p.value) < 0).length, 0),
      hours_without_breakdown: hourlyRows.filter(r => !r.breakdown_available).length,
    }

    const displayServiceId = serviceIds[0]
    const displayRow = hourlyRows
      .filter((row) => row.service_id === displayServiceId)
      .at(-1) || null

    const sources = displayRow?.breakdown_available
      ? {
          available: true,
          series_count: sourceSeries.length,
          category_raw_total: displayRow.total_bytes || 1,
          raw: {
            http: displayRow.http_response_bytes,
            websocket: displayRow.websocket_response_bytes,
            nat: displayRow.service_initiated_bytes,
            privatelink: displayRow.private_link_bytes,
          },
        }
      : null

    const parsed = parseRenderBandwidth(bandwidthData)
    const displayStart = displayRow?.hour_start || start
    const displayEnd = displayRow
      ? new Date(Date.parse(displayStart) + HOUR_MS).toISOString()
      : end
    const stale = Boolean(displayRow) &&
      Date.parse(displayEnd) < now - 4 * HOUR_MS

    providerState.render = {
      status: displayRow
        ? stale ? 'stale' : 'ok'
        : bandwidthData.length === 0 || parsed.comparable
          ? 'no_recent_data'
          : 'unsupported_unit',
      checked_at: new Date(now).toISOString(),
      window_start: displayStart,
      window_end: displayEnd,
      service_id: displayServiceId,
      service_ids: serviceIds,
      ...parsed,
      provider_bytes: displayRow?.total_bytes ?? null,
      sync_diagnostics: syncDiagnostics,
      comparable: Boolean(displayRow) && !stale,
      traffic_sources_available: Boolean(sources),
      traffic_source_series_count: sources?.series_count || 0,
      billing_breakdown: renderBillingBreakdown(
        displayRow?.total_bytes ?? null,
        sources
      ),
      history_window_start: start,
      history_window_end: end,
    }

    try {
      const saved = await saveRenderHourly(hourlyRows)
      providerState.render.hourly_history = {
        ...saved,
        full_backfill: fullBackfill,
        row_count: hourlyRows.length,
        source_breakdown_available: sourceResponseValid,
      }
      if (fullBackfill) {
        lastRenderFullBackfillAt = now
        lastRenderBackfillServiceKey = serviceKey
      }
    } catch (error) {
      providerState.render.hourly_history = {
        saved: 0,
        status: 'error',
        error: String(error?.message || error).slice(0, 200),
      }
      console.error('RENDER_BANDWIDTH_HOURLY_SAVE_ERROR:', error?.message || error)
    }
  } catch (error) {
    providerState.render = {
      status: 'error',
      checked_at: new Date(now).toISOString(),
      window_start: start,
      window_end: end,
      service_ids: serviceIds,
      error: String(error?.message || 'Render provider sync failed.').slice(0, 300),
    }
  }
}

const R2_CLASS_A_ACTIONS = new Set([
  'listbuckets',
  'putbucket',
  'listobjects',
  'putobject',
  'copyobject',
  'completemultipartupload',
  'createmultipartupload',
  'lifecyclestoragetiertransition',
  'listmultipartuploads',
  'uploadpart',
  'uploadpartcopy',
  'listparts',
  'putbucketencryption',
  'putbucketcors',
  'putbucketlifecycleconfiguration',
])

const R2_CLASS_B_ACTIONS = new Set([
  'headbucket',
  'headobject',
  'getobject',
  'usagesummary',
  'getbucketencryption',
  'getbucketlocation',
  'getbucketcors',
  'getbucketlifecycleconfiguration',
])

const R2_FREE_ACTIONS = new Set([
  'deleteobject',
  'deletebucket',
  'abortmultipartupload',
])

function normalizeR2Action(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function r2ActionClass(action) {
  const key = normalizeR2Action(action)

  if (R2_CLASS_A_ACTIONS.has(key)) {
    return 'class_a'
  }

  if (R2_CLASS_B_ACTIONS.has(key)) {
    return 'class_b'
  }

  if (R2_FREE_ACTIONS.has(key)) {
    return 'free'
  }

  return 'unclassified'
}

function cloudflareR2Config() {
  return {
    accountId: String(
      process.env.CLOUDFLARE_ACCOUNT_ID ||
        process.env.SYSTEM_CLOUDFLARE_ACCOUNT_ID ||
        process.env.R2_ACCOUNT_ID ||
        ''
    ).trim(),
    apiToken: String(
      process.env.CLOUDFLARE_API_TOKEN ||
        process.env.SYSTEM_CLOUDFLARE_API_TOKEN ||
        ''
    ).trim(),
    bucketName: String(
      process.env.CLOUDFLARE_R2_BUCKET ||
        process.env.R2_BUCKET_NAME ||
        ''
    ).trim(),
  }
}

function billingMonthStart(now) {
  const date = new Date(now)

  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      1
    )
  ).toISOString()
}

function r2MetricPart(value) {
  const source =
    value && typeof value === 'object'
      ? value
      : {}

  return {
    payload_bytes:
      safeNumber(
        source.payloadSize ??
          source.payload_size
      ),
    metadata_bytes:
      safeNumber(
        source.metadataSize ??
          source.metadata_size
      ),
    objects:
      safeNumber(source.objects),
  }
}

function combineR2MetricParts(...parts) {
  return parts.reduce(
    (result, part) => {
      result.payload_bytes +=
        safeNumber(part?.payload_bytes)
      result.metadata_bytes +=
        safeNumber(part?.metadata_bytes)
      result.objects +=
        safeNumber(part?.objects)
      return result
    },
    {
      payload_bytes: 0,
      metadata_bytes: 0,
      objects: 0,
    }
  )
}

function parseCloudflareR2Storage(payload) {
  const result =
    payload?.result &&
    typeof payload.result === 'object'
      ? payload.result
      : null

  if (!result) return null

  const standardSource =
    result.standard || {}

  const infrequentSource =
    result.infrequentAccess ||
    result.infrequent_access ||
    {}

  const standardPublished =
    r2MetricPart(standardSource.published)

  const standardUploaded =
    r2MetricPart(standardSource.uploaded)

  const infrequentPublished =
    r2MetricPart(infrequentSource.published)

  const infrequentUploaded =
    r2MetricPart(infrequentSource.uploaded)

  const standard = combineR2MetricParts(
    standardPublished,
    standardUploaded
  )

  const infrequentAccess =
    combineR2MetricParts(
      infrequentPublished,
      infrequentUploaded
    )

  const total = combineR2MetricParts(
    standard,
    infrequentAccess
  )

  return {
    scope: 'account',
    standard: {
      published: standardPublished,
      uploaded: standardUploaded,
      ...standard,
      total_bytes:
        standard.payload_bytes +
        standard.metadata_bytes,
      total_mb: toMb(
        standard.payload_bytes +
        standard.metadata_bytes
      ),
    },
    infrequent_access: {
      published: infrequentPublished,
      uploaded: infrequentUploaded,
      ...infrequentAccess,
      total_bytes:
        infrequentAccess.payload_bytes +
        infrequentAccess.metadata_bytes,
      total_mb: toMb(
        infrequentAccess.payload_bytes +
        infrequentAccess.metadata_bytes
      ),
    },
    total: {
      ...total,
      total_bytes:
        total.payload_bytes +
        total.metadata_bytes,
      total_mb: toMb(
        total.payload_bytes +
        total.metadata_bytes
      ),
    },
  }
}

function parseCloudflareR2Operations(
  data,
  start,
  end
) {
  const accounts =
    data?.viewer?.accounts

  const groups =
    Array.isArray(accounts) &&
    accounts.length > 0 &&
    Array.isArray(
      accounts[0]?.r2OperationsAdaptiveGroups
    )
      ? accounts[0]
          .r2OperationsAdaptiveGroups
      : []

  const byAction = new Map()
  const byBucket = new Map()

  const totals = {
    requests: 0,
    success_requests: 0,
    user_error_requests: 0,
    internal_error_requests: 0,
    class_a_requests: 0,
    class_b_requests: 0,
    free_requests: 0,
    unclassified_requests: 0,
  }

  for (const group of groups) {
    const dimensions =
      group?.dimensions || {}

    const action = String(
      dimensions.actionType || 'UNKNOWN'
    ).trim() || 'UNKNOWN'

    const bucket = String(
      dimensions.bucketName || 'UNKNOWN'
    ).trim() || 'UNKNOWN'

    const status = String(
      dimensions.actionStatus || ''
    )
      .trim()
      .toLowerCase()

    const requests =
      safeNumber(group?.sum?.requests)

    const operationClass =
      r2ActionClass(action)

    totals.requests += requests

    if (status === 'success') {
      totals.success_requests += requests
    } else if (status === 'usererror') {
      totals.user_error_requests += requests
    } else if (status === 'internalerror') {
      totals.internal_error_requests += requests
    }

    if (operationClass === 'class_a') {
      totals.class_a_requests += requests
    } else if (operationClass === 'class_b') {
      totals.class_b_requests += requests
    } else if (operationClass === 'free') {
      totals.free_requests += requests
    } else {
      totals.unclassified_requests +=
        requests
    }

    const actionCurrent =
      byAction.get(action) || {
        action,
        operation_class: operationClass,
        requests: 0,
        success_requests: 0,
        user_error_requests: 0,
        internal_error_requests: 0,
      }

    actionCurrent.requests += requests

    if (status === 'success') {
      actionCurrent.success_requests +=
        requests
    } else if (status === 'usererror') {
      actionCurrent.user_error_requests +=
        requests
    } else if (status === 'internalerror') {
      actionCurrent.internal_error_requests +=
        requests
    }

    byAction.set(action, actionCurrent)

    const bucketCurrent =
      byBucket.get(bucket) || {
        bucket,
        requests: 0,
      }

    bucketCurrent.requests += requests
    byBucket.set(bucket, bucketCurrent)
  }

  return {
    scope: 'account',
    window_start: start,
    window_end: end,
    groups: groups.length,
    ...totals,
    by_action: [...byAction.values()]
      .sort(
        (a, b) =>
          b.requests - a.requests ||
          a.action.localeCompare(b.action)
      )
      .slice(0, 100),
    by_bucket: [...byBucket.values()]
      .sort(
        (a, b) =>
          b.requests - a.requests ||
          a.bucket.localeCompare(b.bucket)
      )
      .slice(0, 50),
  }
}

function cloudflareR2PricingReference() {
  return {
    source: 'cloudflare_r2_pricing',
    as_of: '2026-08-07',
    egress_to_internet: {
      billable: false,
      usd_per_gb: 0,
    },
    standard: {
      storage_usd_per_gb_month: 0.015,
      class_a_usd_per_million: 4.5,
      class_b_usd_per_million: 0.36,
      retrieval_usd_per_gb: 0,
      free_tier: {
        storage_gb_month: 10,
        class_a_requests: 1000000,
        class_b_requests: 10000000,
      },
    },
    infrequent_access: {
      storage_usd_per_gb_month: 0.01,
      class_a_usd_per_million: 9,
      class_b_usd_per_million: 0.9,
      retrieval_usd_per_gb: 0.01,
      minimum_storage_days: 30,
      free_tier_applies: false,
    },
    note:
      'Rates are reference pricing, not a Cloudflare invoice. Storage billing uses GB-month and operation billing depends on storage class.',
  }
}

async function syncCloudflareR2ProviderObservedImpl(now) {
  const {
    accountId,
    apiToken,
    bucketName,
  } = cloudflareR2Config()

  if (!accountId || !apiToken) {
    providerState.cloudflare_r2 = {
      status: 'not_configured',
      checked_at:
        new Date(now).toISOString(),
      missing: [
        !accountId
          ? 'CLOUDFLARE_ACCOUNT_ID_OR_R2_ACCOUNT_ID'
          : null,
        !apiToken
          ? 'CLOUDFLARE_API_TOKEN'
          : null,
      ].filter(Boolean),
      bucket_name:
        bucketName || null,
      pricing:
        cloudflareR2PricingReference(),
    }
    return
  }

  const start =
    billingMonthStart(now)

  const end =
    new Date(now).toISOString()

  const operationsQuery = `
    query R2Operations(
      $accountTag: string!
      $startDate: Time
      $endDate: Time
    ) {
      viewer {
        accounts(
          filter: {
            accountTag: $accountTag
          }
        ) {
          r2OperationsAdaptiveGroups(
            limit: 10000
            filter: {
              datetime_geq: $startDate
              datetime_leq: $endDate
            }
          ) {
            sum {
              requests
            }
            dimensions {
              actionType
              actionStatus
              bucketName
            }
          }
        }
      }
    }
  `

  const [
    storageResult,
    operationsResult,
  ] = await Promise.allSettled([
    fetchJson(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        accountId
      )}/r2/metrics`,
      String(process.env.CLOUDFLARE_R2_METRICS_TOKEN || '').trim() || apiToken
    ),
    fetchCloudflareGraphql(
      apiToken,
      operationsQuery,
      {
        accountTag: accountId,
        startDate: start,
        endDate: end,
      }
    ),
  ])

  const storage = storageResult.status === 'fulfilled'
    ? parseCloudflareR2StorageStrict(storageResult.value)
    : null

  const operations = operationsResult.status === 'fulfilled' &&
    hasValidCloudflareR2Operations(operationsResult.value)
    ? parseCloudflareR2Operations(operationsResult.value, start, end)
    : null
  const errors = []

  if (storageResult.status === 'rejected') {
    errors.push({
      source: 'storage_metrics',
      message: String(
        storageResult.reason?.message ||
          storageResult.reason ||
          'Cloudflare R2 storage metrics failed.'
      ).slice(0, 300),
    })
  }

  if (
    operationsResult.status === 'rejected'
  ) {
    errors.push({
      source: 'operations_analytics',
      message: String(
        operationsResult.reason?.message ||
          operationsResult.reason ||
          'Cloudflare R2 operations analytics failed.'
      ).slice(0, 300),
    })
  }

  if (storageResult.status === 'fulfilled' && !storage) {
    errors.push({ source: 'storage_metrics', message: 'Invalid or unavailable R2 storage response.' })
  } else if (storage && !storage.complete) {
    errors.push({ source: 'storage_metrics', message: 'R2 storage response is incomplete.' })
  }
  if (operationsResult.status === 'fulfilled' && !operations) {
    errors.push({ source: 'operations_analytics', message: 'Invalid or unavailable R2 operations response.' })
  }
  const successCount = Number(Boolean(storage)) + Number(Boolean(operations))

  providerState.cloudflare_r2 = {
    status: successCount === 2 && storage.complete ? 'ok'
      : successCount > 0 ? 'partial' : 'error',
    checked_at:
      new Date(now).toISOString(),
    account_id: accountId,
    bucket_name:
      bucketName || null,
    scope: 'account',
    storage,
    operations,
    pricing:
      cloudflareR2PricingReference(),
    cost_interpretation: {
      egress_to_internet_billable: false,
      storage_billable: true,
      class_a_billable: true,
      class_b_billable: true,
      retrieval_billable:
        safeNumber(
          storage?.infrequent_access
            ?.total_bytes
        ) > 0,
      exact_invoice_cost_available: false,
      note:
        'Provider metrics show usage drivers. They are not the Cloudflare invoice.',
    },
    errors,
  }
}

async function syncSupabaseProviderObservedImpl(now) {
  const token = String(
    process.env.SUPABASE_MANAGEMENT_TOKEN ||
      process.env.SYSTEM_SUPABASE_MANAGEMENT_TOKEN ||
      ''
  ).trim()

  const projectRef = projectRefFromUrl()

  if (!token || !projectRef) {
    providerState.supabase = {
      status: 'not_configured',
      checked_at: new Date(now).toISOString(),
      missing: [
        !token
          ? 'SUPABASE_MANAGEMENT_TOKEN'
          : null,
        !projectRef
          ? 'SUPABASE_PROJECT_REF'
          : null,
      ].filter(Boolean),
    }
    return
  }

  try {
    const data = await fetchJson(
      `https://api.supabase.com/v1/projects/${encodeURIComponent(
        projectRef
      )}/analytics/endpoints/usage.api-counts`,
      token
    )

    const parsed = parseSupabaseUsageCountsStrict(data)

    providerState.supabase = {
      status: parsed.available ? parsed.complete ? 'ok' : 'partial' : 'empty',
      checked_at: new Date(now).toISOString(),
      project_ref: projectRef,
      provider_period: 'provider_default',
      ...parsed,
    }
  } catch (error) {
    providerState.supabase = {
      status: 'error',
      checked_at: new Date(now).toISOString(),
      project_ref: projectRef,
      error: String(
        error?.message ||
          'Supabase provider sync failed.'
      ).slice(0, 300),
    }
  }
}

function updateReconciliation(source, now) {
  const minutes = recentProviderMinutes(source, now)
  const app = summarizeMinutes(minutes)
  const appSupabase = summarizeDependency(
    minutes,
    'SUPABASE'
  )

  const appR2 = summarizeDependency(
    minutes,
    'CLOUDFLARE_R2'
  )

  const renderProviderBytes =
    Number.isFinite(providerState.render?.provider_bytes)
      ? providerState.render.provider_bytes
      : null
  const providerStart = Date.parse(providerState.render?.window_start || '')
  const providerEnd = Date.parse(providerState.render?.window_end || '')
  const providerMinutes = Number.isFinite(providerStart) &&
    Number.isFinite(providerEnd) && providerEnd > providerStart
    ? (source.recent_minutes || []).filter(
        (minute) => safeNumber(minute.started_at) >= providerStart &&
          safeNumber(minute.started_at) < providerEnd
      )
    : []
  const matchingAppBytes = summarizeMinutes(providerMinutes).bytes
  const renderComparable = renderProviderBytes !== null &&
    Number.isFinite(providerStart) &&
    Number.isFinite(providerEnd) &&
    providerEnd - providerStart === HOUR_MS &&
    providerMinutes.length >= 55 &&
    providerEnd <= now

  providerState.reconciliation = {
    window_minutes: 60,
    available_app_minutes: minutes.length,
    app_attributed: {
      requests: app.count,
      bytes: app.bytes,
      mb: toMb(app.bytes),
      errors: app.errors,
    },
    render: {
      comparable: renderComparable,
      comparable_period: renderComparable,
      provider_window_start: Number.isFinite(providerStart)
        ? new Date(providerStart).toISOString()
        : null,
      provider_window_end: Number.isFinite(providerEnd)
        ? new Date(providerEnd).toISOString()
        : null,
      app_minutes_in_provider_window: providerMinutes.length,
      provider_bytes: renderProviderBytes,
      provider_mb: renderProviderBytes !== null
        ? toMb(renderProviderBytes)
        : null,
      unattributed_bytes_estimate: renderComparable
        ? Math.max(0, renderProviderBytes - matchingAppBytes)
        : null,
      unattributed_mb_estimate: renderComparable
        ? toMb(Math.max(0, renderProviderBytes - matchingAppBytes))
        : null,
    },
    supabase: {
      app_attributed_calls: appSupabase.count,
      app_attributed_bytes: appSupabase.bytes,
      provider_request_count:
        providerState.supabase?.total_requests ??
        null,
      comparable_period: false,
    },
    cloudflare_r2: {
      app_attributed_calls: appR2.count,
      app_attributed_bytes: appR2.bytes,
      app_attributed_mb:
        toMb(appR2.bytes),
      provider_operation_requests:
        providerState.cloudflare_r2
          ?.operations?.requests ?? null,
      provider_storage_bytes:
        providerState.cloudflare_r2
          ?.storage?.total?.total_bytes ??
        null,
      comparable_period: false,
    },
  }
}

async function syncProvidersIfDue(
  source,
  now = Date.now(),
  force = false
) {
  if (providerSyncing) return

  const lastSync = providerState.last_sync_at
    ? new Date(
        providerState.last_sync_at
      ).getTime()
    : 0

  if (
    !force &&
    Number.isFinite(lastSync) &&
    lastSync > 0 &&
    now - lastSync < PROVIDER_SYNC_MS
  ) {
    return
  }

  providerSyncing = true

  try {
    const reconciliationSource =
      typeof source === 'function' ? source() : source

    await Promise.all([
      syncRenderProvider(now),
      syncSupabaseProvider(now),
      syncCloudflareR2Provider(now),
    ])

    providerState.last_sync_at =
      new Date(now).toISOString()

    providerState.next_sync_at =
      new Date(
        now + PROVIDER_SYNC_MS
      ).toISOString()

        updateReconciliation(reconciliationSource, now)
    try {
      await persistResourceCostProviderObservations(providerState, new Date(now))
    } catch (error) {
      console.error('RESOURCE_COST_PROVIDER_SAVE_ERROR:', error?.message || error)
    }
  } finally {
    providerSyncing = false
  }
}

async function runRetentionIfDueObservedImpl(
  now = Date.now(),
  force = false
) {
  const archiveRetentionVerified = false
  if (!archiveRetentionVerified) return
  if (retentionRunning) return

  if (
    !force &&
    lastRetentionAt > 0 &&
    now - lastRetentionAt < RETENTION_RUN_MS
  ) {
    return
  }

  retentionRunning = true

  try {
    await runSystemUsageRetention(now)
    lastRetentionAt = now
  } catch (error) {
    lastRetentionAt =
      now - RETENTION_RUN_MS + RETENTION_RETRY_MS

    console.error(
      'SYSTEM_USAGE_RETENTION_ERROR:',
      error?.message || error
    )
  } finally {
    retentionRunning = false
  }
}

let resourceCostYesterdayCaptureSlot = ''

function maybeCaptureResourceCostYesterday(now) {
  void processSystemUsageSummaryBackfill(now)

  const cambodia = new Date(now + 7 * 60 * 60 * 1000)
  const hour = cambodia.getUTCHours()
  if (hour < 7) return
  const slot = `${cambodia.toISOString().slice(0, 10)}:${hour < 13 ? 'morning' : 'afternoon'}`
  if (resourceCostYesterdayCaptureSlot === slot) return
  resourceCostYesterdayCaptureSlot = slot
  void import('./resourceCostYesterdaySnapshot.service.js')
    .then(({ captureResourceCostYesterdaySnapshot }) =>
      captureResourceCostYesterdaySnapshot(new Date(now))
    )
    .catch((error) => {
      console.error('RESOURCE_COST_DAILY_SNAPSHOT_ERROR:', error?.message || error)
    })
}

async function persistCompletedUsageGroupArchiveObservedImpl(snapshot) {
  const from = new Date(snapshot.windowStart).toISOString()
  const to = new Date(snapshot.windowEnd).toISOString()
  const key = `${from}:${to}`
  if (preservedUsageArchiveWindows.has(key)) return

  const collected = getSystemUsageArchiveMinutes({ from, to })
  if (!Array.isArray(collected?.windows) || !collected.windows.length) {
    if (snapshot.totals.count || snapshot.totals.bytes || snapshot.totals.errors) {
      throw new Error('No completed minute groups were available for this nonempty snapshot.')
    }
    return
  }

  const rows = []
  const totals = { count: 0, bytes: 0, errors: 0 }
  let overflowEvents = 0
  for (const minute of collected.windows) {
    const minuteFrom = Date.parse(minute.from)
    const minuteTo = Date.parse(minute.to)
    if (!Number.isFinite(minuteFrom) || !Number.isFinite(minuteTo) ||
        minuteFrom < snapshot.windowStart || minuteTo > snapshot.windowEnd ||
        minuteTo - minuteFrom !== MINUTE_MS || !Array.isArray(minute.rows)) {
      throw new Error('Invalid minute usage archive window.')
    }
    for (const field of ['count', 'bytes', 'errors']) {
      const value = minute.totals?.[field]
      if (!Number.isSafeInteger(value) || value < 0 ||
          !Number.isSafeInteger(totals[field] + value)) {
        throw new RangeError(`Invalid minute archive counter: ${field}`)
      }
      totals[field] += value
    }
    overflowEvents += Number(minute.coverage?.overflow_events || 0)
    for (const row of minute.rows) {
      rows.push({ ...row, minute_start: minute.from, minute_end: minute.to })
    }
  }

  for (const field of ['count', 'bytes', 'errors']) {
    if (totals[field] !== snapshot.totals[field]) {
      throw new Error(`Minute archive and saved snapshot have different ${field} totals.`)
    }
  }

  const existing = await listSystemUsageArchiveIndex({ from, to, limit: 100 })
  if (!Array.isArray(existing?.rows) || existing.next_offset != null) {
    throw new Error('Unable to inspect all overlapping usage archives.')
  }
  const overlaps = existing.rows.filter((item) =>
    item.source_kind === 'observed_aggregates' &&
    Date.parse(item.window_from) < Date.parse(to) &&
    Date.parse(item.window_to) > Date.parse(from)
  )
  if (overlaps.length) {
    if (overlaps.length !== 1 || Date.parse(overlaps[0].window_from) !== snapshot.windowStart ||
        Date.parse(overlaps[0].window_to) !== snapshot.windowEnd) {
      throw new Error('Conflicting or overlapping usage archive windows exist.')
    }
    const generated = createSystemUsageGroupArchive(rows, { from, to })
    if (overlaps[0].manifest?.sha256 !== generated.manifest.sha256 ||
        overlaps[0].source_rows !== generated.summary.source_rows ||
        overlaps[0].group_count !== generated.summary.group_count) {
      throw new Error('Existing usage archive differs from current verified minute data.')
    }
    preservedUsageArchiveWindows.set(key, true)
    return
  }

  const result = await persistSystemUsageGroupedArchive({
    rows,
    from,
    to,
    sourceKind: 'observed_aggregates',
    coverage: {
      source: 'system_usage_minute_grouped_metrics',
      minute_windows: collected.windows.length,
      requested_minute_windows: collected.coverage?.requested_minute_windows ?? 15,
      grouped_metrics_preserved: collected.coverage?.all_group_dimensions_preserved === true,
      overflow_events: overflowEvents,
      event_level_complete: false,
      snapshot_totals_reconciled: true,
    },
  })
  if (!result?.verified || !result?.entry?.archive_key) {
    throw new Error('Usage archive was not verified after persistence.')
  }
  preservedUsageArchiveWindows.set(key, true)
  while (preservedUsageArchiveWindows.size > 16) {
    preservedUsageArchiveWindows.delete(preservedUsageArchiveWindows.keys().next().value)
  }
}


const archiveRecoveryGate = createSystemUsageArchiveRecoveryGate({
  scan: now => scanRecentSystemUsageArchives({
    now,
    client: supabase,
    listArchives: listSystemUsageArchiveIndex,
    persistArchive: persistCompletedUsageGroupArchive,
    preserved: preservedUsageArchiveWindows,
    retryAfter: archiveRecoveryRetryAfter,
    lookbackMs: ARCHIVE_RECOVERY_LOOKBACK_MS,
    retryMs: ARCHIVE_RECOVERY_RETRY_MS,
    maxAttempts: ARCHIVE_RECOVERY_LIMIT,

    onFailure(snapshot, failure) {
      console.error('SYSTEM_USAGE_GROUP_ARCHIVE_RECOVERY_ERROR:', {
        window_from: new Date(snapshot.windowStart).toISOString(),
        window_to: new Date(snapshot.windowEnd).toISOString(),
        reason: String(failure?.message || failure).slice(0, 240),
        code: String(failure?.cause?.code || failure?.code || 'UNKNOWN').slice(0, 48),
      })
    },
  }),

  onError(failure) {
    console.error('SYSTEM_USAGE_GROUP_ARCHIVE_RECOVERY_SCAN_ERROR:', {
      reason: String(failure?.message || failure).slice(0, 240),
      code: String(failure?.cause?.code || failure?.code || 'UNKNOWN').slice(0, 48),
    })
  },
})

async function recoverRecentSystemUsageArchivesSafely(now) {
  return archiveRecoveryGate.run(now)
}



const tickProtectionHistory = createProtectionHistoryTick(protectionHistory)

async function persistSystemUsageSnapshotObservedImpl() {
  if (writing) return

  writing = true

  try {
    const now = Date.now()
    const windowEnd = alignedWindowEnd(now)
    void tickProtectionHistory(now)

    const initial = {
      totals: summarizeMinutes(
        getSystemUsageSnapshot({
          completedMinutesOnly: true,
          from: windowEnd - SNAPSHOT_MS,
          to: windowEnd,
        }).recent_minutes
      ),
    }

    await syncProvidersIfDue(
      () => getSystemUsageSnapshot({
        completedMinutesOnly: true,
      }),
      now
    )

    try {
      await flushResourceCostUploadAudit()
       } catch (error) {
      console.error('RESOURCE_COST_UPLOAD_AUDIT_SAVE_ERROR:', error?.message || error)
    }
    maybeCaptureResourceCostYesterday(now)

    if (
      initial.totals.count === 0 &&
      initial.totals.bytes === 0 &&
      initial.totals.errors === 0
    ) {
      
    await recoverRecentSystemUsageArchivesSafely(now)
    await runRetentionIfDue(now)
      return
    }

    const snapshot = buildSnapshot(now)

    if (
      snapshot.windowEnd <=
      snapshot.windowStart
    ) {
      return
    }

    const { error } = await supabase
      .from('system_usage_snapshots')
      .upsert(
        {
          window_start: new Date(
            snapshot.windowStart
          ).toISOString(),
          window_end: new Date(
            snapshot.windowEnd
          ).toISOString(),
          request_count:
            snapshot.totals.count,
          bytes: snapshot.totals.bytes,
          errors: snapshot.totals.errors,
          payload: packUsageSnapshotPayload(snapshot.payload),
        },
        {
          onConflict:
            'window_start,window_end',
        }
      )


    if (error) throw error

    try {
      await materializeCompletedUsageHour({
        client: supabase,
        windowEnd,
        buildRollups: groupSourceRows,
      })
    } catch (error) {
      console.error(
        'SYSTEM_USAGE_HOURLY_ROLLUP_ERROR:',
        error?.message || error
      )
    }

    try {
      await persistCompletedUsageGroupArchive(snapshot)
    } catch (archiveError) {
      archiveRecoveryGate.markPending()
      console.error('SYSTEM_USAGE_GROUP_ARCHIVE_ERROR:', {
        window_from: new Date(snapshot.windowStart).toISOString(),
        window_to: new Date(snapshot.windowEnd).toISOString(),
        reason: String(archiveError?.message || archiveError).slice(0, 240),
        code: String(archiveError?.cause?.code || archiveError?.code || 'UNKNOWN').slice(0, 48),
      })
    }


    await recoverRecentSystemUsageArchivesSafely(now)
    await runRetentionIfDue(now)
  } catch (error) {
    console.error(
      'SYSTEM_USAGE_SNAPSHOT_ERROR:',
      error?.message || error
    )
  } finally {
    writing = false
  }
}

async function loadStoredHistory(
  fromIso,
  toIso
) {
  const rows = []

  for (
    let offset = 0;
    ;
    offset += HISTORY_PAGE_SIZE
  ) {
    const { data, error } = await supabase
      .from('system_usage_snapshots')
      .select(
        'window_start,window_end,request_count,bytes,errors,payload'
      )
      .gt('window_end', fromIso)
      .lt('window_start', toIso)
      .order(
        'window_start',
        { ascending: true }
      )
      .range(
        offset,
        offset + HISTORY_PAGE_SIZE - 1
      )

    if (error) throw error

    const page = Array.isArray(data)
      ? data
      : []

        rows.push(
      ...page.map((row) => ({
        ...row,
        payload: unpackUsageSnapshotPayload(row.payload),
      }))
    )

    if (
      page.length < HISTORY_PAGE_SIZE ||
      rows.length >= 4000
    ) {
      break
    }
  }

  return rows
}

function historyRowToSeries(row) {
  return {
    started_at: row.window_start,
    ended_at: row.window_end,
    count: safeNumber(
      row.request_count
    ),
    bytes: safeNumber(row.bytes),
    mb: toMb(row.bytes),
    errors: safeNumber(row.errors),
    source: row.source || 'stored',
  }
}

function floorHour(ms) {
  return Math.floor(ms / HOUR_MS) * HOUR_MS
}

function overlapFreeArchive(
  archived,
  stored
) {
  if (!archived.length) return []

  if (!stored.length) {
    return archived
  }

  const storedIntervals = stored
    .map((row) => ({
      start: new Date(
        row.window_start
      ).getTime(),
      end: new Date(
        row.window_end
      ).getTime(),
    }))
    .filter(
      (row) =>
        Number.isFinite(row.start) &&
        Number.isFinite(row.end) &&
        row.end > row.start
    )

  if (!storedIntervals.length) {
    return archived
  }

  return archived.filter((row) => {
    const start =
      new Date(
        row.window_start
      ).getTime()
    const end =
      new Date(
        row.window_end
      ).getTime()

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start
    ) {
      return false
    }

    return !storedIntervals.some(
      (storedRow) =>
        storedRow.end > start &&
        storedRow.start < end
    )
  })
}

function analyzeHistoryCoverage(
  series,
  fromMs,
  toMs
) {
  const intervals = (series || [])
    .map((row) => ({
      start: new Date(
        row.started_at
      ).getTime(),
      end: new Date(
        row.ended_at
      ).getTime(),
    }))
    .filter(
      (row) =>
        Number.isFinite(row.start) &&
        Number.isFinite(row.end) &&
        row.end > row.start
    )
    .sort(
      (a, b) =>
        a.start - b.start ||
        a.end - b.end
    )

  if (!intervals.length) {
    return {
      partial: true,
      gap_count: 1,
      missing_ms:
        Math.max(
          0,
          toMs - fromMs
        ),
    }
  }

  let cursor = fromMs
  let gapCount = 0
  let missingMs = 0

  for (const interval of intervals) {
    if (
      interval.end <= cursor ||
      interval.start >= toMs
    ) {
      continue
    }

    const start =
      Math.max(
        fromMs,
        interval.start
      )

    const end =
      Math.min(
        toMs,
        interval.end
      )

    if (
      start >
      cursor + MINUTE_MS
    ) {
      gapCount += 1
      missingMs +=
        start - cursor
    }

    cursor =
      Math.max(
        cursor,
        end
      )

    if (cursor >= toMs) {
      break
    }
  }

  if (
    cursor <
    toMs - MINUTE_MS
  ) {
    gapCount += 1
    missingMs +=
      toMs - cursor
  }

  return {
    partial:
      gapCount > 0,
    gap_count:
      gapCount,
    missing_ms:
      Math.max(
        0,
        missingMs
      ),
  }
}

function buildPageRequestHistory(stored, fromMs, toMs) {
  const metrics = [
    'requests', 'supabase_calls', 'external_calls', 'external_errors',
    'observed_supabase_rows', 'supabase_range_responses',
    'errors_4xx', 'errors_5xx', 'response_bytes',
  ]
  const totals = Object.fromEntries(metrics.map((name) => [name, 0]))
  const pageMap = new Map()
  const routeMap = new Map()
  let storedWindows = 0

  const accumulate = (map, values, withRoute) => {
    for (const item of values) {
      if (!item || typeof item !== 'object') continue
      const page = String(item.page || 'UNATTRIBUTED').slice(0, 180)
      const route = withRoute ? String(item.route || 'UNKNOWN').slice(0, 260) : ''
      const key = `${page}\u001f${route}`
      const row = map.get(key) || {
        page,
        ...(withRoute ? { route } : {}),
        ...Object.fromEntries(metrics.map((name) => [name, 0])),
        duration_max_ms: 0,
        duration_weight: 0,
        last_seen_at: null,
      }
      for (const name of metrics) row[name] += safeNumber(item[name])
      row.duration_weight += safeNumber(item.average_duration_ms) * safeNumber(item.requests)
      row.duration_max_ms = Math.max(row.duration_max_ms, safeNumber(item.duration_max_ms))
      if (item.last_seen_at && (!row.last_seen_at || item.last_seen_at > row.last_seen_at)) {
        row.last_seen_at = item.last_seen_at
      }
      map.set(key, row)
    }
  }

  for (const window of stored) {
    const start = Date.parse(window.window_start)
    const end = Date.parse(window.window_end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < fromMs || end > toMs || end - start !== SNAPSHOT_MS) continue
    const data = window.payload?.page_requests
    if (!data || !Array.isArray(data.pages) || !Array.isArray(data.routes)) continue
    storedWindows += 1
    for (const name of metrics) totals[name] += safeNumber(data.totals?.[name])
    accumulate(pageMap, data.pages, false)
    accumulate(routeMap, data.routes, true)
  }

  const rank = (a, b) => b.observed_supabase_rows - a.observed_supabase_rows || b.supabase_calls - a.supabase_calls || b.requests - a.requests
  const finish = (map, limit, label) => {
    const ranked = [...map.values()]
    .map(({ duration_weight, ...row }) => ({
      ...row,
      average_duration_ms: row.requests ? Math.round(duration_weight / row.requests) : 0,
    }))
    .sort(rank)
    const selected = ranked.slice(0, limit)
    const listed = selected.reduce((sum, row) => {
      for (const name of metrics) sum[name] += safeNumber(row[name])
      return sum
    }, Object.fromEntries(metrics.map((name) => [name, 0])))
    const other = Object.fromEntries(
      metrics.map((name) => [name, Math.max(0, totals[name] - listed[name])])
    )
    if (Object.values(other).some((value) => value > 0)) {
      selected.push({
        page: 'OTHER',
        ...(label === 'routes' ? { route: 'OTHER ROUTES' } : {}),
        ...other,
        duration_max_ms: 0,
        average_duration_ms: null,
        last_seen_at: null,
      })
    }
    return selected
  }

  return {
    measurement: 'client_reported_page_and_supabase_content_range_rows',
    persistence: 'stored_15_minute_snapshot',
    source: 'stored_detail_windows_only',
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    window_minutes: storedWindows * 15,
    stored_windows: storedWindows,
    partial: storedWindows * SNAPSHOT_MS < toMs - fromMs,
    detail_capped_per_snapshot: true,
    totals,
    pages: finish(pageMap, 80, 'pages'),
    routes: finish(routeMap, 120, 'routes'),
  }
}


function buildPassiveRequestHistory(stored, fromMs, toMs) {
  const metrics = [
    'requests', 'client_reported_hidden_requests',
    'client_reported_visible_requests', 'unknown_visibility_requests',
    'rapid_repeat_requests', 'rapid_repeat_authenticated_requests',
    'errors_4xx', 'errors_5xx', 'supabase_calls',
    'external_calls', 'response_bytes',
  ]
  const empty = () => Object.fromEntries(metrics.map((key) => [key, 0]))
  const totals = empty()
  const grouped = new Map()
  let storedWindows = 0
  let detailCapped = false

  for (const window of stored) {
    const start = Date.parse(window.window_start)
    const end = Date.parse(window.window_end)
    if (!Number.isFinite(start) || !Number.isFinite(end) ||
        start < fromMs || end > toMs || end - start !== SNAPSHOT_MS) continue

    const data = window.payload?.passive_request_monitor
    if (!data || !Array.isArray(data.rows)) continue

    storedWindows += 1
    for (const metric of metrics) totals[metric] += safeNumber(data.totals?.[metric])
    if (data.detail_capped || safeNumber(data.total_rows) > data.rows.length) {
      detailCapped = true
    }

    for (const row of data.rows) {
      const page = String(row.page || 'UNATTRIBUTED').slice(0, 180)
      const route = String(row.route || 'UNKNOWN').slice(0, 210)
      const key = `${page}\u001f${route}`

      if (!grouped.has(key) && grouped.size >= 2000) {
        detailCapped = true
        continue
      }

      const item = grouped.get(key) || {
        page, route, ...empty(), signals: [], last_seen_at: null,
      }

      for (const metric of metrics) item[metric] += safeNumber(row[metric])
      item.signals = [...new Set([
        ...item.signals,
        ...(Array.isArray(row.signals) ? row.signals : []),
      ])]

      if (row.last_seen_at && (!item.last_seen_at || item.last_seen_at < row.last_seen_at)) {
        item.last_seen_at = row.last_seen_at
      }
      grouped.set(key, item)
    }
  }

  const rows = [...grouped.values()]
    .map((row) => ({
      ...row,
      classification: row.signals.length ? 'REVIEW' : 'OBSERVED',
    }))
    .sort((a, b) =>
      b.client_reported_hidden_requests - a.client_reported_hidden_requests ||
      b.rapid_repeat_requests - a.rapid_repeat_requests ||
      b.supabase_calls - a.supabase_calls ||
      b.requests - a.requests)

  return {
    mode: 'passive_existing_http_requests_only',
    verdict_policy: 'review_only_never_auto_block',
    persistence: 'stored_15_minute_snapshot',
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    window_minutes: storedWindows * 15,
    stored_windows: storedWindows,
    partial: storedWindows * SNAPSHOT_MS < toMs - fromMs,
    detail_capped: detailCapped || rows.length > 80,
    totals,
    rows: rows.slice(0, 80),
    coverage: {
      historical_detail_capped: detailCapped,
      archived_rollups_excluded: true,
    },
  }
}

const sharedSystemUsageHistory = createSystemUsageHistoryCache({
  load: buildSystemUsageHistory,
})

async function getSystemUsageHistoryObservedImpl(options = {}) {
  return sharedSystemUsageHistory(options)
}

async function buildSystemUsageHistory({
  from,
  to,
} = {}) {
  const fromMs =
    new Date(from || '').getTime()

  const requestedToMs =
    new Date(to || '').getTime()

  if (
    !Number.isFinite(fromMs) ||
    !Number.isFinite(requestedToMs)
  ) {
    throw new Error(
      'Valid from and to date-times are required.'
    )
  }

  if (requestedToMs <= fromMs) {
    throw new Error(
      'History end time must be after start time.'
    )
  }

  if (
    requestedToMs - fromMs >
    HISTORY_MAX_RANGE_MS
  ) {
    throw new Error(
      'History range cannot exceed 31 days.'
    )
  }

  const now = Date.now()
  const toMs = Math.min(
    requestedToMs,
    now
  )

  const fromIso =
    new Date(fromMs).toISOString()

  const toIso =
    new Date(toMs).toISOString()

  const policy =
    getSystemUsageRetentionPolicy()

  const detailBoundary =
    floorHour(
      now -
      safeNumber(
        policy.detail_days
      ) *
      DAY_MS
    )

  const storedFromMs =
    Math.max(
      fromMs,
      detailBoundary
    )

  const [archivedRaw, stored] =
    await Promise.all([
      loadArchivedUsageHistory({
        from: fromIso,
        to: toIso,
        now,
      }),
      storedFromMs < toMs
        ? loadStoredHistory(
            new Date(
              storedFromMs
            ).toISOString(),
            toIso
          )
        : Promise.resolve([]),
    ])

  const archived =
    overlapFreeArchive(
      archivedRaw,
      stored
    )

  const persisted = [
    ...archived,
    ...stored,
  ].sort(
    (a, b) =>
      new Date(
        a.window_start
      ).getTime() -
      new Date(
        b.window_start
      ).getTime()
  )

  const lastPersistedEnd =
    persisted.length
      ? new Date(
          persisted.at(-1).window_end
        ).getTime()
      : fromMs

  const liveStart =
    Math.max(
      fromMs,
      Number.isFinite(
        lastPersistedEnd
      )
        ? lastPersistedEnd
        : fromMs
    )

  const source = getSystemUsageSnapshot({
  completedMinutesOnly: true,
  from: liveStart,
  to: toMs,
})

  const liveMinutes =
    (source.recent_minutes || []).filter(
      (minute) =>
        safeNumber(
          minute.started_at
        ) >= liveStart &&
        safeNumber(
          minute.started_at
        ) < toMs
    )

  const totals = {
    count: 0,
    bytes: 0,
    errors: 0,
  }

  const rowMap = new Map()
  const series = []

  for (const row of persisted) {
    totals.count += safeNumber(
      row.request_count
    )
    totals.bytes += safeNumber(
      row.bytes
    )
    totals.errors += safeNumber(
      row.errors
    )

    mergeRows(
      rowMap,
      row?.payload?.top_rows || []
    )

    series.push(
      historyRowToSeries(row)
    )
  }

  for (const minute of liveMinutes) {
    totals.count += safeNumber(
      minute.count
    )
    totals.bytes += safeNumber(
      minute.bytes
    )
    totals.errors += safeNumber(
      minute.errors
    )

    mergeRows(
      rowMap,
      minute.rows || []
    )

    series.push({
      started_at: new Date(
        safeNumber(
          minute.started_at
        )
      ).toISOString(),
      ended_at: new Date(
        safeNumber(
          minute.ended_at
        )
      ).toISOString(),
      count: safeNumber(
        minute.count
      ),
      bytes: safeNumber(
        minute.bytes
      ),
      mb: toMb(
        minute.bytes
      ),
      errors: safeNumber(
        minute.errors
      ),
      source: 'live',
    })
  }

  series.sort(
    (a, b) =>
      new Date(
        a.started_at
      ).getTime() -
      new Date(
        b.started_at
      ).getTime()
  )

  const rows = serializeRows(rowMap)
  const listed = rows.reduce((sum, row) => ({
    count: sum.count + safeNumber(row.count),
    bytes: sum.bytes + safeNumber(row.bytes),
    errors: sum.errors + safeNumber(row.errors),
  }), { count: 0, bytes: 0, errors: 0 })
  const unclassified = {
    count: Math.max(0, totals.count - listed.count),
    bytes: Math.max(0, totals.bytes - listed.bytes),
    errors: Math.max(0, totals.errors - listed.errors),
  }
  if (unclassified.count || unclassified.bytes || unclassified.errors) {
    rows.push({
      kind: 'unclassified',
      feature: 'OTHER',
      source_route: 'OTHER / UNLISTED',
      source_method: 'UNKNOWN',
      source_path: 'OTHER',
      dependency: 'UNKNOWN',
      operation_method: 'UNKNOWN',
      target_path: 'OTHER',
      ...unclassified,
      mb: toMb(unclassified.bytes),
      avg_ms: 0,
    })
  }
  const usageSummary = summarizeUsageHistory(persisted, liveMinutes, totals)
  const liveErrorEvidence = liveStart < toMs
    ? getHistoricalErrorEvidence({
        from: new Date(liveStart).toISOString(),
        to: toIso,
      })
    : []
  const errorEvidenceHistory = summarizeStoredErrorEvidence(
    stored,
    liveErrorEvidence,
    { fromMs, toMs, limit: 100 }
  )

  const availableStart =
    series.length
      ? new Date(
          series[0].started_at
        ).getTime()
      : null

  const availableEnd =
    series.length
      ? new Date(
          series.at(-1).ended_at
        ).getTime()
      : null

  const coverage =
    analyzeHistoryCoverage(
      series,
      fromMs,
      toMs
    )

  const archiveGranularities = [
    ...new Set(
      archived
        .map(
          (row) =>
            row.source || null
        )
        .filter(Boolean)
    ),
  ]

  return {
    range: {
      requested_from: fromIso,
      requested_to:
        new Date(
          requestedToMs
        ).toISOString(),
      effective_to: toIso,
      max_days: 31,
    },
    coverage: {
      stored_snapshots:
        stored.length,
      archived_rollups:
        archived.length,
      archive_granularities:
        archiveGranularities,
      live_minutes:
        liveMinutes.length,
      available_from:
        availableStart
          ? new Date(
              availableStart
            ).toISOString()
          : null,
      available_to:
        availableEnd
          ? new Date(
              availableEnd
            ).toISOString()
          : null,
      partial:
        coverage.partial,
      gap_count:
        coverage.gap_count,
      missing_minutes:
        Number(
          (
            coverage.missing_ms /
            MINUTE_MS
          ).toFixed(2)
        ),
      series_granularity: toMs - fromMs > DAY_MS
        ? 'day'
        : toMs - fromMs > 6 * HOUR_MS
          ? 'hour'
          : 'original',
      stored_granularity_minutes:
        15,
      live_granularity_minutes:
        1,
      retention_boundary:
        new Date(
          detailBoundary
        ).toISOString(),
      granularity_note:
        archiveGranularities.length
          ? 'Archived ranges use completed UTC rollup buckets; custom boundaries can include the containing rollup bucket.'
          : 'Stored history uses 15-minute snapshots and live history uses minute windows.',
      retention: policy,
    },
    totals: {
      requests: totals.count,
      bytes: totals.bytes,
      mb: toMb(totals.bytes),
      errors: totals.errors,
    },
    rows,
    series: compactHistorySeries(series, toMs - fromMs),
    usage_summary: usageSummary,
    telegram_promotion_scheduler: toMs > fromMs
      ? buildPromotionSchedulerDiagnosticHistory(stored, fromMs, toMs)
      : null,
    error_diagnostics: errorEvidenceHistory.rows,
    error_diagnostics_coverage: errorEvidenceHistory.coverage,
    page_requests: buildPageRequestHistory(stored, fromMs, toMs),
    passive_request_monitor: buildPassiveRequestHistory(stored, fromMs, toMs),
    resource_optimization: toMs > fromMs
      ? buildResourceOptimizationHistory(stored, fromMs, toMs)
      : null,
  }
}


export function getSystemUsageProviderState() {
  return cloneProviderState()
}

async function refreshSystemUsageProvidersObservedImpl({
  force = false,
} = {}) {
  const now = Date.now()
  const lastSync = Date.parse(providerState.last_sync_at || '')

  if (
    providerSyncing ||
    (!force &&
      Number.isFinite(lastSync) &&
      now - lastSync < PROVIDER_SYNC_MS)
  ) {
    return cloneProviderState()
  }

  await syncProvidersIfDue(
    () => getSystemUsageSnapshot({
      completedMinutesOnly: true,
    }),
    now,
    Boolean(force)
  )
  return cloneProviderState()
}
export function startSystemUsagePersistence() {
  if (
    startTimer ||
    intervalTimer
  ) {
    return
  }

  void runRetentionIfDue(
    Date.now(),
    true
  )

  const delay =
    SNAPSHOT_MS -
    (Date.now() % SNAPSHOT_MS) +
    1000

  startTimer = setTimeout(() => {
    startTimer = null

    void persistSystemUsageSnapshot()

    intervalTimer = setInterval(
      () =>
        void persistSystemUsageSnapshot(),
      SNAPSHOT_MS
    )

    intervalTimer.unref?.()
  }, delay)

  startTimer.unref?.()
}


// Passive process-local cost observations. Inclusive elapsed time is measured
// per operation, not counted as additional provider requests or billed usage.
// Values are bounded and retained only for the lifetime of this process.
const passiveCostStartedAt = Date.now()
const passiveMonitoringCosts = new Map()
const MAX_PASSIVE_COST_OPERATIONS = 24

async function observePassiveMonitoringOperation(operation, callback) {
  let stat = passiveMonitoringCosts.get(operation)
  if (!stat) {
    if (passiveMonitoringCosts.size >= MAX_PASSIVE_COST_OPERATIONS) return callback()
    stat = { attempts: 0, successes: 0, errors: 0, in_flight: 0,
      elapsed_ns: 0n, max_ns: 0n }
    passiveMonitoringCosts.set(operation, stat)
  }
  stat.attempts += 1
  stat.in_flight += 1
  const started = process.hrtime.bigint()
  try {
    const result = await callback()
    stat.successes += 1
    return result
  } catch (error) {
    stat.errors += 1
    throw error
  } finally {
    const elapsed = process.hrtime.bigint() - started
    stat.elapsed_ns += elapsed
    if (elapsed > stat.max_ns) stat.max_ns = elapsed
    stat.in_flight -= 1
  }
}

export function getSystemUsagePersistenceSelfCost() {
  return {
    process_started_at: new Date(passiveCostStartedAt).toISOString(),
    measurement: 'inclusive_operation_elapsed_time_process_local',
    provider_requests_measured: false,
    billed_cost_measured: false,
    additional_network_requests: 0,
    additional_timers: 0,
    operations: Object.fromEntries([...passiveMonitoringCosts].map(([name, m]) => {
      const total = Number(m.elapsed_ns) / 1e6
      return [name, {
        attempts: m.attempts,
        successes: m.successes,
        errors: m.errors,
        in_flight: m.in_flight,
        total_ms: total,
        average_ms: m.attempts ? total / m.attempts : 0,
        max_ms: Number(m.max_ns) / 1e6,
      }]
    })),
  }
}

export async function persistSystemUsageSnapshot(...args) {
  return observePassiveMonitoringOperation('persistSystemUsageSnapshot', () => persistSystemUsageSnapshotObservedImpl.apply(this, args))
}


export async function getSystemUsageHistory(...args) {
  return observePassiveMonitoringOperation('getSystemUsageHistory', () => getSystemUsageHistoryObservedImpl.apply(this, args))
}


export async function refreshSystemUsageProviders(...args) {
  return observePassiveMonitoringOperation('refreshSystemUsageProviders', () => refreshSystemUsageProvidersObservedImpl.apply(this, args))
}


async function syncRenderProvider(...args) {
  return observePassiveMonitoringOperation('syncRenderProvider', () => syncRenderProviderObservedImpl.apply(this, args))
}


async function syncCloudflareR2Provider(...args) {
  return observePassiveMonitoringOperation('syncCloudflareR2Provider', () => syncCloudflareR2ProviderObservedImpl.apply(this, args))
}


async function syncSupabaseProvider(...args) {
  return observePassiveMonitoringOperation('syncSupabaseProvider', () => syncSupabaseProviderObservedImpl.apply(this, args))
}


async function runRetentionIfDue(...args) {
  return observePassiveMonitoringOperation('runRetentionIfDue', () => runRetentionIfDueObservedImpl.apply(this, args))
}


async function persistCompletedUsageGroupArchive(...args) {
  return observePassiveMonitoringOperation('persistCompletedUsageGroupArchive', () => persistCompletedUsageGroupArchiveObservedImpl.apply(this, args))
}
