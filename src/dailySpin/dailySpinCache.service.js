// Only public, non-sensitive rule/configuration snapshots belong in this cache.
// Never cache spend authorization, spin results, wallet balances or eligibility here.
const MAX_ITEMS = 32
const MAX_TTL_MS = 60 * 60 * 1000
const values = new Map()
const pending = new Map()

function validKey(key) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9:_-]{1,120}$/.test(key)) {
    throw new TypeError('INVALID_DAILY_SPIN_CACHE_KEY')
  }
  return key
}

export function invalidateDailySpinPublicCache(key) {
  if (key === undefined) {
    values.clear()
    pending.clear()
    return
  }
  const safeKey = validKey(key)
  values.delete(safeKey)
  pending.delete(safeKey)
}

export async function readDailySpinPublicCache(key, loader, { ttlMs = MAX_TTL_MS } = {}) {
  const safeKey = validKey(key)
  if (typeof loader !== 'function') throw new TypeError('INVALID_CACHE_LOADER')
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_TTL_MS) {
    throw new RangeError('INVALID_DAILY_SPIN_CACHE_TTL')
  }
  const existing = values.get(safeKey)
  if (existing && existing.expiresAt > Date.now()) {
    values.delete(safeKey)
    values.set(safeKey, existing)
    return existing.value
  }
  values.delete(safeKey)
  if (pending.has(safeKey)) return pending.get(safeKey)
  const work = Promise.resolve().then(loader)
  pending.set(safeKey, work)
  try {
    const value = await work
    // Do not cache a value if invalidation happened during the fetch.
    if (pending.get(safeKey) === work) {
      values.set(safeKey, { value, expiresAt: Date.now() + ttlMs })
      while (values.size > MAX_ITEMS) values.delete(values.keys().next().value)
    }
    return value
  } finally {
    if (pending.get(safeKey) === work) pending.delete(safeKey)
  }
}

export function dailySpinPublicCacheStats() {
  return Object.freeze({ entries: values.size, in_flight: pending.size, max_entries: MAX_ITEMS })
}
