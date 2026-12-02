import express from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import { requireAdmin } from '../middleware/auth.middleware.js'
import {
  getPublicTaskCenterVersion,
  getPublicTaskCenterSettings,
  getAdminTaskCenterSettings,
  getAdminReadingMissions,
  createAdminReadingMission,
  updateAdminReadingMission,
  deleteAdminReadingMission,
  updateAdminReadingTask,
  updateAdminTaskCenterCover,
  updateAdminReadingMissionMode,
  rotateAdminTaskCenterAutoStories,
  runTaskCenterAutoRotation,
  getAdminReaderActivity,
} from '../controllers/adminTaskCenter.controller.js'
import {
  getAdminInternationalReadingMissions,
  createAdminInternationalReadingMission,
  updateAdminInternationalReadingMission,
  deleteAdminInternationalReadingMission,
  updateAdminInternationalReadingMissionMode,
  rotateAdminInternationalReadingMissions,
} from '../controllers/adminTaskCenterInternational.controller.js'
import { getAdminTaskCenterSelectionHistory } from '../controllers/adminTaskCenterSelectionHistory.controller.js'


const router = express.Router()

const taskCenterPublicLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 1200,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'TASK_CENTER_PUBLIC_RATE_LIMIT',
    message: 'Too many Task Center requests. Please retry shortly.',
  },
})

const adminTaskCenterPreAuthIpLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'ADMIN_TASK_CENTER_IP_RATE_LIMIT',
    message: 'Too many Task Center requests from this IP. Please retry shortly.',
  },
})

const adminTaskCenterIdentity = (req) => String(
  req.admin?.admin_id ||
  req.admin?.id ||
  req.admin?.sub ||
  req.admin?.email ||
  ipKeyGenerator(req.ip)
)

const adminTaskCenterReadLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: adminTaskCenterIdentity,
  message: {
    ok: false,
    code: 'ADMIN_TASK_CENTER_READ_RATE_LIMIT',
    message: 'Too many Task Center requests. Please retry shortly.',
  },
})

const adminTaskCenterWriteLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: adminTaskCenterIdentity,
  message: {
    ok: false,
    code: 'ADMIN_TASK_CENTER_WRITE_RATE_LIMIT',
    message: 'Too many Task Center changes. Please retry shortly.',
  },
})

const taskCenterAutoRunLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'TASK_CENTER_AUTO_RUN_RATE_LIMIT',
    message: 'Too many Task Center rotation requests. Please retry shortly.',
  },
})

function requireDirectCoverJson(req, res, next) {
  if (!req.is('application/json')) {
    return res.status(415).json({
      ok: false,
      code: 'LEGACY_MEDIA_UPLOAD_DISABLED',
      message: 'Cloudflare direct upload is required.',
    })
  }
  return next()
}

router.get('/public/version', taskCenterPublicLimit, getPublicTaskCenterVersion)
router.get('/public', taskCenterPublicLimit, getPublicTaskCenterSettings)
router.get('/admin', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterReadLimit, getAdminTaskCenterSettings)
router.get('/admin/reader-activity', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterReadLimit, getAdminReaderActivity)
router.get('/admin/selection-history', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterReadLimit, getAdminTaskCenterSelectionHistory)
router.get('/admin/reading-missions', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterReadLimit, getAdminReadingMissions)
router.post('/admin/reading-missions', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, createAdminReadingMission)
router.put('/admin/reading-missions/:missionId', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, updateAdminReadingMission)
router.delete('/admin/reading-missions/:missionId', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, deleteAdminReadingMission)
router.get('/admin/international/reading-missions', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterReadLimit, getAdminInternationalReadingMissions)
router.post('/admin/international/reading-missions', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, createAdminInternationalReadingMission)
router.put('/admin/international/reading-missions/:missionId', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, updateAdminInternationalReadingMission)
router.delete('/admin/international/reading-missions/:missionId', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, deleteAdminInternationalReadingMission)
router.put('/admin/international/reading-mode', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, updateAdminInternationalReadingMissionMode)
router.post('/admin/international/auto-rotate', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, rotateAdminInternationalReadingMissions)
router.put('/admin/reading-task', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, updateAdminReadingTask)
router.put('/admin/reading-mode', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, updateAdminReadingMissionMode)
router.post('/admin/auto-rotate', adminTaskCenterPreAuthIpLimit, requireAdmin, adminTaskCenterWriteLimit, rotateAdminTaskCenterAutoStories)
router.post('/auto-rotate/run', taskCenterAutoRunLimit, runTaskCenterAutoRotation)

router.put(
  '/admin/cover',
  adminTaskCenterPreAuthIpLimit,
  requireAdmin,
  adminTaskCenterWriteLimit,
  requireDirectCoverJson,
  updateAdminTaskCenterCover
)

export default router
