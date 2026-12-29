import { getSystemUsageIncidentCounts } from '../services/systemUsageIncidentCounts.service.js'
import { getRuntimeMemoryInspector } from '../services/runtimeMemoryInspector.service.js'
import { getResourceSystemControlSnapshot } from '../services/resourceController/resourceSystemControlBridge.js'
import { inspectResourceWorkerReadiness } from '../services/resourceController/resourceWorkerReadiness.js'
import express from 'express'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { createRateLimit as rateLimit } from '../middleware/rateLimit.middleware.js'
import { getSystemUsageCurrentSnapshot } from '../services/systemUsageMonitor.service.js'
import { getSystemUsageAnomalySnapshot } from '../services/systemUsageAnomaly.service.js'
import { getSystemUsageRegressionState } from '../services/systemUsageRegression.service.js'
import { getRecentRequestEvidence, getGuestRequestSnapshot, getHistoricalErrorEvidence, getPageRequestSnapshot } from '../services/trafficDiagnostic.service.js'
import { getPassiveRequestSnapshot } from '../services/passiveRequestMonitor.service.js'
import { getResourceOptimizationSnapshot } from '../services/resourceOptimizationSnapshot.service.js'
import { getRequestOriginSnapshot } from '../services/requestOriginDiagnostics.service.js'
import {
  listSystemUsageIncidents,
  getSystemUsageIncident,
  applySystemUsageIncidentFix,
  verifySystemUsageIncident,
  resolveSystemUsageIncident,
  archiveSystemUsageIncident,
} from '../services/systemUsageIncident.service.js'
import {
  getSystemUsageHistory,
  getSystemUsageProviderState,
  refreshSystemUsageProviders,
} from '../services/systemUsagePersistence.service.js'
import { generateSystemUsageReport } from '../services/systemUsageReport.service.js'
import { getAdminPerformanceDiagnostics } from '../services/adminPerformanceDiagnostics.service.js'
import { getImageLoadDiagnosticsSnapshot } from './imageLoadDiagnostics.routes.js'
import { getDirectUploadIngressSnapshot } from '../middleware/directUploadIngressGuard.middleware.js'
import { readSharedSystemControlProviderUsage } from '../services/sharedMonitoring/sharedMonitoringSystemControl.service.js'
import databaseIoRoutes from './databaseIo.routes.js'
import telegramPromotionMonitorRoutes from './telegramPromotionMonitor.routes.js'
import storyPublishRecoveryMonitorRoutes from './storyPublishRecoveryMonitor.routes.js'
import storyPublishAdminMessagesRoutes from './storyPublishAdminMessages.routes.js'
import storyPublishDiagnosticsReportRoutes from './storyPublishDiagnosticsReport.routes.js'
import databaseIoDownloadRoutes from './databaseIoDownload.routes.js'
import { getRuntimeMemoryGrowthSnapshot } from '../services/runtimeMemoryGrowth.service.js'
import { getRuntimeMemoryEvidenceSnapshot } from '../services/runtimeMemoryEvidence.service.js'
import { getSystemUsageHistorySummary } from '../services/systemUsageHistorySummaryRuntime.service.js'

const router = express.Router()
const viewSystemControl = requireAdminPermission('system_control.view')
const manageSystemControl = requireAdminPermission('system_control.manage')

const systemControlGuard = rateLimit({
  key: 'admin-system-control-routes',
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many System Control requests. Please try again later.',
})

const snapshotGuard = rateLimit({
  key: 'admin-system-control-snapshot',
  windowMs: 60 * 1000,
  max: 30,
  message: 'Too many System Control snapshot requests. Please wait before refreshing again.',
})

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

const RENDER_MONTHLY_CACHE_MS = 15 * 60 * 1000
let renderMonthlyCache = { key: '', until: 0, value: null, pending: null }

