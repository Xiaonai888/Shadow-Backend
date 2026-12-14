import {
  buildStoryTitleCandidateFilter,
  mergeStorySearchCandidates,
  prioritizeStoryTitleMatches,
  STORY_SEARCH_CANDIDATE_LIMIT,
} from './storySearchCandidates.service.js'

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
  const cache = new Map()
  const pending = new Map()

  return async function resolveGenreTitleIds({ keyword, scope, loadRows }) {
    const candidateFilter = buildStoryTitleCandidateFilter(keyword)
    if (!candidateFilter) return []
    // Scope is an array of server-normalized filters, not user identity.
    const key = JSON.stringify([String(keyword), scope])
    const time = now()
    for (const [k, entry] of cache) if (entry.expires <= time) cache.delete(k)
    const cached = cache.get(key)
    if (cached) return [...cached.ids]
    if (pending.has(key)) return [...await pending.get(key)]
    if (pending.size >= maxPending) return []

    const work = Promise.resolve().then(async () => {
      const rows = await loadRows(candidateFilter)
      if (!Array.isArray(rows)) throw new TypeError('Invalid genre search candidates')
      const candidates = mergeStorySearchCandidates(keyword, [], rows)
      const ranked = prioritizeStoryTitleMatches(keyword, candidates)
      const ids = [...new Set(ranked.map(row => String(row.id || ''))
        .filter(id => UUID.test(id)).map(id => id.toLowerCase()))]
        .slice(0, STORY_SEARCH_CANDIDATE_LIMIT)
      cache.set(key, { ids, expires: now() + ttlMs })
      while (cache.size > maxKeys) cache.delete(cache.keys().next().value)
      return ids
    })
    pending.set(key, work)
    try { return [...await work] }
    finally { if (pending.get(key) === work) pending.delete(key) }
  }
}

export const resolveGenreTitleIds = createGenreTitleIdResolver()
