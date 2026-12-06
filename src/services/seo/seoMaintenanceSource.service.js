import { SEO_MAINTENANCE_LIMITS, SEO_MAINTENANCE_RPC, maintenanceError, validateMaintenanceJob, validateMaintenanceReply } from './seoMaintenancePolicy.service.js'

// The caller injects the existing service-role client; no credential or work on import.
export function createSeoMaintenanceSource(supabase) {
  if (!supabase || typeof supabase.rpc !== 'function') throw maintenanceError('SEO_MAINTENANCE_CLIENT_REQUIRED')
  let active = false
  return Object.freeze({
    async execute(input) {
      const job = validateMaintenanceJob(input)
      if (active) throw maintenanceError('SEO_MAINTENANCE_BUSY')
      active = true
      try {
        const args = job.mode === 'begin' ? {} : job.mode === 'prune' ? { p_ack_revision: job.ackRevision, p_limit: job.batchSize } : { p_limit: job.batchSize }
        const builder = supabase.rpc(SEO_MAINTENANCE_RPC[job.mode], args)
        if (typeof builder?.abortSignal !== 'function') throw maintenanceError('SEO_MAINTENANCE_TRANSPORT_INVALID')
        const signal = AbortSignal.timeout(SEO_MAINTENANCE_LIMITS.timeoutMs)
        const result = await builder.abortSignal(signal)
        if (signal.aborted || !result || result.error || result.data == null) throw maintenanceError('SEO_MAINTENANCE_UNAVAILABLE')
        return validateMaintenanceReply(job.mode, result.data, job.batchSize, job.ackRevision)
      } catch (error) {
        // Do not expose SQL errors, credentials, raw rows or payloads. A timeout
        // does not prove that PostgreSQL rolled back. Never retry here.
        if (['SEO_MAINTENANCE_INVALID_REPLY','SEO_MAINTENANCE_TRANSPORT_INVALID'].includes(error?.code)) throw maintenanceError(error.code)
        throw maintenanceError('SEO_MAINTENANCE_UNAVAILABLE')
      } finally { active = false }
    },
  })
}
