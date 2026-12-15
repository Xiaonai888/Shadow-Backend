// Small process-local cache for private, read-only Database IO archive objects.
// No missing/error caching. Writers must use the uncached read path.
export function createDatabaseIoReadCache({
  read, now = Date.now, ttlMs = 60_000, maxEntries = 48,
  maxBytes = 8 * 1024 * 1024, maxPending = 6,
} = {}) {
  if (typeof read !== 'function' || typeof now !== 'function' ||
      ![ttlMs,maxEntries,maxBytes,maxPending].every(n=>Number.isSafeInteger(n)&&n>0)) {
    throw new TypeError('Invalid Database IO read cache configuration.')
  }
  const cache = new Map(), pending = new Map()
  let bytes = 0
  function remove(key) {
    const entry = cache.get(key)
    if (entry) { bytes -= entry.size; cache.delete(key) }
  }
  function prune(at) {
    for (const [key, entry] of cache) if (entry.until <= at) remove(key)
  }
  function invalidate(key) {
    remove(key)
    // Detach the old promise so new readers cannot join it, and it cannot
    // populate the cache when it eventually finishes.
    pending.delete(key)
  }
  function clear() {
    cache.clear(); pending.clear(); bytes = 0
  }
  async function get(key) {
    const at = now()
    prune(at)
    const hit = cache.get(key)
    if (hit) { cache.delete(key); cache.set(key,hit); return JSON.parse(hit.json) }
    const active = pending.get(key)
    if (active) return JSON.parse(await active)
    if (pending.size >= maxPending) return read(key)
    const job = Promise.resolve().then(async () => {
      const value = await read(key)
      if (value == null) return 'null'
      const json = JSON.stringify(value)
      const size = 2 * (json.length + key.length) + 256
      const completed = now(), until = at + ttlMs
      if (value.version === 1 && pending.get(key) === job && size <= maxBytes && until > completed) {
        prune(completed)
        while (cache.size >= maxEntries || bytes + size > maxBytes) remove(cache.keys().next().value)
        cache.set(key,{json,size,until}); bytes += size
      }
      return json
    })
    pending.set(key,job)
    try { return JSON.parse(await job) }
    finally { if (pending.get(key) === job) pending.delete(key) }
  }
  return { get, invalidate, clear }
}
