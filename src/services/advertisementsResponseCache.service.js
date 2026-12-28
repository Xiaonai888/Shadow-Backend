import { createHash } from 'node:crypto'

const advertisementResponseCache = new Map()
const advertisementResponseInFlight = new Map()
const adminAdvertisementResponseCache = new Map()
const adminAdvertisementResponseInFlight = new Map()
let advertisementResponseCacheVersion = 0

const ROTATING_PLACEMENTS = new Set(['opening', 'freeUnlock', 'me'])
const MAX_CACHE_AGE_MS = 60 * 60 * 1000
const MAX_ADMIN_CACHE_ENTRIES = 100
const MAX_ADMIN_CACHE_BYTES = 4 * 1024 * 1024
const MAX_ADMIN_ENTRY_BYTES = 256 * 1024
const MAX_PUBLIC_CACHE_ENTRIES = 32
const MAX_PUBLIC_CACHE_BYTES = 2 * 1024 * 1024
const MAX_PUBLIC_ENTRY_BYTES = 256 * 1024
const MAX_INFLIGHT = 64
let adminCacheBytes = 0
let publicCacheBytes = 0

function sizeOf(body) {
  try { return Buffer.byteLength(JSON.stringify(body), 'utf8') } catch { return Infinity }
}

function removeAdmin(key) {
  const item = adminAdvertisementResponseCache.get(key)
  if (item) adminCacheBytes -= item.bytes
  adminAdvertisementResponseCache.delete(key)
}
function removePublic(key) {
  const item = advertisementResponseCache.get(key)
  if (item) publicCacheBytes -= item.bytes
  advertisementResponseCache.delete(key)
}
function rememberAdmin(key, entry) {
  const bytes = sizeOf(entry.body)
  if (!Number.isFinite(bytes) || bytes > MAX_ADMIN_ENTRY_BYTES) return false
  removeAdmin(key)
  while (adminAdvertisementResponseCache.size >= MAX_ADMIN_CACHE_ENTRIES ||
    adminCacheBytes + bytes > MAX_ADMIN_CACHE_BYTES) {
    const oldest = adminAdvertisementResponseCache.keys().next().value
    if (oldest === undefined) return false
    removeAdmin(oldest)
  }
  adminAdvertisementResponseCache.set(key, { ...entry, bytes })
  adminCacheBytes += bytes
  return true
}
function rememberPublic(key, entry) {
  const bytes = sizeOf(entry.body)
  if (!Number.isFinite(bytes) || bytes > MAX_PUBLIC_ENTRY_BYTES) return false
  removePublic(key)
  while (advertisementResponseCache.size >= MAX_PUBLIC_CACHE_ENTRIES ||
    publicCacheBytes + bytes > MAX_PUBLIC_CACHE_BYTES) {
    const oldest = advertisementResponseCache.keys().next().value
    if (oldest === undefined) return false
    removePublic(oldest)
  }
  advertisementResponseCache.set(key, { ...entry, bytes })
  publicCacheBytes += bytes
  return true
}

function getCacheKey(req) {
  const placement = String(req.query?.placement || '').trim()
  return placement.length <= 80 ? placement : ''
}

function getAdminCacheKey(req) {
  // The route runs requireAdmin first. NEVER share an admin response across
  // credentials, sessions or an unauthenticated request.
  if (req.method !== 'GET' || !req.admin) return ''
  const authorization = String(req.headers?.authorization || '')
  const url = String(req.originalUrl || req.url || '').trim()
  if (!authorization.startsWith('Bearer ') || authorization.length > 8192 || !url || url.length > 2048) return ''
  return createHash('sha256').update(authorization).update('\0').update(url).digest('hex')
}

function getExpiresAt(key, body) {
  const now = Date.now()
  const maxExpiresAt = now + MAX_CACHE_AGE_MS
  if (!ROTATING_PLACEMENTS.has(key) || body?.rotation?.mode !== 'auto') return maxExpiresAt
  const seconds = Number(body?.rotation?.rotate_every_seconds || 0)
  const startedAt = Date.parse(body?.rotation?.rotation_started_at || '')
  if (!Number.isFinite(seconds) || seconds <= 0) return now + 1000
  const stepMs = seconds * 1000
  if (!Number.isFinite(startedAt)) return now + Math.min(stepMs, 60000, MAX_CACHE_AGE_MS)
  const elapsedMs = Math.max(0, now - startedAt)
  return Math.min(maxExpiresAt, now + Math.max(1, stepMs - (elapsedMs % stepMs)))
}

