import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import {
  getMyAuthorPreOrderAccess,
  listMyAuthorPreOrders,
  getMyAuthorPreOrder,
  createMyAuthorPreOrderDraft,
  updateMyAuthorPreOrderDraft,
  publishMyAuthorPreOrder,
} from '../controllers/authorPreOrder.controller.js'

const router = express.Router()

// Shared IP budget runs before authentication. Keep the account budgets below.
const preOrderIpLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'PRE_ORDER_RATE_LIMITED',
    message: 'Too many pre-order requests. Please try again shortly.',
  },
})

const requestLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: req => String(req.user?.user_id || ipKeyGenerator(req.ip)),
  message: {
    ok: false,
    code: 'PRE_ORDER_RATE_LIMITED',
    message: 'Too many pre-order requests. Please try again shortly.',
  },
})

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: req => String(req.user?.user_id || ipKeyGenerator(req.ip)),
  message: {
    ok: false,
    code: 'PRE_ORDER_WRITE_RATE_LIMITED',
    message: 'Too many pre-order changes. Please try again shortly.',
  },
})

router.get(
  '/me/pre-orders/access',
  preOrderIpLimiter,
  requireUser,
  requestLimiter,
  getMyAuthorPreOrderAccess
)

router.get('/me/pre-orders', preOrderIpLimiter, requireUser, requestLimiter, listMyAuthorPreOrders)
router.get('/me/pre-orders/:campaignId', preOrderIpLimiter, requireUser, requestLimiter, getMyAuthorPreOrder)
router.post('/me/pre-orders', preOrderIpLimiter, requireUser, requestLimiter, writeLimiter, createMyAuthorPreOrderDraft)
router.put('/me/pre-orders/:campaignId', preOrderIpLimiter, requireUser, requestLimiter, writeLimiter, updateMyAuthorPreOrderDraft)
router.post('/me/pre-orders/:campaignId/publish', preOrderIpLimiter, requireUser, requestLimiter, writeLimiter, publishMyAuthorPreOrder)

// Preserve the original authentication/account guard for unmatched requests
// that continue to other routers mounted at /api/author-store.
router.use(requireUser, requestLimiter)

export default router
