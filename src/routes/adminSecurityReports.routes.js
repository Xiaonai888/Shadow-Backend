import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { createAdminSecurityReportsController } from '../controllers/adminSecurityReports.controller.js'
import { createAdminSecurityReportExportController } from '../controllers/adminSecurityReportExport.controller.js'

const NO_STORE = (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  res.set('X-Content-Type-Options', 'nosniff')
  next()
}
const limiter = (limit, keyGenerator) => rateLimit({ windowMs: 60_000, limit, standardHeaders: 'draft-7', legacyHeaders: false, ...(keyGenerator ? { keyGenerator } : {}), message: { ok: false, code: 'SECURITY_REPORT_RATE_LIMITED', message: 'Too many security report requests.' } })
const adminIdentity = req => String(req.admin.admin_id)
const ownerOrAdmin = (req, res, next) => ['owner', 'admin'].includes(req.admin?.role) && typeof req.admin.admin_id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(req.admin.admin_id) ? next() : res.status(403).json({ ok: false, code: 'SECURITY_REPORT_ACCESS_DENIED' })

// Mount once at /api/admin/security-reports after existing global protections.
// All routes use verified current account + device/session checks and existing permission.
// No new guard registration; no side effects at import.
export function createAdminSecurityReportsRouter(runtime) {
  const router = express.Router()
  const reports = createAdminSecurityReportsController(runtime)
  const exports = createAdminSecurityReportExportController(runtime)
  const view = requireAdminPermission('system_control.view')
  const preRead = limiter(120), preWrite = limiter(12), preDownload = limiter(12)
  const read = limiter(60, adminIdentity), write = limiter(4, adminIdentity), download = limiter(6, adminIdentity)
  router.use(NO_STORE)
  // Fixed export paths must precede the dynamic report ID path.
  router.get('/summary', preRead, view, ownerOrAdmin, read, reports.summary)
  router.get('/export-jobs', preRead, view, ownerOrAdmin, read, exports.list)
  router.post('/export-jobs', preWrite, view, ownerOrAdmin, write, exports.start)
  router.get('/export-jobs/:jobId', preRead, view, ownerOrAdmin, read, exports.status)
  router.get('/export-jobs/:jobId/download', preDownload, view, ownerOrAdmin, download, exports.download)
  router.post('/:reportId/findings/:findingId/resolve', preWrite, view, ownerOrAdmin, write, reports.resolve)
  router.get('/', preRead, view, ownerOrAdmin, read, reports.list)
  router.get('/:reportId', preRead, view, ownerOrAdmin, read, reports.details)
  return router
}
