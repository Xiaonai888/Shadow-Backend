const MAX_CACHE_ENTRIES = 100
const MAX_CACHE_BYTES = 1024 * 1024
const CACHE_TTL_MS = 5 * 60 * 1000
const MAX_INFLIGHT = 32
const genresResponseCache = new Map()
const genresResponseInFlight = new Map()
let genresResponseCacheVersion = 0

function getCacheKey(req) {
  const query = req.query || {}
  return JSON.stringify({ path: String(req.path || '/'),
    includeInactive: query.include_inactive === 'true' || query.includeInactive === 'true' })
}

function setCacheEntry(key, entry) {
  let bytes
  try { bytes = Buffer.byteLength(JSON.stringify(entry.body)) } catch { return }
  if (bytes > MAX_CACHE_BYTES) return
  genresResponseCache.delete(key)
  genresResponseCache.set(key, { ...entry, bytes })
  let totalBytes = [...genresResponseCache.values()].reduce((sum, value) => sum + value.bytes, 0)
  while (genresResponseCache.size > MAX_CACHE_ENTRIES || totalBytes > MAX_CACHE_BYTES) {
    const oldest = genresResponseCache.keys().next().value
    totalBytes -= genresResponseCache.get(oldest).bytes
    genresResponseCache.delete(oldest)
  }
}

export function invalidateGenresResponseCache() {
  genresResponseCacheVersion += 1
  genresResponseCache.clear()
  genresResponseInFlight.clear()
}

export function cacheGenresResponse(req, res, next) {
  const key = getCacheKey(req)
  const cached = genresResponseCache.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    genresResponseCache.delete(key)
    genresResponseCache.set(key, cached)
    res.setHeader('X-Shadow-Genres-Cache', 'HIT')
    return res.status(cached.statusCode || 200).json(cached.body)
  }
  genresResponseCache.delete(key)
  const requestVersion = genresResponseCacheVersion
  const existingInFlight = genresResponseInFlight.get(key)
  if (existingInFlight) {
    res.setHeader('X-Shadow-Genres-Cache', 'WAIT')
    existingInFlight.then(entry => {
      if (res.headersSent || res.writableEnded || res.destroyed) return
      if (requestVersion !== genresResponseCacheVersion || (entry && entry.expiresAt <= Date.now())) {
        return cacheGenresResponse(req, res, next)
      }
      if (entry) return res.status(entry.statusCode || 200).json(entry.body)
      return next()
    }).catch(next)
    return
  }
  res.setHeader('X-Shadow-Genres-Cache', 'MISS')
  if (genresResponseInFlight.size >= MAX_INFLIGHT) return next()
  let resolveInFlight
  const inFlightPromise = new Promise(resolve => { resolveInFlight = resolve })
  genresResponseInFlight.set(key, inFlightPromise)
  let settled = false
  const settleInFlight = (entry = null) => {
    if (settled) return
    settled = true
    if (genresResponseInFlight.get(key) === inFlightPromise) genresResponseInFlight.delete(key)
    resolveInFlight(entry)
  }
  res.once('finish', () => settleInFlight())
  res.once('close', () => settleInFlight())
  const originalJson = res.json.bind(res)
  res.json = body => {
    let entry = null
    if (!settled && res.statusCode >= 200 && res.statusCode < 300 && body?.ok !== false &&
        genresResponseCacheVersion === requestVersion) {
      entry = { body, statusCode: res.statusCode, expiresAt: Date.now() + CACHE_TTL_MS }
      setCacheEntry(key, entry)
    }
    settleInFlight(entry)
    return originalJson(body)
  }
  return next()
}
