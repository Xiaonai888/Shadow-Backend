import { registerRuntimeInspectable } from './runtimeMemoryInspector.service.js'

const MAX_CACHE_ENTRIES = 100
const MAX_CACHE_BYTES = 8 * 1024 * 1024
const MAX_ENTRY_BYTES = 256 * 1024
const MAX_INFLIGHT = 64
const slidesResponseCache = new Map()
const slidesResponseInFlight = new Map()
let slidesResponseCacheVersion = 0
let cacheBytes = 0

function getCacheKey(req) {
  if (req.method !== 'GET') return ''
  const entries = Object.entries(req.query || {})
    .map(([key, value]) => [String(key), Array.isArray(value)
      ? [...value].map(String).sort() : String(value ?? '')])
    .sort(([left], [right]) => left.localeCompare(right))
  const key = JSON.stringify({ path: String(req.path || '/'), query: entries })
  return key.length <= 2048 ? key : ''
}
function remove(key) {
  const current = slidesResponseCache.get(key)
  if (current) cacheBytes -= current.bytes
  slidesResponseCache.delete(key)
}
function remember(key, entry) {
  let bytes
  try { bytes = Buffer.byteLength(JSON.stringify(entry.body), 'utf8') } catch { return false }
  if (!Number.isFinite(bytes) || bytes > MAX_ENTRY_BYTES) return false
  remove(key)
  while (slidesResponseCache.size >= MAX_CACHE_ENTRIES || cacheBytes + bytes > MAX_CACHE_BYTES) {
    const oldest = slidesResponseCache.keys().next().value
    if (oldest === undefined) return false
    remove(oldest)
  }
  slidesResponseCache.set(key, { ...entry, bytes })
  cacheBytes += bytes
  return true
}
function reply(res, entry) {
  if (entry.cacheControl) res.setHeader('Cache-Control', entry.cacheControl)
  return res.status(entry.statusCode || 200).json(entry.body)
}

export function invalidateSlidesResponseCache() {
  slidesResponseCache.clear()
  slidesResponseInFlight.clear()
  cacheBytes = 0
  slidesResponseCacheVersion += 1
}

export function cacheSlidesResponse(req, res, next) {
  const key = getCacheKey(req)
  if (!key) return next()
  const cached = slidesResponseCache.get(key)
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      remove(key)
      remember(key, cached)
      res.setHeader('X-Shadow-Slides-Cache', 'HIT')
      return reply(res, cached)
    }
    remove(key)
  }
  const version = slidesResponseCacheVersion
  const existing = slidesResponseInFlight.get(key)
  if (existing) {
    res.setHeader('X-Shadow-Slides-Cache', 'WAIT')
    existing.then(entry => {
      if (res.headersSent || res.writableEnded || res.destroyed) return
      if (version !== slidesResponseCacheVersion) return cacheSlidesResponse(req, res, next)
      if (!entry || entry.expiresAt <= Date.now()) return next()
      return reply(res, entry)
    }).catch(next)
    return
  }
  res.setHeader('X-Shadow-Slides-Cache', 'MISS')
  if (slidesResponseInFlight.size >= MAX_INFLIGHT) return next()
  let resolvePending
  const pending = new Promise(resolve => { resolvePending = resolve })
  slidesResponseInFlight.set(key, pending)
  let settled = false
  function settle(entry = null) {
    if (settled) return
    settled = true
    if (slidesResponseInFlight.get(key) === pending) slidesResponseInFlight.delete(key)
    resolvePending(entry)
  }
  res.once('finish', () => settle())
  res.once('close', () => settle())
  const originalJson = res.json.bind(res)
  res.json = body => {
    let entry = null
    if (!settled && res.statusCode >= 200 && res.statusCode < 300 && body?.ok !== false &&
      version === slidesResponseCacheVersion) {
      const candidate = { body, statusCode: res.statusCode,
        cacheControl: res.getHeader('Cache-Control') || '', expiresAt: Number.POSITIVE_INFINITY }
      if (remember(key, candidate)) entry = candidate
    }
    settle(entry)
    return originalJson(body)
  }
  return next()
}

registerRuntimeInspectable({
  name: 'Slides Response Cache',
  mode: 'memory_cache',
  reader: () => ({
    state: slidesResponseInFlight.size > 0 ? 'busy' : slidesResponseCache.size > 0 ? 'cached' : 'empty',
    entries: slidesResponseCache.size,
    in_flight: slidesResponseInFlight.size,
    max_entries: MAX_CACHE_ENTRIES,
    max_in_flight: MAX_INFLIGHT,
    max_bytes: MAX_CACHE_BYTES,
    cache_bytes: cacheBytes,
    cache_version: slidesResponseCacheVersion,
  }),
})
