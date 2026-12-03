import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { requireAdmin } from '../middleware/auth.middleware.js'
import { requireUser } from '../middleware/user.middleware.js'
import { supabase } from '../config/supabase.js'
import { createReceiptR2 } from '../services/payment-receipt/receiptR2.service.js'
import { createReceiptReview } from '../services/payment-receipt/receiptReview.service.js'

// Mount at /api/payment-receipt-review after integration. No image response body.
const router = express.Router()
let r2
const service = createReceiptReview({
  db: supabase,
  r2: () => r2 ??= createReceiptR2(),
  expectedOutlet: process.env.RECEIPT_ABA_EXPECTED_OUTLET,
})

const opt = {
  windowMs: 60000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { ok: false, code: 'RECEIPT_RATE_LIMITED' },
}

// One shared IP budget, applied explicitly once per route before authentication.
const edge = rateLimit({ ...opt, limit: 60 })
const admin = rateLimit({
  ...opt,
  limit: 30,
  keyGenerator: r => String(r.admin?.admin_id ?? r.admin?.id ?? r.admin?.sub ?? 'unknown'),
})
const author = rateLimit({
  ...opt,
  limit: 30,
  keyGenerator: r => String(r.user?.user_id ?? 'unknown'),
})

const actor = r => String(r.admin?.admin_id ?? r.admin?.id ?? r.admin?.sub ?? '')
const page = r => Number(r.query.page ?? 1)

// Apply private response headers even to rejected/rate-limited requests.
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  res.vary('Authorization')
  next()
})

function requireReceiptEnabled(req, res, next) {
  if (process.env.PAYMENT_RECEIPT_ENABLED !== 'true') {
    return res.status(404).json({ ok: false, code: 'RECEIPT_DISABLED' })
  }
  next()
}

const handle = fn => async (req, res) => {
  try {
    return res.json({ ok: true, ...await fn(req) })
  } catch (e) {
    const known = /^RECEIPT_[A-Z0-9_]+$/.test(e?.code ?? '') &&
      Number.isInteger(e?.statusCode) && e.statusCode >= 400 && e.statusCode < 600
    if (!known) console.error('RECEIPT_REVIEW_FAILED', String(e?.name ?? 'Error'))
    return res.status(known ? e.statusCode : 503).json({
      ok: false,
      code: known ? e.code : 'RECEIPT_REVIEW_UNAVAILABLE',
    })
  }
}

function requireReviewJson(req, res, next) {
  if (!req.is('application/json') ||
      (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')) {
    return res.status(415).json({ ok: false, code: 'RECEIPT_JSON_ONLY' })
  }
  if (Number(req.headers['content-length'] ?? 0) > 4096) {
    return res.status(413).json({ ok: false, code: 'RECEIPT_JSON_TOO_LARGE' })
  }
  next()
}

router.get('/admin', edge, requireReceiptEnabled, requireAdmin, admin,
  handle(r => service.adminList(actor(r), page(r))))
router.get('/admin/:submissionId', edge, requireReceiptEnabled, requireAdmin, admin,
  handle(r => service.adminDetail(actor(r), r.params.submissionId)))
router.get('/admin/:submissionId/image', edge, requireReceiptEnabled, requireAdmin, admin,
  handle(r => service.adminImage(actor(r), r.params.submissionId)))
router.post('/admin/:submissionId/review', edge, requireReceiptEnabled, requireAdmin, admin,
  requireReviewJson,
  express.json({ limit: '4kb', inflate: false }),
  handle(r => {
    if (Buffer.byteLength(JSON.stringify(r.body ?? null)) > 4096) {
      throw Object.assign(new Error(), { code: 'RECEIPT_JSON_TOO_LARGE', statusCode: 413 })
    }
    return service.adminReview(actor(r), r.params.submissionId, r.body)
  }))

router.get('/author/:conversationId', edge, requireReceiptEnabled, requireUser, author,
  handle(r => service.authorList(r.user.user_id, r.params.conversationId, page(r))))
router.get('/author/:conversationId/:submissionId', edge, requireReceiptEnabled, requireUser, author,
  handle(r => service.authorDetail(r.user.user_id, r.params.conversationId, r.params.submissionId)))
router.get('/author/:conversationId/:submissionId/image', edge, requireReceiptEnabled, requireUser, author,
  handle(r => service.authorImage(r.user.user_id, r.params.conversationId, r.params.submissionId)))

router.use((e, r, s, n) => {
  if (s.headersSent) return n(e)
  return s.status(e?.status === 413 ? 413 : 400).json({
    ok: false,
    code: e?.status === 413 ? 'RECEIPT_JSON_TOO_LARGE' : 'RECEIPT_INVALID_JSON',
  })
})

export default router
