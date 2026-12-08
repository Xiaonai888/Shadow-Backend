import { createSecurityReportRpc } from './securityReportRpc.js'
const FIELDS = ['reports_deleted', 'resolution_audit_deleted', 'cleanup_audit_deleted']
function validCount(n, max) { return Number.isInteger(n) && n >= 0 && n <= max }
// One explicit bounded batch, no timer and no GET side effects.
// Future runtime must invoke once per daily maintenance window and track failures.
// SQL owns retention, unresolved-report protection, and concurrency locks.
export function createSecurityReportCleanupService({ db, canCleanup, limit = 25 } = {}) {
  if (typeof canCleanup !== 'function' || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid cleanup configuration')
  const call = createSecurityReportRpc(db)
  let active = false
  return Object.freeze({
    async runOnce({ signal } = {}) {
      if (active) return { status: 'busy' }
      active = true
      try {
        signal?.throwIfAborted()
        if (await canCleanup() !== true) return { status: 'deferred' }
        const result = await call('shadow_cleanup_security_reports_v1', { p_limit: limit }, { signal })
        if (!result || !['completed','busy'].includes(result.status) || !FIELDS.every(k => validCount(result[k], limit)) || (result.status === 'busy' && FIELDS.some(k => result[k] !== 0))) throw new Error('Invalid cleanup result')
        const counts = Object.fromEntries(FIELDS.map(k => [k, result[k]]))
        if (result.status === 'busy') return { status: 'busy', ...counts }
        if (await canCleanup() !== true) return { status: 'partial', ...counts, export_audit_deleted: null }
        // Each RPC is atomic separately. Never claim rollback if the second call fails.
        try {
          const removed = await call('shadow_cleanup_security_export_audit_v1', { p_limit: limit }, { signal })
          if (!validCount(removed, limit)) throw new Error('Invalid export cleanup result')
          // SQL returns zero both for no expired rows and lock contention.
          return { status: 'completed', ...counts, export_audit_deleted: removed, export_cleanup_lock_unknown: removed === 0 }
        } catch {
          return { status: 'partial', ...counts, export_audit_deleted: null }
        }
      } finally { active = false }
    },
  })
}