async function loadRenderMonthlySummary() {
  const now = new Date()
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  const key = periodStart.toISOString()

  if (renderMonthlyCache.key !== key) {
    renderMonthlyCache = { key, until: 0, value: null, pending: null }
  }
  if (renderMonthlyCache.value && Date.now() < renderMonthlyCache.until) {
    return renderMonthlyCache.value
  }
  if (renderMonthlyCache.pending) return renderMonthlyCache.pending

  const pending = (async () => {
    const { supabase } = await import('../config/supabase.js')
    const { data, error } = await supabase.rpc('get_render_bandwidth_summary', {
      p_start: periodStart.toISOString(),
      p_end: periodEnd.toISOString(),
    })
    if (error) throw error
    if (!data || typeof data !== 'object') {
      throw new Error('Render bandwidth summary is unavailable.')
    }

    const configuredIds = [
      process.env.RENDER_SERVICE_ID,
      process.env.SYSTEM_RENDER_SERVICE_ID,
      ...(process.env.RENDER_SERVICE_IDS || '').split(/[\s,;]+/),
    ].map((item) => String(item || '').trim()).filter((item) => /^srv-[a-z0-9-]+$/i.test(item))
    const serviceIds = [...new Set(configuredIds)]
    const includedGbRaw = Number(process.env.RENDER_MONTHLY_INCLUDED_GB || 5)
    const includedGb = Number.isFinite(includedGbRaw) && includedGbRaw >= 0
      ? includedGbRaw : 5
    const includedBytes = includedGb * 1000 ** 3
    const totalBytes = Math.max(0, Number(data.total_bytes) || 0)
    const expectedUntil = Math.min(periodEnd.getTime(), Date.now() - 2 * 60 * 60 * 1000)
    const expectedHours = Math.max(0, Math.floor((expectedUntil - periodStart.getTime()) / 3600000))
    const serviceCount = serviceIds.length || Math.max(0, Number(data.tracked_services) || 0)
    const expectedServiceHours = expectedHours * serviceCount
    const recordedServiceHours = Math.max(0, Number(data.recorded_service_hours) || 0)
    const coveragePercent = expectedServiceHours > 0
      ? Math.min(100, Math.round(recordedServiceHours * 10000 / expectedServiceHours) / 100)
      : null
    const overageGbOnRecordedData = Math.max(0, (totalBytes - includedBytes) / 1000 ** 3)

    const value = {
      ...data,
      period_start: periodStart.toISOString(),
      period_end: periodEnd.toISOString(),
      measured_at: new Date().toISOString(),
      configured_service_ids: serviceIds,
      configured_services: serviceCount,
      included_gb: includedGb,
      included_bytes: includedBytes,
      expected_service_hours: expectedServiceHours,
      coverage_percent: coveragePercent,
      incomplete: expectedServiceHours === 0 || recordedServiceHours < expectedServiceHours ||
        (Number(data.missing_breakdown_hours) || 0) > 0 ||
        (serviceIds.length > 0 && (Number(data.tracked_services) || 0) < serviceIds.length),
      recorded_overage_gb: Number(overageGbOnRecordedData.toFixed(4)),
      illustrative_public_egress_cost_usd: Number((overageGbOnRecordedData * 0.15).toFixed(4)),
      illustrative_public_rate_usd_per_gb: 0.15,
      billing_note: 'Recorded metrics only. Estimates assume all excess traffic is public internet egress. Render Billing is authoritative; private link and unrecorded usage may change the invoice.',
    }
    renderMonthlyCache.value = value
    renderMonthlyCache.until = Date.now() + RENDER_MONTHLY_CACHE_MS
    return value
  })()

  renderMonthlyCache.pending = pending
  try {
    return await pending
  } finally {
    renderMonthlyCache.pending = null
  }
}

router.get('/render/bandwidth/monthly', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    const monthly = await loadRenderMonthlySummary()
    return res.status(200).json({ ok: true, monthly })
  } catch (error) {
    console.error('ADMIN_RENDER_MONTHLY_BANDWIDTH_ERROR:', error?.message || error)
    return res.status(500).json({
      ok: false,
      message: 'Unable to read stored Render bandwidth history. Verify the SQL function and backend permissions.',
    })
  }
})

