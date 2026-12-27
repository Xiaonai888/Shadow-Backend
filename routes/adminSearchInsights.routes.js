import { getAdminProtectionHistory } from '../controllers/adminProtectionHistory.controller.js'
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import {
  getAdminSearchInsights,
  mergeAdminSearchGroups,
  renameAdminSearchGroup,
  setAdminSearchGroupIgnored,
  splitAdminSearchGroupAlias,
} from '../controllers/adminSearchInsights.controller.js'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { getEpisodeViewReport } from '../services/episodeViewReport.service.js'
import { getProtectionReport } from '../services/protectionReport.service.js'
import { getPassiveRequestSnapshot } from '../services/passiveRequestMonitor.service.js'
import { getResourceOptimizationEvidenceSnapshot } from '../services/resourceOptimizationEvidence.service.js'

const router = express.Router()

const viewSearchInsights = requireAdminPermission(
  'task_center.view'
)

const adminSearchReadLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.admin.admin_id),
  message: {
    ok: false,
    code: 'ADMIN_SEARCH_READ_RATE_LIMIT',
    message: 'Too many search insight requests. Please retry shortly.',
  },
})

const adminSearchWriteLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.admin.admin_id),
  message: {
    ok: false,
    code: 'ADMIN_SEARCH_WRITE_RATE_LIMIT',
    message: 'Too many search insight changes. Please retry shortly.',
  },
})

router.get('/', viewSearchInsights, adminSearchReadLimit, getAdminSearchInsights)
router.get('/view-integrity', viewSearchInsights, adminSearchReadLimit, getEpisodeViewReport)
// Separate report permission; use existing read guard and report cache.
// No probe requests or database queries are made to build this report.
router.get('/protection-report/history', requireAdminPermission('system_control.view'), adminSearchReadLimit, getAdminProtectionHistory)
router.get('/protection-report', requireAdminPermission('system_control.view'), adminSearchReadLimit, (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  const raw = req.query.minutes ?? '60'
  if (typeof raw !== 'string' || !['15','60'].includes(raw)) return res.status(400).json({ ok: false, message: 'Choose 15 or 60 minutes.' })
  try {
    const report = getProtectionReport(Number(raw), {
      diagnosticEnabled: String(process.env.TRAFFIC_DIAGNOSTIC_ENABLED ?? 'true').trim().toLowerCase() !== 'false',
      memberEnabled: process.env.SHADOW_MEMBER_CONTENT_PROTECTION_ENABLED === 'true',
      readExisting: (now, minutes) => {
        const from = Math.floor(now / 60_000) * 60_000 - (minutes - 1) * 60_000
        return {
          passive: getPassiveRequestSnapshot({ now, minutes, from, to: now + 1, limit: 60 }),
          optimization: getResourceOptimizationEvidenceSnapshot({ now, from, to: now + 1, limit: 120 }),
        }
      },
    })
    return res.json({ ok: true, report })
  } catch {
    return res.status(500).json({ ok: false, message: 'Protection report unavailable.' })
  }
})
router.patch(
  '/groups/:groupId/rename',
  viewSearchInsights,
  adminSearchWriteLimit,
  renameAdminSearchGroup
)
router.patch(
  '/groups/:groupId/ignore',
  viewSearchInsights,
  adminSearchWriteLimit,
  setAdminSearchGroupIgnored
)
router.post(
  '/groups/:groupId/merge',
  viewSearchInsights,
  adminSearchWriteLimit,
  mergeAdminSearchGroups
)
router.post(
  '/groups/:groupId/split',
  viewSearchInsights,
  adminSearchWriteLimit,
  splitAdminSearchGroupAlias
)

export default router
