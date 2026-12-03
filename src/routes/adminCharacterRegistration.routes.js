import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { getAdminCharacterRegistrationOverview } from '../services/adminCharacterRegistration.service.js'

const router = express.Router()
const common = { windowMs: 60000, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { ok: false, code: 'ADMIN_CHARACTER_RATE_LIMIT', message: 'Too many requests. Please retry shortly.' } }
const ipLimit = rateLimit({ ...common, limit: 120 })
const adminLimit = rateLimit({ ...common, limit: 30,
  keyGenerator: req => String(req.admin?.admin_id || req.admin?.id || req.admin?.user_id || ipKeyGenerator(req.ip)) })

router.get('/', ipLimit, requireAdminPermission('income.view'), adminLimit, async (req,res) => {
  res.set('Cache-Control','private, no-store')
  try {
    return res.json(await getAdminCharacterRegistrationOverview(req.query))
  } catch (error) {
    return res.status(503).json({ ok:false, code:'ADMIN_CHARACTER_REGISTRATION_UNAVAILABLE',
      message:'Character Registration monitoring is temporarily unavailable.' })
  }
})

export default router