router.get('/shared/provider-usage', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    const shared = await readSharedSystemControlProviderUsage({
      from: req.query?.from,
      to: req.query?.to,
    })
    return res.status(200).json({
      ok: true,
      shared_provider_usage: {
        range: shared.range,
        measured_at: shared.measured_at,
        query_status: shared.query_status,
        source_errors: shared.source_errors,
        render: shared.render,
        provider_observations: shared.provider_observations ? {
          source: shared.provider_observations.source,
          providers: shared.provider_observations.providers,
          observed_rows: shared.provider_observations.rows.length,
          invoice_cost_verified: shared.provider_observations.invoice_cost_verified,
        } : null,
        invoice_cost_usd: shared.invoice_cost_usd,
      },
    })
  } catch (error) {
    const invalid = error?.name === 'RangeError' || error?.name === 'TypeError'
    if (!invalid) console.error('ADMIN_SHARED_PROVIDER_USAGE_ERROR:', error?.message || error)
    return res.status(invalid ? 400 : 500).json({
      ok: false,
      code: invalid ? 'SHARED_PROVIDER_USAGE_INVALID_RANGE' : 'SHARED_PROVIDER_USAGE_FAILED',
      message: invalid ? String(error.message) : 'Unable to read shared provider usage.',
    })
  }
})


function isInvalidInput(message) {
  return (
    message.includes('required') ||
    message.includes('after start') ||
    message.includes('cannot exceed') ||
    message.includes('must include past or current time') ||
    message.includes('Unsupported report type') ||
    message.includes('Unsupported incident status') ||
    message.includes('Unsupported incident group') ||
    message.includes('Incident status does not belong to group') ||
    message.includes('can only be applied') ||
    message.includes('must be FIX_APPLIED') ||
    message.includes('must be VERIFIED') ||
    message.includes('cannot be verified') ||
    message.includes('Only a RESOLVED incident')
  )
}

function incidentErrorStatus(message) {
  if (message.includes('Incident not found')) return 404
  return isInvalidInput(message) ? 400 : 500
}

function incidentError(res, error, fallback) {
  const message = String(
    error?.message || fallback
  )
  const status = incidentErrorStatus(message)

  if (status === 500) {
    console.error(
      'ADMIN_SYSTEM_CONTROL_INCIDENT_ACTION_ERROR:',
      error?.message || error
    )
  }

  return res.status(status).json({
    ok: false,
    message,
  })
}

router.get(
  '/snapshot',
  snapshotGuard,
  viewSystemControl,
  async (req, res) => {
    try {
      await refreshSystemUsageProviders({ force: false })
    } catch (error) {
      console.error(
        'ADMIN_SYSTEM_CONTROL_PROVIDER_REFRESH_ERROR:',
        error?.message || error
      )
    }

    const evidence = getRecentRequestEvidence()
    const pageRequests = getPageRequestSnapshot()

    return res.status(200).json({
      ok: true,
      usage: getSystemUsageCurrentSnapshot(),
      evidence,
      guest_requests: getGuestRequestSnapshot(),
      page_requests: pageRequests,
      passive_request_monitor: getPassiveRequestSnapshot(),
      request_origin_diagnostics: getRequestOriginSnapshot(),
      performance_diagnostics: getAdminPerformanceDiagnostics({
        evidence,
        pageRequests,
      }),
      image_diagnostics: getImageLoadDiagnosticsSnapshot(),
      upload_ingress: {
        scope: 'backend-process',
        guard_mounted: req.app.locals.directUploadIngressGuardMounted === true,
        ...getDirectUploadIngressSnapshot(),
      },
      anomaly: getSystemUsageAnomalySnapshot(),
      regression: getSystemUsageRegressionState(),
      providers: getSystemUsageProviderState(),
      runtime: {
  ...getRuntimeMemoryInspector(),
  memory_growth: getRuntimeMemoryGrowthSnapshot(),
  memory_evidence: getRuntimeMemoryEvidenceSnapshot(),
},
      resource_controller: getResourceSystemControlSnapshot({
        jobType: 'manga_page_v2',
        eventLimit: 30,
        conditionLimit: 20,
      }),
      manga_worker_readiness: inspectResourceWorkerReadiness({
        jobType: 'manga_page_v2',
      }),
    })
  }
)

