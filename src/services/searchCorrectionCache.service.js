import { normalizeSmartSearch } from './smartSearchCore.service.js'

// Scope must be built by the server from normalized access and search filters.
// Do not put tokens, session secrets, or private content in scope.
export function searchCorrectionKey(keyword, scope) {
  if (typeof keyword !== 'string' || !keyword.trim() || keyword.length > 120 ||
      !Array.isArray(scope) || !scope.length || scope.length > 24 ||
      !scope.every(v => v === null || typeof v === 'boolean' ||
        (typeof v === 'string' && v.length <= 120) || (typeof v === 'number' && Number.isFinite(v)))) return null
  const query = normalizeSmartSearch(keyword)
  return query ? JSON.stringify(['search-correction-v1', query, scope]) : null
}

export function normalizeSearchCorrection(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 120 || /[\r\n\p{Cc}]/u.test(value)) return ''
  const clean = value.normalize('NFKC').trim().replace(/\s+/gu, ' ')
  return clean.length <= 120 && /[\p{L}\p{N}]/u.test(clean) ? clean : ''
}

export function createSearchCorrectionCache({ now = Date.now, positiveTtlMs = 7 * 86_400_000, negativeTtlMs = 600_000, maxKeys = 512 } = {}) {
  for (const n of [positiveTtlMs, negativeTtlMs, maxKeys]) if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Invalid correction cache configuration')
  const cache = new Map()
  const validKey = key => typeof key === 'string' && key.length <= 4096 && key.startsWith('["search-correction-v1",')
  function get(key) {
    if (!validKey(key)) return { hit: false }
    const found = cache.get(key)
    if (!found || found.expires <= now()) { cache.delete(key); return { hit: false } }
    cache.delete(key); cache.set(key, found)
    return { hit: true, correction: found.correction }
  }
  function put(key, correction, ttl) {
    if (!validKey(key)) return false
    cache.delete(key)
    cache.set(key, { correction, expires: now() + ttl })
    while (cache.size > maxKeys) cache.delete(cache.keys().next().value)
    return true
  }
  return {
    get,
    setVerified(key, correction) {
      const clean = normalizeSearchCorrection(correction)
      return Boolean(clean && put(key, clean, positiveTtlMs))
    },
    setNoCorrection: key => put(key, null, negativeTtlMs),
    remove: key => cache.delete(key),
  }
}
