const CACHE_TTL_MS = 2 * 60 * 1000
const MAX_CACHE_ENTRIES = 500
const STALE_ENTRY_GRACE_MS = 10 * 60 * 1000

const entries = new Map()
const VIEWS = ['full', 'summary']

function cacheKey(userId, view = 'full') {
  const id = String(userId || '').trim()
  if (!id) return ''
  return JSON.stringify([id, view === 'summary' ? 'summary' : 'full'])
}

function getEntry(userId, view) {
  const key = cacheKey(userId, view)

  if (!key) {
    throw new Error('User ID is required for My Stories cache')
  }

  let entry = entries.get(key)

  if (!entry) {
    entry = {
      data: null,
      expiresAt: 0,
      request: null,
      generation: 0,
      lastAccessAt: Date.now(),
    }
    entries.set(key, entry)
  }

  entry.lastAccessAt = Date.now()
  return { key, entry }
}

function pruneCache(now = Date.now()) {
  if (entries.size <= MAX_CACHE_ENTRIES) return

  for (const [key, entry] of entries) {
    if (entries.size <= MAX_CACHE_ENTRIES) return
    if (entry.request) continue

    if (
      entry.expiresAt <= now ||
      now - entry.lastAccessAt > STALE_ENTRY_GRACE_MS
    ) {
      entries.delete(key)
    }
  }

  if (entries.size <= MAX_CACHE_ENTRIES) return

  const candidates = []

  for (const [key, entry] of entries) {
    if (!entry.request) {
      candidates.push([key, entry.lastAccessAt])
    }
  }

  candidates.sort((a, b) => a[1] - b[1])

  for (const [key] of candidates) {
    if (entries.size <= MAX_CACHE_ENTRIES) break

    const entry = entries.get(key)

    if (entry && !entry.request) {
      entries.delete(key)
    }
  }
}

export function invalidateMyStoriesCache(userId) {
  if (!String(userId || '').trim()) return

  // A mutation invalidates both representations, including in-flight loads.
  // Do not create an entry for an unused representation.
  for (const view of VIEWS) {
    const entry = entries.get(cacheKey(userId, view))
    if (!entry) continue
    entry.generation += 1
    entry.data = null
    entry.expiresAt = 0
    entry.request = null
  }

  pruneCache()
}

export async function getCachedMyStories(userId, loader, { view = 'full' } = {}) {
  if (typeof loader !== 'function') {
    throw new Error('My Stories cache loader is required')
  }

  const now = Date.now()
  const { entry } = getEntry(userId, view)

  if (
    Array.isArray(entry.data) &&
    now < entry.expiresAt
  ) {
    return entry.data
  }

  if (entry.request) {
    return entry.request
  }

  const requestGeneration = entry.generation

  const request = Promise.resolve()
    .then(loader)
    .then((stories) => {
      const safeStories = Array.isArray(stories)
        ? stories
        : []

      if (entry.generation === requestGeneration) {
        entry.data = safeStories
        entry.expiresAt = Date.now() + CACHE_TTL_MS
      }

      return safeStories
    })

  entry.request = request

  try {
    return await request
  } finally {
    if (entry.request === request) {
      entry.request = null
    }

    pruneCache()
  }
}
