import { exactFields, validSeoSourceRevision, SEO_SOURCE_LIMIT } from './seoSourcePolicy.service.js'

// Private maintenance only; no web request, automatic retry, timer or scheduler.
export const SEO_MAINTENANCE_LIMITS = Object.freeze({ defaultBatch: 100, maxBatch: SEO_SOURCE_LIMIT, defaultCalls: 2, maxCalls: 4, timeoutMs: 10_000, maxElapsedMs: 45_000 })
export const SEO_MAINTENANCE_RPC = Object.freeze({ begin: 'shadow_seo_begin_reconcile_v1', reconcile: 'shadow_seo_reconcile_page_v1', drain: 'shadow_seo_drain_queue_v1', prune: 'shadow_seo_prune_journal_v1' })
export function maintenanceError(code) { return Object.assign(new Error(code), { code }) }
function integer(value, min, max) { return Number.isSafeInteger(value) && value >= min && value <= max }
export function validateMaintenanceJob(input) {
  const limits = SEO_MAINTENANCE_LIMITS
  if (!input || !Object.hasOwn(SEO_MAINTENANCE_RPC, input.mode)) throw maintenanceError('SEO_MAINTENANCE_INVALID_JOB')
  const { mode, batchSize = limits.defaultBatch, maxCalls = limits.defaultCalls } = input
  const allowed = ['mode', 'batchSize', 'maxCalls', ...(mode === 'prune' ? ['ackRevision'] : [])]
  if (Object.keys(input).some(key => !allowed.includes(key)) || !integer(batchSize, 1, limits.maxBatch) || !integer(maxCalls, 1, limits.maxCalls) || (mode === 'prune' && !validSeoSourceRevision(input.ackRevision))) throw maintenanceError('SEO_MAINTENANCE_INVALID_JOB')
  return Object.freeze({ mode, batchSize, maxCalls: mode === 'begin' ? 1 : maxCalls, ...(mode === 'prune' ? { ackRevision: input.ackRevision } : {}) })
}
export function validateMaintenanceReply(mode, reply, limit, ackRevision) {
  const invalid = () => { throw maintenanceError('SEO_MAINTENANCE_INVALID_REPLY') }
  if (!reply || typeof reply.status !== 'string') return invalid()
  const { status } = reply
  const onlyStatus = (...allowed) => allowed.includes(status) && exactFields(reply, ['status'])
  const counters = () => integer(reply.processed, 0, limit) && integer(reply.changed, 0, reply.processed) && validSeoSourceRevision(reply.revision)
  if (onlyStatus('busy')) return Object.freeze({ status })
  if (mode === 'begin' && onlyStatus('started', 'in_progress')) return Object.freeze({ status })
  if (mode === 'drain') {
    if (onlyStatus('idle')) return Object.freeze({ status })
    if (status === 'processed' && exactFields(reply, ['status','kind','processed','changed','revision','pending']) && ['story','author','user'].includes(reply.kind) && counters() && typeof reply.pending === 'boolean') return Object.freeze({ ...reply })
  }
  if (mode === 'reconcile') {
    if (onlyStatus('idle','done')) return Object.freeze({ status })
    if (['stories','catalog','done'].includes(status) && exactFields(reply, ['status','processed','changed','revision']) && counters()) return Object.freeze({ ...reply })
  }
  if (mode === 'prune' && ['idle','pruned'].includes(status) && exactFields(reply, ['status','deleted','floor']) && integer(reply.deleted, 0, limit) && validSeoSourceRevision(reply.floor) && (status === 'idle' ? reply.deleted === 0 : reply.deleted > 0 && reply.floor <= ackRevision)) return Object.freeze({ ...reply })
  return invalid()
}
