import express from 'express'
import { listStoryPublishAdminMessages, markStoryPublishAdminMessageRead, PublishAdminMessageInputError } from '../services/storyPublishAdminMessages.service.js'

const router = express.Router()

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  if (!req.admin) return res.status(401).json({ ok: false, message: 'Admin authentication required.' })
  if (req.admin.role !== 'owner') return res.status(403).json({ ok: false, message: 'Owner access required.' })
  next()
})

function handleError(res, error) {
  if (error instanceof PublishAdminMessageInputError) return res.status(400).json({ ok: false, message: error.message })
  if (error?.code === '42501') return res.status(403).json({ ok: false, message: 'Owner access required.' })
  console.error('PUBLISH_ADMIN_MESSAGES_FAILED', String(error?.code || 'UNKNOWN').slice(0, 40))
  return res.status(503).json({ ok: false, code: 'PUBLISH_ADMIN_MESSAGES_UNAVAILABLE', message: 'System messages are temporarily unavailable.' })
}

router.get('/', async (req, res) => {
  try {
    return res.json({ ok: true, ...await listStoryPublishAdminMessages(req.admin, req.query) })
  } catch (error) {
    return handleError(res, error)
  }
})

router.post('/:alertId/read', async (req, res) => {
  try {
    const found = await markStoryPublishAdminMessageRead(req.admin, req.params.alertId)
    if (!found) return res.status(404).json({ ok: false, message: 'System message not found.' })
    return res.json({ ok: true })
  } catch (error) {
    return handleError(res, error)
  }
})

export default router
