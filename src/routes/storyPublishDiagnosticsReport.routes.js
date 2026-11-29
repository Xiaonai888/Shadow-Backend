import express from 'express'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { createRateLimit } from '../middleware/rateLimit.middleware.js'
import { getStoryPublishDiagnosticsReport, getStoryPublishDiagnosticsDetail, PublishDiagnosticsInputError } from '../services/storyPublishDiagnosticsReport.service.js'

const router = express.Router()
const systemControlGuard = createRateLimit({
  key: 'admin-system-control-routes',
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many System Control requests. Please try again later.',
})
const viewSystemControl = requireAdminPermission('system_control.view')

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  return next()
})

function handleError(res, error) {
  if (error instanceof PublishDiagnosticsInputError || error?.code === '22023') return res.status(400).json({ ok: false, message: 'Invalid diagnostics filters or trace ID.' })
  console.error('PUBLISH_DIAGNOSTICS_REPORT_FAILED', String(error?.code || 'UNKNOWN').slice(0, 40))
  return res.status(503).json({ ok: false, code: 'PUBLISH_DIAGNOSTICS_REPORT_UNAVAILABLE', message: 'Publish diagnostics are temporarily unavailable.' })
}

router.get('/', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    return res.json({ ok: true, ...await getStoryPublishDiagnosticsReport(req.query) })
  } catch (error) {
    return handleError(res, error)
  }
})

router.get('/:traceId/export', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    const report = await getStoryPublishDiagnosticsDetail(req.params.traceId)
    if (!report) return res.status(404).json({ ok: false, message: 'Diagnostics report not found.' })
    res.attachment(`publish-diagnostics-${req.params.traceId.toLowerCase()}.json`)
    return res.type('application/json').send(JSON.stringify(report, null, 2))
  } catch (error) {
    return handleError(res, error)
  }
})

router.get('/:traceId', systemControlGuard, viewSystemControl, async (req, res) => {
  try {
    const report = await getStoryPublishDiagnosticsDetail(req.params.traceId)
    if (!report) return res.status(404).json({ ok: false, message: 'Diagnostics report not found.' })
    return res.json({ ok: true, ...report })
  } catch (error) {
    return handleError(res, error)
  }
})

export default router
