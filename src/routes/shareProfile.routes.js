import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import {
  deleteShareProfileCustomImage,
  initShareProfileCustomImage,
  finalizeShareProfileCustomImage,
} from '../controllers/shareProfile.controller.js'
import { requireUser } from '../middleware/user.middleware.js'

const router = express.Router()
const shareProfileSafetyLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) =>
    req.spamGuard?.identity_type === 'account' && req.spamGuard.guard_key
      ? req.spamGuard.guard_key
      : ipKeyGenerator(req.ip),
  message: { ok: false, code: 'SHARE_PROFILE_RATE_LIMIT', message: 'Too many profile image requests. Please retry shortly.' },
})
const directInitLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: req => `user:${req.user?.user_id}`,
  message: { ok: false, code: 'SHARE_PROFILE_UPLOAD_LIMIT', message: 'Too many image uploads. Please retry shortly.' },
})
router.post('/custom-image/init', shareProfileSafetyLimit, requireUser, directInitLimit, initShareProfileCustomImage)
router.post('/custom-image/finalize', shareProfileSafetyLimit, requireUser, finalizeShareProfileCustomImage)
router.post('/custom-image', shareProfileSafetyLimit, requireUser, (req, res) => res.status(410).json({
  ok: false, code: 'LEGACY_MEDIA_UPLOAD_DISABLED', message: 'Please refresh the application to upload directly to Cloudflare.',
}))
router.delete('/custom-image', shareProfileSafetyLimit, requireUser, deleteShareProfileCustomImage)
router.use((error, req, res, next) => {
  if (error) return res.status(error.statusCode || 400).json({ ok: false, message: error.message || 'Invalid profile image request' })
  return next()
})
export default router
