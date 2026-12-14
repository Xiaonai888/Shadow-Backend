import { createSearchAiFallback } from './searchAiFallback.service.js'
import { suggestAcademySearchCorrection } from './shadowAcademySearchCorrection.service.js'

// Create once per process, not per request. No external provider. A future
// authenticated POST integration must obtain server-side candidates and
// completion status, and supply a live, same-scope verifier. Disabled by default.
export function createSearchSubmitFallback({ enabled = false, verifyCorrection, reserve, cache, maxPending } = {}) {
  if (enabled === true && typeof verifyCorrection !== 'function') throw new TypeError('Live search verifier required')
  return createSearchAiFallback({ enabled, suggestCorrection: suggestAcademySearchCorrection,
    verifyCorrection, ...(reserve ? { reserve } : {}), ...(cache ? { cache } : {}),
    ...(maxPending === undefined ? {} : { maxPending }) })
}
