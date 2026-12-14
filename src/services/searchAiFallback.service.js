import { evaluateSearchConfidence } from './searchConfidence.service.js'
import { evaluateSearchAiFallback } from './searchAiFallbackPolicy.service.js'
import { createSearchAiBudget } from './searchAiBudget.service.js'
import { createSearchCorrectionCache, searchCorrectionKey, normalizeSearchCorrection } from './searchCorrectionCache.service.js'
import { normalizeSmartSearch } from './smartSearchCore.service.js'

// Not connected to any route or provider. Disabled by default. The eventual
// adapter must supply server-authenticated actorId, trusted completion status,
// normalized scope, and a bounded provider call with its own timeout.
// verifyCorrection must re-run real search under the SAME current visibility
// and filter scope and confirm a relevant match. Never trust provider IDs.
export function createSearchAiFallback({ enabled = false, suggestCorrection, verifyCorrection,
  reserve = createSearchAiBudget(), cache = createSearchCorrectionCache(), maxPending = 4 } = {}) {
  if (!Number.isSafeInteger(maxPending) || maxPending < 1) throw new RangeError('Invalid AI concurrency')
  const pending = new Set()
  const skip = reason => ({ correction: null, source: 'none', reason })
  return async function run({ keyword, items, scope, actorId, submitted = false, searchStatus = 'unknown' } = {}) {
    if (enabled !== true) return skip('disabled')
    if (submitted !== true) return skip('not_submitted')
    if (searchStatus !== 'complete') return skip('search_not_complete')
    if (typeof actorId !== 'string' || !actorId.trim() || actorId.length > 128) return skip('invalid_actor')
    const confidence = evaluateSearchConfidence(keyword, items)
    if (confidence.eligibleForAi !== true) return skip('confidence_not_low')
    const key = searchCorrectionKey(keyword, scope)
    if (!key || typeof suggestCorrection !== 'function' || typeof verifyCorrection !== 'function') return skip('invalid_configuration')
    if (pending.has(key)) return skip('request_in_progress')
    if (pending.size >= maxPending) return skip('concurrency_limit')
    pending.add(key)
    try {
      const cached = cache.get(key)
      if (cached.hit) {
        if (!cached.correction) return skip('negative_cache_hit')
        if (await verifyCorrection({ keyword, correction: cached.correction, scope }) === true) {
          return { correction: cached.correction, source: 'cache', reason: 'verified' }
        }
        cache.remove(key)
        // Stale correction must not trigger another paid call in this request.
        return skip('stale_correction')
      }
      const reservation = reserve(actorId)
      if (reservation?.allowed !== true) return skip(reservation?.reason || 'budget_denied')
      const gate = evaluateSearchAiFallback({ enabled, submitted, searchStatus, confidence,
        correctionCache: 'miss', rateLimitAllowed: true, requestLockAcquired: true, budgetReserved: true })
      if (!gate.allowed) return skip(gate.reason)
      const proposed = await suggestCorrection({ keyword: normalizeSmartSearch(keyword) })
      const correction = normalizeSearchCorrection(proposed)
      if (!correction || normalizeSmartSearch(correction) === normalizeSmartSearch(keyword)) {
        cache.setNoCorrection(key)
        return skip('no_correction')
      }
      if (await verifyCorrection({ keyword, correction, scope }) !== true) {
        cache.setNoCorrection(key)
        return skip('unverified_correction')
      }
      cache.setVerified(key, correction)
      return { correction, source: 'ai', reason: 'verified' }
    } catch {
      // Do not expose provider errors or retry automatically. Reservation stays spent.
      return skip('fallback_error')
    } finally { pending.delete(key) }
  }
}
