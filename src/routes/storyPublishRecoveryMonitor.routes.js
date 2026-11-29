import express from 'express'
import { getPublishRecoveryMonitor, PublishRecoveryReportInputError } from '../services/storyPublishRecoveryMonitor.service.js'

const router = express.Router()

router.get('/', async (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  if (!req.admin) return res.status(401).json({ ok: false, message: 'Admin authentication required.' })
  try {
    return res.json({ ok: true, ...await getPublishRecoveryMonitor(req.query) })
  } catch (error) {
    if (error instanceof PublishRecoveryReportInputError) return res.status(400).json({ ok: false, message: error.message })
    console.error('PUBLISH_RECOVERY_MONITOR_FAILED', String(error?.code || 'UNKNOWN').slice(0, 40))
    return res.status(503).json({ ok: false, code: 'PUBLISH_RECOVERY_MONITOR_UNAVAILABLE', message: 'Publish recovery monitoring data is unavailable.' })
  }
})

export default router
