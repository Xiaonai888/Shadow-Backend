import { createSecurityReportRpc, validateSecurityReportActor } from './securityReportRpc.js'
const FORMATS = new Set(['xlsx','zip'])
const ACTIONS = new Set(['requested','running','deferred','ready','failed','downloaded','expired'])
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
// Generate eventId once in the trusted job service; reuse on retry for idempotency.
// No file paths, raw logs, credentials or arbitrary payloads are sent to SQL.
export function createSecurityReportExportAuditRepository(db) {
  const call = createSecurityReportRpc(db)
  return Object.freeze({
    async record({ eventId, jobId, actorId, format, action, sizeBytes = null } = {}, options = {}) {
      if (typeof eventId !== 'string' || !UUID.test(eventId)) throw new TypeError('Invalid export audit event ID')
      if (typeof jobId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(jobId)) throw new TypeError('Invalid export job ID')
      validateSecurityReportActor(actorId)
      if (!FORMATS.has(format) || !ACTIONS.has(action)) throw new TypeError('Invalid export audit operation')
      if ((sizeBytes !== null && (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > 33554432)) || (['ready','downloaded'].includes(action) && sizeBytes === null)) throw new TypeError('Invalid export size')
      const inserted = await call('shadow_record_security_export_audit_v1', {
        p_id: eventId, p_job_id: jobId, p_actor_id: actorId, p_format: format, p_action: action, p_size_bytes: sizeBytes,
      }, options)
      if (typeof inserted !== 'boolean') throw new Error('Invalid export audit result')
      return { inserted }
    },
  })
}
