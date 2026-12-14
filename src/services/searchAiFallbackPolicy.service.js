// Pure fail-closed policy. This module does not call AI or reserve budget.
// The future server integration must obtain real cache/limiter/lock results.
export function evaluateSearchAiFallback({
  enabled = false,
  submitted = false,
  searchStatus = 'unknown',
  confidence = null,
  correctionCache = 'unchecked',
  rateLimitAllowed = false,
  budgetReserved = false,
  requestLockAcquired = false,
} = {}) {
  const deny = reason => ({ allowed: false, reason })
  if (enabled !== true) return deny('disabled')
  if (submitted !== true) return deny('not_submitted')
  if (searchStatus !== 'complete') return deny('search_not_complete')
  if (confidence?.level !== 'low' || confidence.eligibleForAi !== true ||
      !['no_results', 'weak_matches'].includes(confidence.reason) ||
      !Number.isFinite(confidence.topScore) || confidence.topScore < 0 || confidence.topScore >= 400 ||
      !Number.isFinite(confidence.metadataScore) || confidence.metadataScore < 0 || confidence.metadataScore >= 400) {
    return deny('confidence_not_low')
  }
  if (correctionCache === 'hit') return deny('correction_cache_hit')
  if (correctionCache !== 'miss') return deny('correction_cache_not_checked')
  if (rateLimitAllowed !== true) return deny('rate_limited')
  if (requestLockAcquired !== true) return deny('request_not_locked')
  if (budgetReserved !== true) return deny('budget_not_reserved')
  return { allowed: true, reason: 'eligible' }
}
