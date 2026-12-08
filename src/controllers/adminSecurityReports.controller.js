import { parseReportFilters, parseFindingPage, validateReportId } from '../services/securityReports/reportStorageContract.js'
import { validateSecurityReportActor } from '../services/securityReports/securityReportRpc.js'

const ERRORS = Object.freeze({
  SECURITY_EXPORT_JOB_NOT_FOUND: [404, 'Export job not found.'],
  SECURITY_EXPORT_NOT_READY: [409, 'Export is not ready or has expired.'],
  SECURITY_EXPORT_BUSY: [503, 'Export capacity reached. Retry later.'],
  SECURITY_EXPORT_DEFERRED: [503, 'Server is busy. Retry later.'],
  SECURITY_EXPORT_AUDIT_FAILED: [503, 'Export audit is unavailable.'],
  SECURITY_EXPORT_TOO_LARGE: [413, 'Export exceeds the size limit.'],
  SECURITY_EXPORT_SCOPE_TOO_LARGE: [413, 'Choose a smaller report range.'],
})

export function sendSecurityReportError(res, error) {
  if (res.destroyed || res.headersSent || res.writableEnded) return
  const known = Object.hasOwn(ERRORS, error?.code) ? ERRORS[error.code] : null
  const status = known?.[0] ?? (error instanceof TypeError ? 400 : 503)
  const message = known?.[1] ?? (status === 400 ? 'Invalid security report request.' : 'Security report data unavailable.')
  if (status === 503) res.set('Retry-After', '30')
  return res.status(status).json({ ok: false, code: known ? error.code : status === 400 ? 'SECURITY_REPORT_INVALID_REQUEST' : 'SECURITY_REPORT_UNAVAILABLE', message })
}

export function verifiedReportActor(req) {
  // Never accept an actor from request query, params, or body.
  return validateSecurityReportActor(req.admin?.admin_id)
}

export function requireReportRuntime(runtime, res) {
  if (runtime.snapshot().started === true) return true
  res.set('Retry-After', '30')
  res.status(503).json({ ok: false, code: 'SECURITY_REPORT_RUNTIME_INACTIVE', message: 'Security report runtime is not active.' })
  return false
}

export function createAdminSecurityReportsController(runtime) {
  if (!runtime?.queries || !runtime?.resolution || typeof runtime.snapshot !== 'function') throw new TypeError('Security report runtime required')
  return Object.freeze({
    async summary(req, res) {
      try {
        verifiedReportActor(req)
        const state = runtime.snapshot()
        return res.json(await runtime.queries.summary({ nextScheduledAt: state.started ? state.nextScheduledAt : null }))
      } catch (error) { return sendSecurityReportError(res, error) }
    },
    async list(req, res) {
      try {
        verifiedReportActor(req)
        return res.json(await runtime.queries.list(parseReportFilters(req.query)))
      } catch (error) { return sendSecurityReportError(res, error) }
    },
    async details(req, res) {
      try {
        verifiedReportActor(req)
        const id = validateReportId(req.params.reportId)
        const result = await runtime.queries.details(id, parseFindingPage(req.query))
        return result ? res.json(result) : res.status(404).json({ ok: false, code: 'SECURITY_REPORT_NOT_FOUND', message: 'Report not found.' })
      } catch (error) { return sendSecurityReportError(res, error) }
    },
    async resolve(req, res) {
      try {
        const actorId = verifiedReportActor(req)
        if (req.admin.role !== 'owner') return res.status(403).json({ ok: false, code: 'SECURITY_REPORT_OWNER_REQUIRED', message: 'Owner access required.' })
        if (!requireReportRuntime(runtime, res)) return
        if (req.body?.approved !== true || !['investigating', 'resolved'].includes(req.body?.state) || Object.keys(req.body).some(k => !['approved', 'state'].includes(k))) throw new TypeError('Explicit approval required')
        const result = await runtime.resolution.resolve({ reportId: validateReportId(req.params.reportId), findingId: validateReportId(req.params.findingId), state: req.body.state, actorId })
        const status = result.status === 'not_found' ? 404 : result.status === 'invalid_transition' ? 409 : 200
        return res.status(status).json({ ok: status === 200, status: result.status })
      } catch (error) { return sendSecurityReportError(res, error) }
    },
  })
}
