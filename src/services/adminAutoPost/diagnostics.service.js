// Stage 3: bounded process-local counters in the existing System Control
// 15-minute snapshot. The shared collector is already persisted by Stage 1.
// No timers, I/O, database client, credentials, job IDs or dynamic labels.
import {createPromotionSchedulerDiagnostics} from '../telegramPromotion/schedulerDiagnostics.service.js'

const allowed = new Set([
  'worker.tick','worker.busy','worker.disabled','worker.disabled_after_expiry',
  'worker.expiry.cache_hit','worker.expiry.call','worker.expiry.empty',
  'worker.expiry.nonempty','worker.expiry.other','worker.expiry.error',
  'worker.claim.call','worker.claim.empty','worker.claim.claimed','worker.claim.error',
  'worker.credentials.call','worker.credentials.ok','worker.credentials.error',
  'worker.publish.call','worker.publish.ok','worker.publish.error',
  'worker.outcome.published','worker.outcome.failed','worker.outcome.unknown',
  'worker.finish.call','worker.finish.confirmed','worker.finish.stale',
  'worker.finish.other','worker.finish.error','worker.error',
  'poller.start','poller.stop','poller.wake.inactive','poller.wake.busy','poller.wake.idle',
  'poller.tick','poller.tick.more','poller.tick.no_more','poller.tick.error',
  'poller.schedule.immediate','poller.schedule.active_1s',
  'poller.schedule.idle_30s','poller.schedule.idle_60s','poller.schedule.other',
])
const collector = createPromotionSchedulerDiagnostics()

export function countAdminAutoPost(metric) {
  try {
    if (allowed.has(metric)) collector.count('all','admin_auto_post.'+metric)
  } catch {}
}

// A resolved stale finish is not an acknowledged outcome. Do not change
// the worker's existing handling of that result, only classify it.
export function observeAdminAutoPostFinish(result, expected) {
  try {
    countAdminAutoPost(result?.ok===false && result.state==='stale'
      ? 'worker.finish.stale'
      : result?.ok===true && result.state===expected
        ? 'worker.finish.confirmed' : 'worker.finish.other')
  } catch { countAdminAutoPost('worker.finish.other') }
}

export function observeAdminAutoPostDelay(delay) {
  countAdminAutoPost(delay===0 ? 'poller.schedule.immediate'
    : delay===1000 ? 'poller.schedule.active_1s'
      : delay===30000 ? 'poller.schedule.idle_30s'
        : delay===60000 ? 'poller.schedule.idle_60s' : 'poller.schedule.other')
}
