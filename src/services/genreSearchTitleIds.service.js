import {
  buildStoryTitleCandidateFilter,
  mergeStorySearchCandidates,
  prioritizeStoryTitleMatches,
  STORY_SEARCH_CANDIDATE_LIMIT,
} from './storySearchCandidates.service.js'
import { createScopedSearchIdCache } from './sharedSearchCache.service.js'

// Only IDs, never story payloads. The caller reapplies all live visibility and
// scope filters to every page. This is a bounded, process-local optimization.
const TTL_MS = 30_000
const MAX_KEYS = 128
const MAX_PENDING = 16
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function genreTitleIdFilter(ids) {
  const safe = [...new Set((Array.isArray(ids) ? ids : [])
    .filter(id => typeof id === 'string' && UUID.test(id))
    .map(id => id.toLowerCase()))].slice(0, STORY_SEARCH_CANDIDATE_LIMIT)
  return safe.length ? `id.in.(${safe.join(',')})` : ''
}

export function createGenreTitleIdResolver({ now = Date.now, ttlMs = TTL_MS, maxKeys = MAX_KEYS, maxPending = MAX_PENDING } = {}) {
  const getIds = createScopedSearchIdCache({ now, ttlMs, maxKeys, maxPending, maxIds: STORY_SEARCH_CANDIDATE_LIMIT })
  return async function resolveGenreTitleIds({ keyword, scope, loadRows }) {
    const candidateFilter = buildStoryTitleCandidateFilter(keyword)
    if (!candidateFilter) return []
    return getIds({ keyword, scope, loadIds: async () => {
      const rows = await loadRows(candidateFilter)
      if (!Array.isArray(rows)) throw new TypeError('Invalid genre search candidates')
      const candidates = mergeStorySearchCandidates(keyword, [], rows)
      const ranked = prioritizeStoryTitleMatches(keyword, candidates)
      return ranked.map(row => String(row.id || ''))
    } })
  }
}

export const resolveGenreTitleIds = createGenreTitleIdResolver()
