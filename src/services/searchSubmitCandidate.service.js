import { evaluateSearchConfidence } from './searchConfidence.service.js'
import { suggestAcademySearchCorrection } from './shadowAcademySearchCorrection.service.js'
import { searchVerifiedLearning } from './searchVerifiedLearning.service.js'

// This is a local title extraction hint, NOT a verified correction or an
// authorization to call an external AI. No DB, network, or usage reservation.
// Only an explicit first-page submission with no visible results is eligible.
export function searchSubmitCandidateFields(keyword, rows, {
  submitted = false, firstPage = false, hasMore = false, otherResults = false,
  enabled = process.env.SHADOW_SEARCH_LOCAL_SUBMIT_ENABLED === 'true',
  learnFrom = null,
  learning = searchVerifiedLearning,
} = {}) {
  if (enabled !== true || firstPage !== true) return {}
  // A verification GET never proposes another correction. The actual result
  // rows, not the client, determine whether the deterministic mapping is saved.
  if (learnFrom !== null && learnFrom !== undefined) {
    if (submitted !== true && typeof learnFrom === 'string') {
      try { learning.remember({ original: learnFrom, keyword, rows }) } catch {}
    }
    return {}
  }
  if (submitted !== true ||
      hasMore !== false || otherResults !== false || !Array.isArray(rows) || rows.length !== 0) return {}
  try {
    const confidence = evaluateSearchConfidence(keyword, rows)
    if (confidence.eligibleForAi !== true || confidence.reason !== 'no_results') return {}
    const correction = learning.lookup(keyword) || suggestAcademySearchCorrection({ keyword })
    return correction ? { search_correction_candidate: correction } : {}
  } catch { return {} }
}

// Decorate the response AFTER reading/writing the shared Discover cache.
// Never store submit-specific hints in the shared typing cache.
export function withDiscoverSearchSubmitCandidate(payload, keyword, { submitted = false, enabled, learnFrom = null, learning = searchVerifiedLearning } = {}) {
  if (!payload || payload.ok !== true || !['all','stories'].includes(payload.type)) return payload
  if (learnFrom !== null && learnFrom !== undefined) {
    searchSubmitCandidateFields(keyword, payload.sections?.stories, { submitted, firstPage: true, enabled, learnFrom, learning })
    return payload
  }
  if (!Array.isArray(payload.results) || payload.results.length !== 0) return payload
  const keys = ['readers','pages','stories','other_language_stories','pdfs','posts']
  if (!keys.every(key => Array.isArray(payload.sections?.[key]) && payload.sections[key].length === 0)) return payload
  const fields = searchSubmitCandidateFields(keyword, payload.sections.stories, { submitted, firstPage: true, enabled, learning })
  return Object.keys(fields).length ? { ...payload, ...fields } : payload
}