router.post(
  '/providers/refresh',
  systemControlGuard, manageSystemControl,
  async (req, res) => {
    try {
      const providers =
        await refreshSystemUsageProviders({
          force: true,
        })

      return res.status(200).json({
        ok: true,
        providers,
      })
    } catch (error) {
      console.error(
        'ADMIN_SYSTEM_CONTROL_PROVIDER_FORCE_REFRESH_ERROR:',
        error?.message || error
      )

      return res.status(500).json({
        ok: false,
        message:
          'Failed to refresh provider usage.',
      })
    }
  }
)

router.get('/history', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    const loadHistory = req.query?.view === 'summary'
      ? getSystemUsageHistorySummary
      : getSystemUsageHistory

    const history = await loadHistory({
      from: req.query?.from,
      to: req.query?.to,
    })

    return res.status(200).json({
      ok: true,
      history,
    })
  } catch (error) {
    const message = String(
      error?.message || 'Failed to load usage history.'
    )

    return res.status(isInvalidInput(message) ? 400 : 500).json({
      ok: false,
      message,
    })
  }
})

router.get('/reports/download', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    const report = await generateSystemUsageReport({
      type: req.query?.type,
      from: req.query?.from,
      to: req.query?.to,
    })

    const filename = String(
      report.filename || 'system-control-report'
    ).replace(/[^a-zA-Z0-9._-]/g, '_')

    res.set('Content-Type', report.contentType)
    res.set(
      'Content-Disposition',
      `attachment; filename="${filename}"`
    )
    res.set('Content-Length', String(report.body.length))

    return res.status(200).send(report.body)
  } catch (error) {
    const message = String(
      error?.message ||
        'Failed to generate System Control report.'
    )

    if (!isInvalidInput(message)) {
      console.error(
        'ADMIN_SYSTEM_CONTROL_REPORT_ERROR:',
        error?.message || error
      )
    }

    return res.status(isInvalidInput(message) ? 400 : 500).json({
      ok: false,
      message,
    })
  }
})

router.get('/diagnostics/recent-errors', systemControlGuard, viewSystemControl, (req, res) => {
  const now = Date.now()
  const requested = Number(req.query?.minutes)
  const minutes = Number.isFinite(requested) && requested >= 5
    ? Math.min(120, Math.floor(requested))
    : 60
  const bucketMs = 15 * 60 * 1000
  const from = Math.floor((now - minutes * 60000) / bucketMs) * bucketMs
  const samples = getHistoricalErrorEvidence({ from, to: now })
  const groups = new Map()

  for (const entry of samples) {
    const key = JSON.stringify([
  entry.route,
  entry.http_status,
  entry.response_code || null,
  entry.root_cause_code || null,
  entry.diagnostic_stage || 'unknown',
  Number(entry.provider_http_status || 0),
  entry.error_class,
  entry.provider,
  entry.target,
])
    const group = groups.get(key) || {
      route: entry.route,
      http_status: entry.http_status,
      response_code: entry.response_code || null,
      root_cause_code: entry.root_cause_code || null,
      diagnostic_stage: entry.diagnostic_stage || 'unknown',
      provider_http_status: Number(entry.provider_http_status || 0),
      error_class: entry.error_class,
      provider: entry.provider,
      target: entry.target,
      count: 0,
      external_error_count: 0,
      first_seen_at: entry.first_seen_at,
      last_seen_at: entry.last_seen_at,
      sample_request_id: entry.sample_request_id,
      sample_error: entry.sample_error,
      sample_duration_ms: Number(entry.sample_duration_ms) || 0,
    }
    group.count += Math.max(0, Number(entry.count) || 0)
    group.external_error_count += Math.max(0, Number(entry.external_error_count) || 0)
    if (Date.parse(entry.first_seen_at || '') < Date.parse(group.first_seen_at || '')) {
      group.first_seen_at = entry.first_seen_at
    }
    if (Date.parse(entry.last_seen_at || '') >= Date.parse(group.last_seen_at || '')) {
      group.last_seen_at = entry.last_seen_at
      group.sample_request_id = entry.sample_request_id
      group.sample_error = entry.sample_error
      group.sample_duration_ms = Number(entry.sample_duration_ms) || 0
    }
    groups.set(key, group)
  }

  const ordered = [...groups.values()].sort(
    (a, b) => b.count - a.count ||
      Date.parse(b.last_seen_at || '') - Date.parse(a.last_seen_at || '')
  )
  res.status(200).json({
    ok: true,
    source: 'process_memory',
    history_complete: false,
    bucket_minutes: 15,
    window_start: new Date(from).toISOString(),
    window_end: new Date(now).toISOString(),
    total_observed: ordered.reduce((sum, item) => sum + item.count, 0),
    affected_routes: new Set(ordered.map((item) => item.route)).size,
    returned_groups: Math.min(50, ordered.length),
    has_more: ordered.length > 50,
    errors: ordered.slice(0, 50),
  })
})

