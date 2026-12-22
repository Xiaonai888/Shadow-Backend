import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { getAdminDistributionAnalytics } from '../controllers/adminDistributionAnalytics.controller.js'

const router = express.Router()
const limit = rateLimit({ windowMs: 60000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false })
router.get('/', limit, requireAdminPermission('readers.view'), getAdminDistributionAnalytics)
export default router
