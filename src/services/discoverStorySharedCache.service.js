import { supabase } from '../config/supabase.js'
import { registerRuntimeInspectable } from './runtimeMemoryInspector.service.js'

const CACHE_TTL_MS = 5 * 60 * 1000
const MAX_CACHE_BYTES = 4 * 1024 * 1024
let sharedCache = null
let sharedCacheExpiresAt = 0
let sharedCacheRequest = null
let sharedCacheGeneration = 0
let sharedCacheExpiryTimer = null

function clearSharedCache() {
  if (sharedCacheExpiryTimer !== null) clearTimeout(sharedCacheExpiryTimer)
  sharedCacheExpiryTimer = null
  sharedCache = null
  sharedCacheExpiresAt = 0
}

function storeSharedCache(value) {
  clearSharedCache()
  sharedCache = value
  sharedCacheExpiresAt = Date.now() + CACHE_TTL_MS
  const timer = setTimeout(() => {
    if (sharedCacheExpiryTimer === timer) clearSharedCache()
  }, CACHE_TTL_MS)
  sharedCacheExpiryTimer = timer
  timer.unref?.()
}

function filterUnexpiredStories(rows, nowMs) {
  return (Array.isArray(rows) ? rows : []).filter(story => {
    const expiresAt = new Date(story?.expires_at || 0).getTime()
    return Number.isFinite(expiresAt) && expiresAt > nowMs
  })
}

function normalizeCache(value, nowMs) {
  return { ...value, authorStories: filterUnexpiredStories(value?.authorStories, nowMs),
    readerStories: filterUnexpiredStories(value?.readerStories, nowMs) }
}

async function loadSharedCatalog(nowIso) {
  const [authorStoriesResult, readerStoriesResult] = await Promise.all([
    supabase.from('author_page_stories')
      .select('id, author_page_id, media_type, media_url, mime_type, caption, alt_text, text_overlay, text_overlay_style, mention_username, mention_target_type, mention_target_id, link_url, allow_messages, view_count, created_at, expires_at')
      .eq('status', 'active').gt('expires_at', nowIso).order('created_at', { ascending: false }).limit(300),
    supabase.from('reader_stories')
      .select('id, user_id, media_type, media_url, mime_type, caption, alt_text, text_overlay, text_overlay_style, mention_username, mention_target_type, mention_target_id, link_url, allow_messages, view_count, created_at, expires_at')
      .eq('status', 'active').gt('expires_at', nowIso).order('created_at', { ascending: false }).limit(300),
  ])
  if (authorStoriesResult.error) throw authorStoriesResult.error
  if (readerStoriesResult.error) throw readerStoriesResult.error
  const authorStories = authorStoriesResult.data || []
  const readerStories = readerStoriesResult.data || []
  const authorPageIds = [...new Set(authorStories.map(story => story.author_page_id).filter(Boolean))]
  const readerIds = [...new Set(readerStories.map(story => story.user_id).filter(Boolean))]
  const [authorPagesResult, readersResult] = await Promise.all([
    authorPageIds.length ? supabase.from('author_pages').select('id, user_id, page_name, page_username, avatar_url, status')
      .in('id', authorPageIds).eq('status', 'active') : Promise.resolve({ data: [], error: null }),
    readerIds.length ? supabase.from('users').select('id, name, username, avatar_url, is_active')
      .in('id', readerIds).eq('is_active', true) : Promise.resolve({ data: [], error: null }),
  ])
  if (authorPagesResult.error) throw authorPagesResult.error
  if (readersResult.error) throw readersResult.error
  return { authorStories, readerStories, authorPages: authorPagesResult.data || [], readers: readersResult.data || [] }
}

export function invalidateDiscoverStorySharedCache() {
  sharedCacheGeneration += 1
  clearSharedCache()
  sharedCacheRequest = null
}

export async function getDiscoverStorySharedCatalog(nowIso = new Date().toISOString()) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const nowMs = Date.now()
    if (sharedCache && nowMs < sharedCacheExpiresAt) return normalizeCache(sharedCache, nowMs)
    clearSharedCache()
    let request = sharedCacheRequest
    if (!request) {
      const generation = sharedCacheGeneration
      request = { generation, promise: null }
      request.promise = (async () => {
        const value = await loadSharedCatalog(attempt === 0 ? nowIso : new Date().toISOString())
        if (generation !== sharedCacheGeneration) return null
        if (Buffer.byteLength(JSON.stringify(value)) <= MAX_CACHE_BYTES) {
          storeSharedCache(value)
        }
        return value
      })().finally(() => {
        if (sharedCacheRequest === request) sharedCacheRequest = null
      })
      sharedCacheRequest = request
    }
    const value = await request.promise
    if (value && request.generation === sharedCacheGeneration) return normalizeCache(value, Date.now())
  }
  throw new Error('Discover story catalog changed during read')
}

registerRuntimeInspectable({
  name: 'Discover Story Shared Cache', mode: 'ttl_cache',
  reader: () => {
    const now = Date.now()
    const authorStories = sharedCache?.authorStories?.length || 0
    const readerStories = sharedCache?.readerStories?.length || 0
    const authorPages = sharedCache?.authorPages?.length || 0
    const readers = sharedCache?.readers?.length || 0
    return {
      state: sharedCacheRequest ? 'loading' : sharedCache ? now < sharedCacheExpiresAt ? 'cached' : 'expired' : 'empty',
      entries: authorStories + readerStories + authorPages + readers,
      author_stories: authorStories, reader_stories: readerStories, author_pages: authorPages, readers,
      request_in_flight: Boolean(sharedCacheRequest), ttl_seconds: CACHE_TTL_MS / 1000,
      expires_in_seconds: sharedCache ? Math.max(0, Math.ceil((sharedCacheExpiresAt - now) / 1000)) : 0,
      generation: sharedCacheGeneration,
    }
  },
})
