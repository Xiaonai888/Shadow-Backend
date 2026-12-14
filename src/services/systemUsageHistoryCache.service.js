// Shared, process-local cache for exact history ranges. It does not change
// history aggregation or omit diagnostics. Never round the requested range.
const MINUTE = 60_000
const MAX_RANGE = 31 * 24 * 60 * MINUTE

export function createSystemUsageHistoryCache({
  load,
  now = Date.now,
  maxEntries = 6,
  maxBytes = 8 * 1024 * 1024,
  maxPending = 4,
  liveTtlMs = 5_000,
  historicalTtlMs = 60_000,
  partialTtlMs = 5_000,
} = {}) {
  if (typeof load !== 'function' || typeof now !== 'function' ||
      ![maxEntries, maxBytes, maxPending, liveTtlMs, historicalTtlMs, partialTtlMs]
        .every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new TypeError('Invalid system usage history cache configuration.')
  }
  const cached = new Map()
  const pending = new Map()
  let bytes = 0

  function remove(key) {
    const row = cached.get(key)
    if (!row) return

    clearTimeout(row.expiryTimer)

    bytes -= row.bytes
    cached.delete(key)
  }

  function prune(at) {
    for (const [key, row] of cached) {
      if (row.expiresAt <= at) remove(key)
    }
  }

  return async function getHistory(input = {}) {
    const fromMs = new Date(input?.from || '').getTime()
    const toMs = new Date(input?.to || '').getTime()
    const at = now()
    // Preserve the existing loader's validation/errors; future-only requests
    // and unbounded ranges never enter the cache.
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) ||
        toMs <= fromMs || toMs - fromMs > MAX_RANGE || fromMs >= at) {
      return load(input)
    }
    const args = { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() }
    const key = `${args.from}|${args.to}`
    prune(at)
    const hit = cached.get(key)
    if (hit) {
      cached.delete(key)
      cached.set(key, hit)
      return JSON.parse(hit.json)
    }
    const active = pending.get(key)
    if (active) return JSON.parse(await active)
    // Bound tracked in-flight keys; do not reject existing legitimate history
    // requests when the cache is busy. Overflow uses the original loader.
    if (pending.size >= maxPending) return load(args)

    const job = Promise.resolve().then(async () => {
      const result = await load(args)
      // HTTP history/report results are JSON. Store a serialized copy so one
      // consumer cannot mutate the cache or another concurrent consumer.
      const json = JSON.stringify(result)
      // Conservative estimate for a JS string, plus entry/key overhead.
      const size = json.length * 2 + key.length * 2 + 256
      const completed = now()
      const ttl = result?.coverage?.partial === true
        ? partialTtlMs
        : toMs > completed - 15 * MINUTE ? liveTtlMs : historicalTtlMs
      // TTL starts at the beginning of the load: a slow query cannot make an
      // already old live snapshot appear fresh for another full TTL.
      const expiresAt = at + ttl
      prune(completed)
      if (size <= maxBytes && expiresAt > completed) {
        while (cached.size >= maxEntries || bytes + size > maxBytes) {
          remove(cached.keys().next().value)
        }
        const entry = {
  json,
  bytes: size,
  expiresAt,
  expiryTimer: null,
}

entry.expiryTimer = setTimeout(() => {
  if (cached.get(key) === entry) {
    remove(key)
  }
}, Math.max(1, expiresAt - completed))

entry.expiryTimer.unref?.()

cached.set(key, entry)
bytes += size
      }
      return json
    })
    pending.set(key, job)
    try {
      return JSON.parse(await job)
    } finally {
      if (pending.get(key) === job) pending.delete(key)
    }
  }
}
