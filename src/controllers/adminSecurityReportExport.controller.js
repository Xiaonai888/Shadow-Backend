import { pipeline } from 'node:stream/promises'
import { EXPORT_POLICY, EXPORT_TYPES, parseExportScope, checkExportJobId } from '../services/securityReports/securityReportExportPolicy.js'
import { verifiedReportActor, requireReportRuntime, sendSecurityReportError } from './adminSecurityReports.controller.js'

export function createAdminSecurityReportExportController(runtime) {
  if (!runtime?.exports || typeof runtime.snapshot !== 'function') throw new TypeError('Security report export runtime required')
  return Object.freeze({
    async start(req, res) {
      try {
        const owner = verifiedReportActor(req)
        if (!requireReportRuntime(runtime, res)) return
        const scope = parseExportScope(req.body)
        return res.status(202).json({ ok: true, job: await runtime.exports.start(owner, scope) })
      } catch (error) { return sendSecurityReportError(res, error) }
    },
    async list(req, res) {
      try {
        const owner = verifiedReportActor(req)
        const raw = req.query?.limit ?? '10'
        if (typeof raw !== 'string' || !/^(?:[1-9]|10)$/.test(raw)) throw new TypeError('Invalid limit')
        return res.json({ ok: true, jobs: runtime.exports.list(owner, Number(raw)) })
      } catch (error) { return sendSecurityReportError(res, error) }
    },
    async status(req, res) {
      try {
        return res.json({ ok: true, job: runtime.exports.get(verifiedReportActor(req), checkExportJobId(req.params.jobId)) })
      } catch (error) { return sendSecurityReportError(res, error) }
    },
    async download(req, res) {
      let file
      try {
        const owner = verifiedReportActor(req), id = checkExportJobId(req.params.jobId)
        const job = runtime.exports.get(owner, id)
        file = await runtime.exports.acquireDownload(owner, id)
        if (!Object.hasOwn(EXPORT_TYPES, job.format) || file.contentType !== EXPORT_TYPES[job.format] || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > EXPORT_POLICY.maxBytes || file.size !== job.size_bytes) throw new Error('Invalid export file')
        if (res.destroyed) return
        res.set('Content-Type', file.contentType)
        res.set('Content-Length', String(file.size))
        res.set('Content-Disposition', `attachment; filename="shadow-security-report-${id}.${job.format}"`)
        res.status(200)
        await pipeline(file.stream, res)
        try { await file.recordDownloaded() } catch { console.warn('SECURITY_REPORT_DOWNLOAD_AUDIT_FAILED') }
      } catch (error) {
        if (!res.headersSent && !res.destroyed) {
          res.removeHeader('Content-Length'); res.removeHeader('Content-Type'); res.removeHeader('Content-Disposition')
          return sendSecurityReportError(res, error)
        }
      } finally {
        if (file) {
          // A stream may not have been started if validation failed or the client disconnected.
          file.stream.destroy()
          await file.close().catch(() => console.warn('SECURITY_REPORT_DOWNLOAD_CLOSE_FAILED'))
        }
      }
    },
  })
}
