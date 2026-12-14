// Shared process-local, bounded caches. No story payloads or authorization
// decisions are cached here. All returned candidate IDs require live filters.
const positiveInt = (value, name) => {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`Invalid ${name}`)
  return value
}

export function createSearchScoreCache({ score, now = Date.now, ttlMs = 300_000, maxKeys = 4096 } = {}) {
  if (typeof score !== 'function') throw new TypeError('score function required')
  positiveInt(ttlMs, 'ttlMs')
  positiveInt(maxKeys, 'maxKeys')
  const cache = new Map()
  return function getScore(keyword, title) {
    // Preserve original scorer inputs, and avoid storing unusually large values.
    if (typeof keyword !== 'string' || typeof title !== 'string' || keyword.length > 120 || title.length > 600) {
      return score(keyword, title)
    }
    const key = JSON.stringify([keyword, title])
    const time = now()
    const found = cache.get(key)
    if (found && found.expires > time) {
      cache.delete(key)
      cache.set(key, found)
      return found.value
    }
    if (found) cache.delete(key)
    const value = score(keyword, title)
    if (!Number.isFinite(value)) return value
    cache.set(key, { value, expires: now() + ttlMs })
    while (cache.size > maxKeys) cache.delete(cache.keys().next().value)
    return value
  }
}

export function createScopedSearchIdCache({ now = Date.now, ttlMs = 30_000, maxKeys = 128, maxPending = 16, maxIds = 80 } = {}) {
  positiveInt(ttlMs, 'ttlMs')
  positiveInt(maxKeys, 'maxKeys')
  positiveInt(maxPending, 'maxPending')
  positiveInt(maxIds, 'maxIds')
  const cache = new Map()
  const pending = new Map()
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
  return async function getIds({ keyword, scope, loadIds }) {
    // Callers must include all normalized search/access filters in scope.
    if (!Array.isArray(scope) || typeof loadIds !== 'function') throw new TypeError('Invalid search cache scope or loader')
    const key = JSON.stringify([String(keyword), scope])
    const time = now()
    for (const [k, entry] of cache) if (entry.expires <= time) cache.delete(k)
    const cached = cache.get(key)
    if (cached) {
      cache.delete(key)
      cache.set(key, cached)
      return [...cached.ids]
    }
    if (pending.has(key)) return [...await pending.get(key)]
    if (pending.size >= maxPending) return []
    const work = Promise.resolve().then(async () => {
      const ids = await loadIds()
      if (!Array.isArray(ids)) throw new TypeError('Invalid candidate IDs')
      const safe = [...new Set(ids.filter(id => typeof id === 'string' && uuid.test(id)).map(id => id.toLowerCase()))].slice(0, maxIds)
      cache.set(key, { ids: safe, expires: now() + ttlMs })
      while (cache.size > maxKeys) cache.delete(cache.keys().next().value)
      return safe
    })
    pending.set(key, work)
    try { return [...await work] }
    finally { if (pending.get(key) === work) pending.delete(key) }
  }
}
