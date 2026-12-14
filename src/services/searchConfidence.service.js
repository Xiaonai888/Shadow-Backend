import { normalizeSmartSearch, scoreSmartSearchResult } from './smartSearchCore.service.js'
import { scoreStoryTitle } from './storySearchCandidates.service.js'

// Heuristic scores, not calibrated probabilities. No network or database calls.
// High/medium matches and ambiguous results never need an automatic AI call.
export const SEARCH_CONFIDENCE_LIMITS = Object.freeze({
  high: 700,
  low: 400,
  minimumGap: 80,
  maxCandidates: 240,
  minMeaningfulChars: 4,
})

const metadataFields = ['description', 'main_genre', 'tags', 'story_type', 'story_status', 'author_name', 'page_name', 'page_username']
const validScore = value => Number.isFinite(value) ? Math.max(0, Math.min(1000, value)) : 0

export function evaluateSearchConfidence(keyword, items) {
  const query = normalizeSmartSearch(keyword)
  const limits = SEARCH_CONFIDENCE_LIMITS
  const meaningful = Array.from(query).filter(char => /[\p{L}\p{N}]/u.test(char)).length
  const result = (level, reason, topScore = 0, runnerUpScore = 0, metadataScore = 0, count = 0) => ({
    level, reason, topScore, runnerUpScore, metadataScore,
    gap: topScore - runnerUpScore,
    candidateCount: count,
    eligibleForAi: level === 'low' && ['no_results', 'weak_matches'].includes(reason),
  })
  if (!query || !meaningful) return result('unknown', 'empty_query')
  if (typeof keyword !== 'string' || keyword.trim().length > 120 || !Array.isArray(items)) {
    return result('unknown', 'invalid_input')
  }
  const seen = new Map()
  let incomplete = items.length > limits.maxCandidates
  for (const item of items.slice(0, limits.maxCandidates)) {
    if (!item || typeof item.title !== 'string' || !item.title.trim() || !item.id) {
      incomplete = true
      continue
    }
    const id = String(item.id)
    if (!seen.has(id)) seen.set(id, item)
    else if (seen.get(id).title !== item.title) incomplete = true
  }
  const rows = [...seen.values()]
  const scores = rows.map(item => validScore(scoreStoryTitle(query, item.title))).sort((a,b) => b-a)
  const top = scores[0] || 0
  const second = scores[1] || 0
  const count = rows.length
  // Multiple credible titles should be shown, not treated as an AI-worthy failure.
  if (top >= limits.high && second >= limits.high && top-second < limits.minimumGap) {
    return result('medium', 'ambiguous_matches', top, second, 0, count)
  }
  if (top >= limits.high) return result('high', 'strong_title', top, second, 0, count)
  if (top >= limits.low) return result('medium', 'usable_title', top, second, 0, count)
  if (meaningful < limits.minMeaningfulChars || Array.from(query.replace(/\s/gu, '')).length < 5) {
    return result('unknown', 'short_query', top, second, 0, count)
  }
  if (incomplete) return result('unknown', 'incomplete_candidates', top, second, 0, count)
  // Only inspect metadata if title matches were weak. Existing tags/genres and
  // author matches can satisfy the query without invoking AI.
  let meta = 0
  for (const row of rows) {
    const fields = metadataFields.map(key => row[key])
    meta = Math.max(meta, validScore(scoreSmartSearchResult(query, fields)))
    if (meta >= limits.low) return result('medium', 'usable_metadata', top, second, meta, count)
  }
  return result('low', count ? 'weak_matches' : 'no_results', top, second, meta, count)
}
