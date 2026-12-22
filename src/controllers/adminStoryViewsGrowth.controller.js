// NEW: src/controllers/adminStoryViewsGrowth.controller.js
// Story Growth is report-only. Do not alter episode-view counting or retries.
import { supabase } from '../config/supabase.js'

const CACHE_TTL_MS = 15 * 60 * 1000
const MAX_CACHE_KEYS = 12
const cache = new Map()
const inflight = new Map()
const ALLOWED_LIMITS = new Set([10, 100, 500, 1000])

const cambodiaToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)

function trimCache() {
  for (const [key, item] of cache) {
    if (item.expiresAt <= Date.now()) cache.delete(key)
  }
  while (cache.size >= MAX_CACHE_KEYS) cache.delete(cache.keys().next().value)
}

async function loadGrowth(limit, refresh = false) {
  const day = cambodiaToday()
  const key = `${day}:${limit}`
  trimCache()
  if (!refresh && cache.has(key)) return cache.get(key).value
  if (inflight.has(key)) return inflight.get(key)

  const task = (async () => {
    const { data, error } = await supabase.rpc('get_admin_story_views_growth_v1', { p_limit: limit })
    if (error) throw error
    if (data?.ok !== true || !Array.isArray(data?.items) || !Array.isArray(data?.chart)) {
      throw new Error('Invalid Story Growth response')
    }
    if (data.as_of !== day || data.items.length > limit) {
      throw new Error('Story Growth returned unexpected day or row limit')
    }
    trimCache()
    cache.set(key, { value: data, expiresAt: Date.now() + CACHE_TTL_MS })
    return data
  })()

  inflight.set(key, task)
  try { return await task }
  finally { if (inflight.get(key) === task) inflight.delete(key) }
}

export async function getAdminStoryViewsGrowth(req, res) {
  res.set('Cache-Control', 'private, no-store')
  const rawLimit = String(req.query.limit ?? '10')
  const limit = Number(rawLimit)
  if (!/^(10|100|500|1000)$/.test(rawLimit) || !ALLOWED_LIMITS.has(limit)) {
    return res.status(400).json({ ok: false, code: 'INVALID_LIMIT', message: 'Use limit 10, 100, 500 or 1000' })
  }
  try {
    const result = await loadGrowth(limit, req.query.refresh === '1')
    return res.status(200).json(result)
  } catch (error) {
    console.error('[ADMIN_STORY_VIEWS_GROWTH]', { code: error?.code || null, message: error?.message || String(error) })
    return res.status(500).json({ ok: false, code: 'STORY_VIEWS_GROWTH_FAILED', message: 'Story Growth report unavailable' })
  }
}