const ERROR_HISTORY_CACHE_MS = 2 * 60 * 1000
const errorHistoryCache = new Map()

async function loadStoredErrorHistory(range) {
  const cached = errorHistoryCache.get(range)
  if (cached?.value && cached.expiresAt > Date.now()) return cached.value
  if (cached?.pending) return cached.pending

  const now = Date.now()
  const duration = range === '7d' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000
  const pending = (async () => {
    const { supabase } = await import('../config/supabase.js')
    const { data, error } = await supabase.rpc('get_system_usage_error_history', {
      p_from: new Date(now - duration).toISOString(),
      p_to: new Date(now).toISOString(),
      p_limit: 200,
    })
    if (error) throw error
    if (!data || !Array.isArray(data.errors)) {
      throw new Error('Stored error history returned an invalid response')
    }
    return { ...data, ok: true, range }
  })()

  errorHistoryCache.set(range, { pending })
  try {
    const value = await pending
    errorHistoryCache.set(range, {
      value,
      expiresAt: Date.now() + ERROR_HISTORY_CACHE_MS,
    })
    return value
  } catch (error) {
    errorHistoryCache.delete(range)
    throw error
  }
}

router.get('/diagnostics/error-history', systemControlGuard, viewSystemControl, async (req, res) => {
  const range = String(req.query?.range || '24h').toLowerCase()
  if (!['24h', '7d'].includes(range)) {
    return res.status(400).json({ ok: false, message: 'Range must be 24h or 7d.' })
  }

  try {
    const history = await loadStoredErrorHistory(range)
    return res.status(200).json(history)
  } catch (error) {
    console.error('ADMIN_SYSTEM_CONTROL_ERROR_HISTORY_ERROR:', error?.code || error?.message || error)
    return res.status(error?.code === '42883' ? 503 : 500).json({
      ok: false,
      message: error?.code === '42883'
        ? 'Stored error history SQL function is not installed.'
        : 'Failed to load stored error history.',
    })
  }
})

