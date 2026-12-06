import { isSeoMutationWakeRequest, seoMutationWakeEnabled } from '../services/seo/seoMutationWakePolicy.service.js'
import { wakeStorySeoScheduler } from '../services/seo/seoSchedulerRuntime.service.js'

// Mount at app root after body parsing, before story/admin route mounts.
// This does not change the response, authenticate requests, or call RPC/R2.
// Only a successful HTTP mutation asks the existing scheduler to wake. The DB
// queue remains authoritative. Direct SQL writes/disconnects rely on recovery;
// this is best-effort low-latency delivery, NOT synchronous cache invalidation.
export function createSeoMutationWake({wake = wakeStorySeoScheduler, env = process.env, log = console.warn} = {}) {
  if (typeof wake !== 'function' || typeof log !== 'function') throw TypeError('SEO_WAKE_DEPENDENCIES')
  return function seoMutationWake(req, res, next) {
    if (!seoMutationWakeEnabled(env) || !isSeoMutationWakeRequest(req)) return next()
    res.once('finish', () => {
      if (res.statusCode < 200 || res.statusCode >= 300 || !seoMutationWakeEnabled(env)) return
      try {
        // Existing scheduler owns debounce, single-flight, lease and retry policy.
        wake()
      } catch {
        try { log('[story-seo-wake]', 'failed') } catch { /* never affect HTTP */ }
      }
    })
    return next()
  }
}
export const seoMutationWake = createSeoMutationWake()
