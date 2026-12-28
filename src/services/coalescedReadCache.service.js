// Bounded process-local read cache. Only reads share promises; writes and
// authorization remain outside this helper. Invalidation detaches old loads
// so a completed pre-mutation request cannot repopulate an invalidated entry.
export function createCoalescedReadCache({ ttlMs, maxEntries, maxPending, batchSize = 1 }) {
  for (const n of [ttlMs, maxEntries, maxPending, batchSize]) {
    if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Invalid read cache limits')
  }
  const cache = new Map()
  const pending = new Map()

  function remember(key, value, now) {
    cache.delete(key)
    while (cache.size >= maxEntries) cache.delete(cache.keys().next().value)
    cache.set(key, { value, expiresAt: now + ttlMs })
  }

  function invalidate(key) {
    cache.delete(key)
    pending.delete(key)
  }

  function clear() {
    cache.clear()
    pending.clear()
  }

  async function readMany(keys, load, now = Date.now()) {
    const unique = [...new Set(keys)]
    const requests = new Map()
    const missing = []
    for (const key of unique) {
      const entry = cache.get(key)
      if (entry && entry.expiresAt > now) {
        // LRU: frequently read keys should not be evicted by cold keys.
        // This preserves read cache hit rate without increasing the RAM cap.
        cache.delete(key)
        cache.set(key, entry)
        requests.set(key, Promise.resolve(entry.value))
        continue
      }
      if (entry) cache.delete(key)
      if (pending.has(key)) requests.set(key, pending.get(key))
      else missing.push(key)
    }
    // Register missing keys synchronously before database I/O starts.
    // A shared query fetches at most batchSize keys. At capacity, untracked
    // keys still load normally but cannot add memory or repopulate a cache.
    let previous = Promise.resolve()
    for (let offset = 0; offset < missing.length; offset += batchSize) {
      const batch = missing.slice(offset, offset + batchSize)
      const task = previous.then(() => load(batch))
      previous = task // Do not start later batches after a database failure.
      for (const key of batch) {
        const request = task.then(values => {
          if (!(values instanceof Map) || !values.has(key)) {
            throw new Error('Incomplete coalesced read result')
          }
          const value = values.get(key)
          if (pending.get(key) === request) remember(key, value, now)
          return value
        }).finally(() => {
          if (pending.get(key) === request) pending.delete(key)
        })
        if (pending.size < maxPending) pending.set(key, request)
        requests.set(key, request)
      }
    }
    const values = await Promise.all(unique.map(key => requests.get(key)))
    return new Map(unique.map((key, index) => [key, values[index]]))
  }

  return { readMany, invalidate, clear }
}