// Overview only. The existing incident list and its pagination stay unchanged.
// Use the report's overlap window and the current workflow state, not a preview.
router.get('/incident-overview', systemControlGuard, viewSystemControl, async (req, res) => {
  const { from, to } = req.query || {}
  const validTime = value => typeof value === 'string' && value.length === 24 &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
  const now = Date.now()
  const dayMs = 86_400_000
  if (!validTime(from) || !validTime(to) || from >= to ||
      Date.parse(to) - Date.parse(from) > 31 * dayMs || Date.parse(to) > now) {
    return res.status(400).json({ ok: false, message: 'Choose a valid range of up to 31 days.' })
  }

  // Cambodia stays UTC+07 throughout the year. Never use the host's local midnight.
  const offset = 7 * 3_600_000
  const start = Math.floor((now + offset) / dayMs) * dayMs - offset
  try {
    const { supabase } = await import('../config/supabase.js')
    const signal = AbortSignal.timeout(12_000)
    const countOnly = () => supabase.from('system_usage_incidents')
      .select('id', { count: 'exact', head: true })
    const active = () => countOnly()
      .in('status', ['OPEN', 'INVESTIGATING', 'FIX_APPLIED'])
      .gte('last_seen_at', from).lt('first_seen_at', to)
    const count = async query => {
      const result = await query.abortSignal(signal)
      if (result.error || !Number.isSafeInteger(result.count) || result.count < 0) {
        throw new Error('Incident count unavailable')
      }
      return result.count
    }
    // Fixed-size count-only requests. No incident data or evidence is downloaded.
    const incidentRollup = await getSystemUsageIncidentCounts({
      db: supabase, mode: 'overview', from, to,
      dayStart: new Date(start).toISOString(), now: new Date(now).toISOString(),
    })
    const [total, critical, high, medium, resolved] = incidentRollup
      ? [incidentRollup.total, incidentRollup.critical, incidentRollup.high,
         incidentRollup.medium, incidentRollup.resolved_today]
      : await Promise.all([
      count(active()),
      count(active().eq('severity', 'critical')),
      count(active().eq('severity', 'high')),
      count(active().eq('severity', 'medium')),
      count(countOnly().in('status', ['RESOLVED', 'ARCHIVED'])
        .gte('resolved_at', new Date(start).toISOString())
        .lte('resolved_at', new Date(now).toISOString())),
    ])
    if (critical + high + medium > total) throw new Error('Incident state changed')
    return res.status(200).json({
      ok: true, total, critical, high, medium, resolved_today: resolved,
      today: new Date(start + offset).toISOString().slice(0, 10),
      measured_at: new Date(now).toISOString(),
      from, to,
    })
  } catch {
    return res.status(503).json({ ok: false, message: 'Problem counts unavailable. Refresh to retry.' })
  }
})