export function invalidateAdvertisementResponseCache(placement = '') {
  const key = String(placement || '').trim()
  if (key) {
    removePublic(key)
    advertisementResponseInFlight.delete(key)
  } else {
    advertisementResponseCache.clear()
    publicCacheBytes = 0
    advertisementResponseInFlight.clear()
  }
  adminAdvertisementResponseCache.clear()
  adminCacheBytes = 0
  adminAdvertisementResponseInFlight.clear()
  advertisementResponseCacheVersion += 1
}

export function cacheAdminAdvertisementResponse(req, res, next) {
  const key = getAdminCacheKey(req)
  if (!key) return next()
  let cached = adminAdvertisementResponseCache.get(key)
  if (cached?.expiresAt <= Date.now()) { removeAdmin(key); cached = null }
  if (cached) {
    // True LRU: hot admin views remain cached when unrelated URLs are loaded.
    removeAdmin(key)
    rememberAdmin(key, cached)
    res.setHeader('X-Shadow-Admin-Advertisement-Cache', 'HIT')
    return res.status(cached.statusCode || 200).json(cached.body)
  }
  const version = advertisementResponseCacheVersion
  const existing = adminAdvertisementResponseInFlight.get(key)
  if (existing) {
    res.setHeader('X-Shadow-Admin-Advertisement-Cache', 'WAIT')
    existing.then(entry => {
      if (res.headersSent || res.writableEnded || res.destroyed) return
      if (version !== advertisementResponseCacheVersion) return cacheAdminAdvertisementResponse(req, res, next)
      if (!entry || entry.expiresAt <= Date.now()) return next()
      return res.status(entry.statusCode || 200).json(entry.body)
    }).catch(next)
    return
  }
  res.setHeader('X-Shadow-Admin-Advertisement-Cache', 'MISS')
  if (adminAdvertisementResponseInFlight.size >= MAX_INFLIGHT) return next()
  let resolvePending
  const pending = new Promise(resolve => { resolvePending = resolve })
  adminAdvertisementResponseInFlight.set(key, pending)
  let settled = false
  function settle(entry = null) {
    if (settled) return
    settled = true
    if (adminAdvertisementResponseInFlight.get(key) === pending) adminAdvertisementResponseInFlight.delete(key)
    resolvePending(entry)
  }
  res.once('finish', () => settle())
  res.once('close', () => settle())
  const originalJson = res.json.bind(res)
  res.json = body => {
    let entry = null
    if (!settled && res.statusCode >= 200 && res.statusCode < 300 && body?.ok !== false &&
      version === advertisementResponseCacheVersion) {
      const candidate = { body, statusCode: res.statusCode, expiresAt: Date.now() + MAX_CACHE_AGE_MS }
      if (rememberAdmin(key, candidate)) entry = candidate
    }
    settle(entry)
    return originalJson(body)
  }
  return next()
}

export function cacheAdvertisementResponse(req, res, next) {
  const key = getCacheKey(req)
  if (!key) return next()
  let cached = advertisementResponseCache.get(key)
  if (cached?.expiresAt <= Date.now()) { removePublic(key); cached = null }
  if (cached) {
    removePublic(key)
    rememberPublic(key, cached)
    res.setHeader('X-Shadow-Advertisement-Cache', 'HIT')
    return res.status(cached.statusCode || 200).json(cached.body)
  }
  const version = advertisementResponseCacheVersion
  const existing = advertisementResponseInFlight.get(key)
  if (existing) {
    res.setHeader('X-Shadow-Advertisement-Cache', 'WAIT')
    existing.then(entry => {
      if (res.headersSent || res.writableEnded || res.destroyed) return
      if (version !== advertisementResponseCacheVersion) return cacheAdvertisementResponse(req, res, next)
      if (!entry || entry.expiresAt <= Date.now()) return next()
      return res.status(entry.statusCode || 200).json(entry.body)
    }).catch(next)
    return
  }
  res.setHeader('X-Shadow-Advertisement-Cache', 'MISS')
  if (advertisementResponseInFlight.size >= MAX_INFLIGHT) return next()
  let resolvePending
  const pending = new Promise(resolve => { resolvePending = resolve })
  advertisementResponseInFlight.set(key, pending)
  let settled = false
  function settle(entry = null) {
    if (settled) return
    settled = true
    if (advertisementResponseInFlight.get(key) === pending) advertisementResponseInFlight.delete(key)
    resolvePending(entry)
  }
  res.once('finish', () => settle())
  res.once('close', () => settle())
  const originalJson = res.json.bind(res)
  res.json = body => {
    let entry = null
    if (!settled && res.statusCode >= 200 && res.statusCode < 300 && body?.ok !== false &&
      version === advertisementResponseCacheVersion) {
      const candidate = { body, statusCode: res.statusCode, expiresAt: getExpiresAt(key, body) }
      if (rememberPublic(key, candidate)) entry = candidate
    }
    settle(entry)
    return originalJson(body)
  }
  return next()
}
