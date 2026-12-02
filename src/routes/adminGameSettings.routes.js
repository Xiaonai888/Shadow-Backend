import express from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import { requireAdmin } from '../middleware/auth.middleware.js'
import {
  getAdminGames,
  updateAdminGame,
  uploadAdminGameProfile,
} from '../controllers/gameSettings.controller.js'

const router = express.Router()
const gameSettingsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(
    req.admin?.admin_id || req.admin?.id || req.admin?.sub || req.admin?.email || ipKeyGenerator(req.ip)
  ),
  message: {
    ok: false,
    message: 'Too many requests. Please try again later.',
  },
})

function requireDirectProfileJson(req, res, next) {
  if (!req.is('application/json')) {
    return res.status(415).json({
      ok: false,
      code: 'LEGACY_MEDIA_UPLOAD_DISABLED',
      message: 'Cloudflare direct upload is required.',
    })
  }
  return next()
}

router.get('/', requireAdmin, gameSettingsLimiter, getAdminGames)
router.patch('/:gameKey', requireAdmin, gameSettingsLimiter, updateAdminGame)
router.post(
  '/:gameKey/profile',
  requireAdmin,
  gameSettingsLimiter,
  requireDirectProfileJson,
  uploadAdminGameProfile
)

export default router
