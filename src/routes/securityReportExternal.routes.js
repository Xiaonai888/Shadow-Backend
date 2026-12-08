import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { EXTERNAL_SCAN_MAX_BYTES } from '../services/securityReports/securityReportExternalPolicy.js'
import { createSecurityReportExternalController } from '../controllers/securityReportExternal.controller.js'

// Mount at /api/internal/security-reports AFTER global ingress protections,
// BEFORE global express.json/urlencoded. The signature covers exact bytes.
// HTTPS terminates at the trusted production edge; do not trust arbitrary proxy headers here.
export function createSecurityReportExternalRouter(ingest) {
  const router = express.Router()
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, message: { ok: false, code: 'EXTERNAL_SCAN_RATE_LIMITED' } })
  const check = (req, res, next) => {
    if (ingest.enabled !== true) return res.status(503).json({ ok: false, code: 'EXTERNAL_SCAN_DISABLED' })
    if (!req.is('application/json') || (req.get('content-encoding') && req.get('content-encoding').toLowerCase() !== 'identity')) return res.status(415).json({ ok: false, code: 'EXTERNAL_SCAN_CONTENT_TYPE' })
    // Reject duplicate signature headers instead of accepting ambiguous values.
    const names = ['x-shadow-scan-repo', 'x-shadow-scan-timestamp', 'x-shadow-scan-signature']
    const raw = req.rawHeaders ?? []
    for (const name of names) {
      let count = 0
      for (let i = 0; i < raw.length; i += 2) if (String(raw[i]).toLowerCase() === name) count++
      if (count !== 1) return res.status(401).json({ ok: false, code: 'EXTERNAL_SCAN_AUTH_FAILED' })
    }
    return next()
  }
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff'); next() })
  router.post('/external-scan', limiter, check, express.raw({ type: 'application/json', limit: EXTERNAL_SCAN_MAX_BYTES, inflate: false }), createSecurityReportExternalController(ingest))
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    if (req.destroyed || res.destroyed) return
    const status = error?.type === 'entity.too.large' ? 413 : error?.type === 'encoding.unsupported' ? 415 : 400
    return res.status(status).json({ ok: false, code: 'EXTERNAL_SCAN_BODY_INVALID' })
  })
  return router
}
