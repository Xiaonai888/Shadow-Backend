import { supabase } from '../config/supabase.js'
import { markRequestDiagnostic } from './trafficDiagnostic.service.js'

const DEFAULT_KEYS = [
  'home',
  'slides',
  'stories',
  'genres',
  'ranking',
  'tasks',
  'notifications',
  'comments',
  'library',
]

const VERSION_CACHE_TTL_MS = 60 * 1000
const VERSION_ERROR_LOG_INTERVAL_MS = 60 * 1000
// Public keys are arbitrary strings. Keep their lifetime and working-set size bounded.
// This does not change the existing 60-second freshness or any version number.
const MAX_VERSION_CACHE_KEYS = 1024
const versionCache = new Map()
const versionCacheFetchedAt = new Map()
const keyLoadPromises = new Map()
const lastVersionErrorLog = new Map()

function logContentVersionError(stage, error, keyCount) {
  const code = String(error?.code || 'UNKNOWN').slice(0, 40)
  const message = String(error?.message || error || 'Unknown error')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .slice(0, 180)
  const details = String(error?.details || '').slice(0, 160)
  const hint = String(error?.hint || '').slice(0, 160)
  const status = Number(error?.status || error?.statusCode || 0)
  const diagnostic = {
    feature: 'content_versions',
    error_stage: stage,
    error_code: code,
    error_message: message,
    error_status: status || 'unknown',
    requested_key_count: keyCount,
  }

  markRequestDiagnostic(diagnostic)

  const logKey = `${stage}:${code}`
  const now = Date.now()
  const last = Number(lastVersionErrorLog.get(logKey) || 0)
  if (now - last < VERSION_ERROR_LOG_INTERVAL_MS) return
  lastVersionErrorLog.set(logKey, now)
  if (lastVersionErrorLog.size > 20) {
    lastVersionErrorLog.delete(lastVersionErrorLog.keys().next().value)
  }

  console.warn('CONTENT_VERSIONS_DB_ERROR', JSON.stringify({
    stage,
    code,
    status: status || null,
    message,
    details,
    hint,
    requested_key_count: keyCount,
    fallback: 'cached_or_default_version',
  }))
}

function cleanKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 80)
}

function normalizeKeys(keys) {
  return [
    ...new Set(
      (Array.isArray(keys) ? keys : DEFAULT_KEYS)
        .map(cleanKey)
        .filter(Boolean)
    ),
  ]
}

function fallbackVersion(key) {
  return {
    key,
    version: 1,
    updated_at: new Date().toISOString(),
  }
}

function rememberVersion(key, value, fetchedAt = Date.now()) {
  // LRU: promote hot keys; evict only the oldest completed entries.
  versionCache.delete(key)
  versionCacheFetchedAt.delete(key)
  versionCache.set(key, value)
  versionCacheFetchedAt.set(key, fetchedAt)
  while (versionCache.size > MAX_VERSION_CACHE_KEYS) {
    const oldest = versionCache.keys().next().value
    if (oldest === undefined) break
    versionCache.delete(oldest)
    versionCacheFetchedAt.delete(oldest)
  }
  return value
}

function cachedVersion(key) {
  const value = versionCache.get(key)
  if (!value) return null
  // Reading also updates recency; it does NOT extend the 60-second TTL.
  rememberVersion(key, value, versionCacheFetchedAt.get(key))
  return value
}

function cacheRow(row) {
  const key = cleanKey(row?.content_key || row?.key)
  if (!key) return null
  const value = {
    key,
    version: Number(row?.version || 1),
    updated_at: row?.updated_at || new Date().toISOString(),
  }
  return rememberVersion(key, value)
}

async function loadMissingKeys(keys) {
  const now = Date.now()
  const missing = keys.filter(
    (key) =>
      !keyLoadPromises.has(key) &&
      (!versionCache.has(key) ||
        now - Number(versionCacheFetchedAt.get(key) || 0) >= VERSION_CACHE_TTL_MS)
  )

  if (missing.length) {
    const loadPromise = (async () => {
      const { data, error } = await supabase
        .from('content_versions')
        .select('content_key, version, updated_at')
        .in('content_key', missing)

      if (error) throw error
      const found = new Set()
      for (const row of data || []) {
        const cached = cacheRow(row)
        if (cached) found.add(cached.key)
      }
      for (const key of missing) {
        if (!found.has(key)) rememberVersion(key, fallbackVersion(key))
      }
    })()

    for (const key of missing) keyLoadPromises.set(key, loadPromise)
    const clearPending = () => {
      for (const key of missing) {
        if (keyLoadPromises.get(key) === loadPromise) keyLoadPromises.delete(key)
      }
    }
    void loadPromise.then(clearPending, clearPending)
  }

  const waits = [
    ...new Set(keys.map((key) => keyLoadPromises.get(key)).filter(Boolean)),
  ]
  if (waits.length) await Promise.all(waits)
}

export async function getContentVersions(keys = DEFAULT_KEYS) {
  const cleanKeys = normalizeKeys(keys)
  if (!cleanKeys.length) return {}

  try {
    await loadMissingKeys(cleanKeys)
  } catch (error) {
    logContentVersionError('read_content_versions', error, cleanKeys.length)
  }

  return cleanKeys.reduce((acc, key) => {
    acc[key] = cachedVersion(key) || fallbackVersion(key)
    return acc
  }, {})
}

export async function bumpContentVersions(keys = []) {
  const cleanKeys = normalizeKeys(Array.isArray(keys) ? keys : [keys])
  if (!cleanKeys.length) return {}

  try {
    const current = await getContentVersions(cleanKeys)
    const now = new Date().toISOString()
    const payload = cleanKeys.map((key) => ({
      content_key: key,
      version: Number(current[key]?.version || 1) + 1,
      updated_at: now,
    }))

    const { data, error } = await supabase
      .from('content_versions')
      .upsert(payload, { onConflict: 'content_key' })
      .select('content_key, version, updated_at')

    if (error) throw error
    const result = {}
    for (const row of data || []) {
      const cached = cacheRow(row)
      if (cached) result[cached.key] = cached
    }
    for (const item of payload) {
      const key = item.content_key
      if (!result[key]) result[key] = cacheRow(item)
    }
    return result
  } catch (error) {
    logContentVersionError('write_content_versions', error, cleanKeys.length)
    return cleanKeys.reduce((acc, key) => {
      acc[key] = cachedVersion(key) || fallbackVersion(key)
      return acc
    }, {})
  }
}

// Diagnostic only: no keys, tokens, version contents or private data returned.
export function getContentVersionCacheStats() {
  return {
    entries: versionCache.size,
    fetched_at_entries: versionCacheFetchedAt.size,
    pending_keys: keyLoadPromises.size,
    max_entries: MAX_VERSION_CACHE_KEYS,
    ttl_ms: VERSION_CACHE_TTL_MS,
  }
}
