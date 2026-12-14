import { createSearchCorrectionCache, normalizeSearchCorrection, searchCorrectionKey } from './searchCorrectionCache.service.js'
import { normalizeSmartSearch } from './smartSearchCore.service.js'
import { compactSmartSearchKey } from './smartSearchSimilarity.service.js'
import { suggestAcademySearchCorrection } from './shadowAcademySearchCorrection.service.js'

// Cache only deterministic title extraction, not a story ID or permission.
// This mapping contains only text already supplied by the reader. Each future
// use still requires the ordinary scoped search and exact-title verification.
const scope = ['local-explicit-title-v1']
const keyFor = input => {
  const clean = normalizeSearchCorrection(input)
  return clean ? searchCorrectionKey(clean, scope) : null
}
export function createSearchVerifiedLearning({ cache = createSearchCorrectionCache(), suggest = suggestAcademySearchCorrection } = {}) {
  return Object.freeze({
    lookup(keyword) {
      const key = keyFor(keyword)
      return key ? cache.get(key).correction || null : null
    },
    remember({ original, keyword, rows }) {
      const key = keyFor(original)
      const target = normalizeSearchCorrection(keyword)
      if (!key || !target || !Array.isArray(rows) || !rows.length || rows.length > 240 ||
          normalizeSmartSearch(original) === normalizeSmartSearch(target)) return false
      if (!rows.some(row => row?.id && typeof row.title === 'string' &&
          compactSmartSearchKey(row.title) === compactSmartSearchKey(target))) return false
      // A client-supplied original is not proof. Only reuse a previously
      // verified deterministic mapping or derive it independently. A repeated
      // successful verification neither runs extraction again nor extends TTL.
      const known = cache.get(key).correction
      if (known) return compactSmartSearchKey(known) === compactSmartSearchKey(target)
      const proposed = normalizeSearchCorrection(suggest({ keyword: original }))
      if (!proposed || compactSmartSearchKey(proposed) !== compactSmartSearchKey(target)) return false
      return cache.setVerified(key, proposed)
    },
  })
}
export const searchVerifiedLearning = createSearchVerifiedLearning()