// Problem Center: bounded, filtered pages and independent database-side totals.
// The legacy /incidents API is preserved for existing callers.
router.get('/problem-center', systemControlGuard, viewSystemControl, async (req, res) => {
  const q = req.query || {}
  const groups = {
    ACTIVE: ['OPEN', 'INVESTIGATING', 'FIX_APPLIED'],
    MONITORING: ['FIX_APPLIED'],
    HISTORY: ['VERIFIED', 'RESOLVED', 'ARCHIVED'],
  }
  const group = q.group || 'ACTIVE'
  const statuses = typeof group === 'string' && Object.hasOwn(groups, group) ? groups[group] : null
  const summary = q.view === 'summary'
  const status = q.status || 'ALL'
  const severity = q.severity || 'all'
  const search = q.search || ''
  const page = Number(q.page || '1')
  const order = q.order || 'recent'
  const validTime = v => typeof v === 'string' && v.length === 24 &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v
  const hasRange = q.from !== undefined || q.to !== undefined
  const now = Date.now()
  if (!statuses || (status !== 'ALL' && !statuses.includes(status)) ||
      !['all', 'critical', 'high', 'medium', 'info'].includes(severity) ||
      typeof search !== 'string' || search.length > 100 || /[\u0000-\u001f]/.test(search) ||
      !['recent', 'oldest', 'recurrence'].includes(order) ||
      !Number.isSafeInteger(page) || page < 1 || page > 10000 ||
      (hasRange && (!validTime(q.from) || !validTime(q.to) || q.from >= q.to ||
        Date.parse(q.to) - Date.parse(q.from) > 31 * 86400000 || Date.parse(q.to) > now + 60000))) {
    return res.status(400).json({ ok: false, message: 'Invalid problem center filter.' })
  }
  const from = hasRange ? q.from : null
  const to = hasRange ? new Date(Math.min(Date.parse(q.to), now)).toISOString() : null
  if (from && from >= to) return res.status(400).json({ ok: false, message: 'Date range is not available yet.' })

  try {
    const { supabase } = await import('../config/supabase.js')
    const signal = AbortSignal.timeout(12000)
    const countOnly = () => supabase.from('system_usage_incidents').select('id', { count: 'exact', head: true })
    const overlap = query => from ? query.gte('last_seen_at', from).lt('first_seen_at', to) : query
    const onDate = (query, column) => from ? query.gte(column, from).lt(column, to) : query.not(column, 'is', null)
    const count = async query => {
      const result = await query.abortSignal(signal)
      if (result.error || !Number.isSafeInteger(result.count) || result.count < 0) throw new Error('Count unavailable')
      return result.count
    }

    if (summary) {
      const incidentRollup = await getSystemUsageIncidentCounts({
        db: supabase, mode: 'problem_center', from, to,
        now: new Date(now).toISOString(),
      })
      const [newCount, active, monitoring, resolved, recovered, resolvedNew] = incidentRollup
        ? [incidentRollup.new, incidentRollup.active, incidentRollup.monitoring,
           incidentRollup.resolved, incidentRollup.recovered, incidentRollup.resolved_new]
        : await Promise.all([
        count(onDate(countOnly(), 'first_seen_at')),
        count(overlap(countOnly().in('status', groups.ACTIVE))),
        count(overlap(countOnly().eq('status', 'FIX_APPLIED'))),
        count(onDate(countOnly().in('status', ['RESOLVED', 'ARCHIVED']), 'resolved_at')),
        count(onDate(countOnly().eq('status', 'VERIFIED').is('fix_applied_at', null), 'verified_at')),
        count(onDate(onDate(countOnly().in('status', ['RESOLVED', 'ARCHIVED']), 'first_seen_at'), 'resolved_at')),
      ])
      return res.json({ ok: true, from, to, new: newCount, active, monitoring, resolved, recovered, resolved_new: resolvedNew,
        measured_at: new Date(now).toISOString() })
    }

    const size = 40
    let query = overlap(supabase.from('system_usage_incidents').select(
      'id,status,severity,feature,source_route,dependency,first_seen_at,last_seen_at,fix_applied_at,verified_at,resolved_at,archived_at,recurrence_count,fix_summary,fix_commit,fix_version',
      { count: 'exact' }
    ))
    query = status === 'ALL' ? query.in('status', statuses) : query.eq('status', status)
    if (severity !== 'all') query = query.eq('severity', severity)
    if (search.trim()) {
      // Escape the LIKE pattern first, then quote it for PostgREST's OR-filter grammar.
      const value = '%' + search.trim().replace(/[\\%_*]/g, c => '\\' + c) + '%'
      const literal = '"' + value.replace(/[\\"]/g, c => '\\' + c) + '"'
      const filters = ['feature', 'source_route', 'dependency', 'status', 'severity', 'fix_summary', 'fix_commit', 'fix_version']
        .map(column => column + '.ilike.' + literal)
      if (/^\d{1,15}$/.test(search)) filters.push('id.eq.' + search)
      query = query.or(filters.join(','))
    }
    query = order === 'recurrence' ? query.order('recurrence_count', { ascending: false })
      : order === 'oldest' ? query.order('first_seen_at', { ascending: true })
      : query.order('last_seen_at', { ascending: false })
    const { data, error, count: total } = await query.order('id', { ascending: false })
      .range((page - 1) * size, page * size - 1).abortSignal(signal)
    if (error || !Array.isArray(data) || !Number.isSafeInteger(total) || total < 0) throw new Error('List unavailable')
    return res.json({ ok: true, from, to, items: data, total, page, page_size: size,
      measured_at: new Date(now).toISOString() })
  } catch {
    return res.status(503).json({ ok: false, message: 'Problem Center data unavailable. Refresh to retry.' })
  }
})

router.get('/incidents', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    const incidents =
      await listSystemUsageIncidents({
        limit: req.query?.limit,
        from: req.query?.from,
        to: req.query?.to,
        status: req.query?.status,
        group: req.query?.group,
      })

    return res.status(200).json({
      ok: true,
      incidents,
    })
  } catch (error) {
    const message = String(
      error?.message ||
        'Failed to load System Control incidents.'
    )

    if (!isInvalidInput(message)) {
      console.error(
        'ADMIN_SYSTEM_CONTROL_INCIDENTS_ERROR:',
        error?.message || error
      )
    }

    return res
      .status(
        isInvalidInput(message)
          ? 400
          : 500
      )
      .json({
        ok: false,
        message,
      })
  }
})

