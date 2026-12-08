// Shared bounded RPC adapter for trusted server-side security-report operations.
const RPC_NAMES = new Set([
  'shadow_resolve_security_finding_v1',
  'shadow_cleanup_security_reports_v1',
  'shadow_record_security_export_audit_v1',
  'shadow_cleanup_security_export_audit_v1',
  'shadow_security_report_metadata_v2',
])
export function validateSecurityReportActor(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new TypeError('Invalid verified admin identity')
  return value
}
export function createSecurityReportRpc(db) {
  if (typeof db?.rpc !== 'function') throw new TypeError('Security report database required')
  return async function call(name, args = {}, { signal } = {}) {
    if (!RPC_NAMES.has(name)) throw new TypeError('Unsupported security report operation')
    signal?.throwIfAborted()
    const deadline = AbortSignal.timeout(10_000)
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
    try {
      const query = db.rpc(name, args)
      if (typeof query?.abortSignal !== 'function') throw new Error('Cancellation unavailable')
      const { data, error } = await query.abortSignal(requestSignal)
      requestSignal.throwIfAborted()
      if (error) throw new Error('RPC rejected')
      return data
    } catch {
      // Never expose database error text, SQL, or credentials to callers.
      throw Object.assign(new Error('Security report operation unavailable'), { code: 'SECURITY_REPORT_RPC_FAILED' })
    }
  }
}
