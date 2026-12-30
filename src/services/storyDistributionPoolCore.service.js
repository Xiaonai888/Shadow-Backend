// Shared per-process pool. No per-reader state, timers or database writes.
export const DISTRIBUTION_POLICY = Object.freeze({
  weeklyMs: 7 * 86400000,
  metadataMs: 2 * 60000,
  failureCooldownMs: 15000,
  maxResponse: 100,
  defaultResponse: 72,
  capacities: Object.freeze({ novel: 100, manga: 50, chat_story: 50 }),
})
export const DISTRIBUTION_LANGUAGES = Object.freeze(['Khmer', 'English', 'Chinese', 'Korean', 'Japanese'])
export const DISTRIBUTION_TYPES = Object.freeze(Object.keys(DISTRIBUTION_POLICY.capacities))

export function mergeDistinct(groups, limit, key = item => String(item?.id ?? item ?? '')) {
  const rows = [], seen = new Set()
  const length = Math.max(0, ...groups.map(group => group.length))
  for (let index = 0; index < length && rows.length < limit; index++) {
    for (const group of groups) {
      const item = group[index]
      if (item == null) continue
      const id = key(item)
      if (!id || seen.has(id)) continue
      seen.add(id)
      rows.push(item)
      if (rows.length >= limit) break
    }
  }
  return rows
}

const MAX_INVALIDATION_RETRIES = 3

export function createDistributionPoolCache({ loadBase, loadMetadata, now = Date.now }) {
  const scopes = new Map()
  let generation = 0

  function invalidate() {
    generation++
    for (const entry of scopes.values()) {
      // A pre-invalidation request must not block a fresh one or impose
      // its failure cooldown on the newly invalidated generation.
      entry.expiresAt = 0
      entry.retryAt = 0
      entry.pending = null
    }
  }

  async function readOnce(language, type, version) {
    const key = language + ':' + type
    const capacity = DISTRIBUTION_POLICY.capacities[type]
    const recentCapacity = Math.ceil(capacity * 0.2)
    const time = now()
    let entry = scopes.get(key)
    if (!entry) {
      entry = { baseIds: [], baseExpires: 0, expiresAt: 0, retryAt: 0 }
      scopes.set(key, entry)
    }
    if (entry.rows && time < entry.expiresAt && time < entry.baseExpires) return entry.rows
    if (entry.pending) return entry.pending
    if (time < entry.retryAt) throw new Error('Distribution refresh temporarily unavailable')

    const pending = (async () => {
      // Build a candidate snapshot locally. Do not commit a new weekly pool
      // if metadata fails or an invalidation happens during the refresh.
      let baseIds = entry.baseIds
      let baseExpires = entry.baseExpires
      if (time >= entry.baseExpires) {
        const ids = await loadBase({ language, type, limit: capacity - recentCapacity, now: time })
        baseIds = mergeDistinct([ids], capacity - recentCapacity)
        baseExpires = time + DISTRIBUTION_POLICY.weeklyMs
      }
      const rows = await loadMetadata({
        language, type, ids: baseIds, recentCapacity, capacity,
      })
      if (version !== generation) throw new Error('Distribution invalidated during refresh')
      const committedRows = mergeDistinct([rows], capacity)
      entry.baseIds = baseIds
      entry.baseExpires = baseExpires
      entry.rows = committedRows
      entry.expiresAt = now() + DISTRIBUTION_POLICY.metadataMs
      entry.retryAt = 0
      return committedRows
    })().catch(error => {
      if (version === generation) {
        entry.retryAt = now() + DISTRIBUTION_POLICY.failureCooldownMs
      }
      throw error
    }).finally(() => {
      if (entry.pending === pending) entry.pending = null
    })
    entry.pending = pending
    return pending
  }

  async function read(language, type) {
    if (!DISTRIBUTION_LANGUAGES.includes(language) || !DISTRIBUTION_TYPES.includes(type)) {
      throw new TypeError('Invalid distribution scope')
    }
    for (let attempt = 0; attempt < MAX_INVALIDATION_RETRIES; attempt++) {
      const version = generation
      try {
        const rows = await readOnce(language, type, version)
        if (version === generation) return rows
      } catch (error) {
        if (version === generation) throw error
        // A newer generation superseded the request. Join its pending
        // refresh rather than returning stale rows or a temporary 503.
      }
    }
    throw new Error('Distribution invalidated repeatedly during refresh')
  }

  return { read, invalidate, inspect: () => ({
    scopes: scopes.size,
    candidates: [...scopes.values()].reduce((sum, entry) => sum + (entry.rows?.length || 0), 0),
    in_flight: [...scopes.values()].filter(entry => entry.pending).length,
  }) }
}