router.get('/incidents/:incidentId', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    const incident = await getSystemUsageIncident(
      req.params.incidentId
    )

    return res.status(200).json({
      ok: true,
      incident,
    })
  } catch (error) {
    return incidentError(
      res,
      error,
      'Failed to load incident.'
    )
  }
})

router.post(
  '/incidents/:incidentId/fix',
  systemControlGuard, manageSystemControl,
  async (req, res) => {
    try {
      const incident = await applySystemUsageIncidentFix({
        incidentId: req.params.incidentId,
        fixSummary:
          req.body?.fix_summary ??
          req.body?.fixSummary,
        fixCommit:
          req.body?.fix_commit ??
          req.body?.fixCommit,
        fixVersion:
          req.body?.fix_version ??
          req.body?.fixVersion,
      })

      return res.status(200).json({
        ok: true,
        incident,
      })
    } catch (error) {
      return incidentError(
        res,
        error,
        'Failed to mark fix as applied.'
      )
    }
  }
)

router.post(
  '/incidents/:incidentId/verify',
  systemControlGuard, manageSystemControl,
  async (req, res) => {
    try {
      const incident = await verifySystemUsageIncident({
        incidentId: req.params.incidentId,
      })

      return res.status(200).json({
        ok: true,
        incident,
      })
    } catch (error) {
      return incidentError(
        res,
        error,
        'Failed to verify incident.'
      )
    }
  }
)

router.post(
  '/incidents/:incidentId/resolve',
  systemControlGuard, manageSystemControl,
  async (req, res) => {
    try {
      const incident = await resolveSystemUsageIncident({
        incidentId: req.params.incidentId,
        summary:
          req.body?.summary ??
          req.body?.resolution_summary ??
          req.body?.resolutionSummary,
      })

      return res.status(200).json({
        ok: true,
        incident,
      })
    } catch (error) {
      return incidentError(
        res,
        error,
        'Failed to resolve incident.'
      )
    }
  }
)

router.post(
  '/incidents/:incidentId/archive',
  systemControlGuard, manageSystemControl,
  async (req, res) => {
    try {
      const incident = await archiveSystemUsageIncident({
        incidentId: req.params.incidentId,
      })

      return res.status(200).json({
        ok: true,
        incident,
      })
    } catch (error) {
      return incidentError(
        res,
        error,
        'Failed to archive incident.'
      )
    }
  }
)

router.use('/database-io/download', databaseIoDownloadRoutes)
router.use('/database-io', databaseIoRoutes)
router.use('/telegram-promotion', systemControlGuard, viewSystemControl, telegramPromotionMonitorRoutes)
router.use('/publish-recovery', systemControlGuard, viewSystemControl, storyPublishRecoveryMonitorRoutes)
router.use('/publish-messages', systemControlGuard, viewSystemControl, storyPublishAdminMessagesRoutes)
router.use('/publish-diagnostics', storyPublishDiagnosticsReportRoutes)

router.get('/optimization-advisor', systemControlGuard, viewSystemControl, (req, res) => {
  return res.status(200).json({
    ok: true,
    optimization: getResourceOptimizationSnapshot({ limit: 40 }),
  })
})

export default router

