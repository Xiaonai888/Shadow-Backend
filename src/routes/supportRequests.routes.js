import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { requireAdmin } from '../middleware/auth.middleware.js'
import { requireUser } from '../middleware/user.middleware.js'
import {
  initSupportRequestScreenshot,
  createSupportRequest,
  deleteAdminSupportRequest,
  getAdminSupportRequest,
  getMySupportRequest,
  listAdminSupportRequests,
  listMySupportRequests,
  streamSupportScreenshot,
  updateAdminSupportRequest,
} from '../controllers/supportRequests.controller.js'

const router = express.Router()
const supportScreenshotLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 180,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})
// Shared IP-based protection before user authentication.
const supportUserPreAuthLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 180,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})
const supportReadLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.user_id || req.user?.id || req.user?.session_id || 'unauthenticated'),
})
const supportCreateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.user_id || req.user?.id || req.user?.session_id || 'unauthenticated'),
})
const supportInitLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.user_id || req.user?.id || req.user?.session_id || 'unauthenticated'),
})
const supportAdminReadLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.admin?.admin_id || req.admin?.id || req.admin?.user_id || req.admin?.sub || 'unauthenticated'),
})
const supportAdminWriteLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.admin?.admin_id || req.admin?.id || req.admin?.user_id || req.admin?.sub || 'unauthenticated'),
})
const supportAdminDeletePreAuthLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})
const supportAdminPreAuthLimit = rateLimit({ windowMs: 60000, limit: 600, standardHeaders: 'draft-8', legacyHeaders: false })

function requireJson(req, res, next) {
  if (req.is('application/json')) return next()
  return res.status(415).json({
    ok: false,
    code: 'LEGACY_MEDIA_UPLOAD_DISABLED',
    message: 'Please refresh the application to use direct screenshot upload.',
  })
}

router.get('/screenshot/:requestId', supportScreenshotLimit, streamSupportScreenshot)
router.post('/requests/screenshot/init', supportUserPreAuthLimit, requireUser, supportInitLimit, requireJson, initSupportRequestScreenshot)
router.post('/requests', supportUserPreAuthLimit, requireUser, supportCreateLimit, requireJson, createSupportRequest)
router.get('/requests', supportUserPreAuthLimit, requireUser, supportReadLimit, listMySupportRequests)
router.get('/requests/:requestId', supportUserPreAuthLimit, requireUser, supportReadLimit, getMySupportRequest)
router.get('/admin/requests', supportAdminPreAuthLimit, requireAdmin, supportAdminReadLimit, listAdminSupportRequests)
router.get('/admin/requests/:requestId', supportAdminPreAuthLimit, requireAdmin, supportAdminReadLimit, getAdminSupportRequest)
router.patch('/admin/requests/:requestId', supportAdminPreAuthLimit, requireAdmin, supportAdminWriteLimit, updateAdminSupportRequest)
router.delete('/admin/requests/:requestId', supportAdminPreAuthLimit, supportAdminDeletePreAuthLimit, requireAdmin, supportAdminWriteLimit, deleteAdminSupportRequest)

export default router
