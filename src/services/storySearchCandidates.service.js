import { normalizeSmartSearch, scoreSmartSearchResult } from './smartSearchCore.service.js'
import { createSearchScoreCache } from './sharedSearchCache.service.js'

// Bounded candidate retrieval; all visibility/scope filters belong to the caller.
// No DB, AI or network dependencies; only pure title scores are memoized.
export const STORY_SEARCH_CANDIDATE_LIMIT = 80
const STRONG_TITLE_SCORE = 800
const FALLBACK_TITLE_SCORE = 600

const cachedTitleScore = createSearchScoreCache({
  score: (keyword, title) => scoreSmartSearchResult(keyword, [title]),
})

// Public score accessor for confidence evaluation; uses the same bounded cache.
export function scoreStoryTitle(keyword, title) {
  return cachedTitleScore(keyword, title)
}

export function buildStoryTitleCandidateFilter(keyword) {
  const clean = normalizeSmartSearch(keyword).replace(/[^\p{L}\p{M}\p{N} ]/gu, ' ')
  const points = Array.from(clean.replace(/\s+/gu, ''))
  if (points.length < 5 || points.filter(c => /[\p{L}\p{N}]/u.test(c)).length < 3) return ''
  const width = points.length >= 12 ? 4 : 3
  const terms = new Set()
  // Sample each real word and the compact query. Bound OR size for long titles.
  for (const token of clean.split(/\s+/u).filter(Boolean).slice(0, 4)) {
    const a = Array.from(token)
    if (a.length >= width) {
      terms.add(a.slice(0, width).join(''))
      terms.add(a.slice(-width).join(''))
    }
  }
  const count = Math.min(8, points.length - width + 1)
  for (let i = 0; i < count; i++) {
    const start = Math.round(i * (points.length - width) / Math.max(1, count - 1))
    terms.add(points.slice(start, start + width).join(''))
  }
  return [...terms].filter(term => /[\p{L}\p{N}]/u.test(term)).slice(0, 12)
    .map(term => `title.ilike.*${term}*`).join(',')
}

export function hasStrongStoryTitle(keyword, items) {
  return (items || []).some(item => cachedTitleScore(keyword, item?.title) >= STRONG_TITLE_SCORE)
}

export function mergeStorySearchCandidates(keyword, primary, fallback = []) {
  const rows = new Map()
  for (const item of primary || []) if (item?.id && !rows.has(String(item.id))) rows.set(String(item.id), item)
  for (const item of fallback || []) {
    if (item?.id && !rows.has(String(item.id)) && cachedTitleScore(keyword, item.title) >= FALLBACK_TITLE_SCORE) {
      rows.set(String(item.id), item)
    }
  }
  return [...rows.values()]
}

// Keep normal results and caller's existing ranking as tie-breaker. Strong
// title matches must beat unrelated popular or metadata-only results.
export function prioritizeStoryTitleMatches(keyword, items) {
  return (items || []).map((item, index) => ({ item, index, score: cachedTitleScore(keyword, item?.title) }))
    .sort((a, b) => {
      const left = a.score >= FALLBACK_TITLE_SCORE ? a.score : 0
      const right = b.score >= FALLBACK_TITLE_SCORE ? b.score : 0
      return right - left || a.index - b.index
    }).map(entry => entry.item)
}
