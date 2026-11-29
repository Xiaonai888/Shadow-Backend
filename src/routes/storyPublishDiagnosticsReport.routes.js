import express from 'express'
import { adminHasPermission } from '../middleware/adminPermission.middleware.js'
import { getStoryPublishDiagnosticsReport, getStoryPublishDiagnosticsDetail, PublishDiagnosticsInputError } from '../services/storyPublishDiagnosticsReport.service.js'

const router = express.Router()

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  if (!req.admin) return res.status(401).json({ ok: false, message: 'Admin authentication required.' })
  if (!adminHasPermission(req.admin, 'system_control.view')) return res.status(403).json({ ok: false, message: 'System Control permission required.' })
  return next()
})

function handleError(res, error) {
  if (error instanceof PublishDiagnosticsInputError || error?.code === '22023') return res.status(400).json({ ok: false, message: 'Invalid diagnostics filters or trace ID.' })
  console.error('PUBLISH_DIAGNOSTICS_REPORT_FAILED', String(error?.code || 'UNKNOWN').slice(0, 40))
  return res.status(503).json({ ok: false, code: 'PUBLISH_DIAGNOSTICS_REPORT_UNAVAILABLE', message: 'Publish diagnostics are temporarily unavailable.' })
}

router.get('/', async (req, res) => {
  try {
    return res.json({ ok: true, ...await getStoryPublishDiagnosticsReport(req.query) })
  } catch (error) {
    return handleError(res, error)
  }
})

router.get('/:traceId/export', async (req, res) => {
  try {
    const report = await getStoryPublishDiagnosticsDetail(req.params.traceId)
    if (!report) return res.status(404).json({ ok: false, message: 'Diagnostics report not found.' })
    res.attachment(`publish-diagnostics-${req.params.traceId.toLowerCase()}.json`)
    return res.type('application/json').send(JSON.stringify(report, null, 2))
  } catch (error) {
    return handleError(res, error)
  }
})

router.get('/:traceId', async (req, res) => {
  try {
    const report = await getStoryPublishDiagnosticsDetail(req.params.traceId)
    if (!report) return res.status(404).json({ ok: false, message: 'Diagnostics report not found.' })
    return res.json({ ok: true, ...report })
  } catch (error) {
    return handleError(res, error)
  }
})

export default router
