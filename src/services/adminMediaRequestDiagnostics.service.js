// Diagnostic only. Reuse the existing System Control 15-minute bounded counters.
// No timers, database operations, IDs, paths, payout details or credentials.
import { createPromotionSchedulerDiagnostics } from './telegramPromotion/schedulerDiagnostics.service.js'

const counters = createPromotionSchedulerDiagnostics()
const allowed = new Set([
  'job.scheduler.start','job.scheduler.wake','job.scheduler.stop','job.scheduler.tick',
  'job.scheduler.worked','job.scheduler.idle','job.scheduler.error','job.scheduler.backoff',
  'job.scheduler.config_disabled','job.scheduler.upload_disabled',
  'cleanup.scheduler.start','cleanup.scheduler.wake','cleanup.scheduler.stop',
  'cleanup.scheduler.tick','cleanup.scheduler.worked','cleanup.scheduler.idle',
  'cleanup.scheduler.error','cleanup.scheduler.backoff','cleanup.scheduler.config_disabled',
  'job.claim.call','job.claim.empty','job.claim.claimed','job.claim.error',
  'job.settle.call','job.settle.success','job.settle.uncertain','job.settle.error',
  'job.finish.call','job.finish.success','job.finish.error',
  'job.worker.claim_error','job.worker.job_error','job.worker.finish_error',
  'job.worker.cleanup_error','job.worker.verify_promote','job.worker.settle_atomic',
  'job.worker.finish_failure','job.worker.cleanup',
  'cleanup.claim.call','cleanup.claim.empty','cleanup.claim.claimed','cleanup.claim.error',
  'cleanup.finish.call','cleanup.finish.success','cleanup.finish.unconfirmed','cleanup.finish.error',
  'cleanup.remove.call','cleanup.remove.success','cleanup.remove.error',
  'cleanup.worker.retry','cleanup.worker.lease_lost','cleanup.worker.finish_uncertain',
  'cleanup.worker.claim_failed',
])
const codeEvents = Object.freeze({
  ADMIN_MEDIA_CLEANUP_RETRY:'cleanup.worker.retry',
  ADMIN_MEDIA_CLEANUP_LEASE_LOST:'cleanup.worker.lease_lost',
  ADMIN_MEDIA_CLEANUP_FINISH_UNCERTAIN:'cleanup.worker.finish_uncertain',
  ADMIN_MEDIA_CLEANUP_CLAIM_FAILED:'cleanup.worker.claim_failed',
})
const stageEvents = Object.freeze({
  claim:'', // counted at the actual Supabase claim boundary, not twice
  verify_promote:'job.worker.verify_promote',
  settle_atomic:'job.worker.settle_atomic',
  finish_failure:'job.worker.finish_failure',
  cleanup:'job.worker.cleanup',
  job_error:'job.worker.job_error',
  claim_error:'job.worker.claim_error',
  finish_error:'job.worker.finish_error',
  cleanup_error:'job.worker.cleanup_error',
})

// Only fixed keys are accepted, so no metric-cardinality explosion.
export function countAdminMediaRequest(metric) {
  try { if (allowed.has(metric)) counters.count('all', `admin_media.${metric}`) } catch {}
}
export function trackAdminMediaWorkerStage(record) {
  const metric = stageEvents[record?.stage]
  if (metric) countAdminMediaRequest(metric)
}
export function trackAdminMediaCleanupCode(code) {
  const metric = codeEvents[code]
  if (metric) countAdminMediaRequest(metric)
}

// Claim and settlement outcomes are measured around the actual RPC call.
// A null claim is *not* assumed wasteful: polling is part of durable recovery.
export async function observedAdminMediaCall(kind, action, confirm = null) {
  if (!['job.claim','cleanup.claim','job.settle','job.finish','cleanup.finish','cleanup.remove'].includes(kind) || typeof action !== 'function') {
    throw new TypeError('Invalid diagnostic call')
  }
  countAdminMediaRequest(`${kind}.call`)
  try {
    const value = await action()
    if (kind.endsWith('.claim')) countAdminMediaRequest(`${kind}.${value ? 'claimed' : 'empty'}`)
    else if (kind === 'job.settle') countAdminMediaRequest(`job.settle.${typeof confirm === 'function' ? (confirm(value) ? 'success' : 'uncertain') : 'uncertain'}`)
    else if (kind === 'cleanup.finish') countAdminMediaRequest(`cleanup.finish.${value === true ? 'success' : 'unconfirmed'}`)
    else countAdminMediaRequest(`${kind}.success`)
    return value
  } catch (error) {
    countAdminMediaRequest(`${kind}.error`)
    throw error
  }
}
