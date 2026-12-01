import { supabase } from '../config/supabase.js'

const HISTORY_DAYS = 30
const MAX_HISTORY_ROWS = 1000
const CACHE_TTL_MS = 5 * 60 * 1000
const MAX_CACHE_USERS = 100
const MAX_INFLIGHT = 128
const cache = new Map()
const inflight = new Map()
let rpcMissingUntil = 0

function countByCreator(rows, storyToCreator) {
  const counts = new Map()
  for (const row of rows || []) {
    const creatorId = storyToCreator.get(row.story_id)
    if (creatorId) counts.set(creatorId, (counts.get(creatorId) || 0) + 1)
  }
  return counts
}

async function readStoryCreatorMaps(authorStoryIds, readerStoryIds) {
  const [authorResult, readerResult] = await Promise.all([
    authorStoryIds.length ? supabase.from('author_page_stories').select('id, author_page_id')
      .in('id', authorStoryIds) : Promise.resolve({ data: [], error: null }),
    readerStoryIds.length ? supabase.from('reader_stories').select('id, user_id')
      .in('id', readerStoryIds) : Promise.resolve({ data: [], error: null }),
  ])
  if (authorResult.error) throw authorResult.error
  if (readerResult.error) throw readerResult.error
  return {
    authorStoryToCreator: new Map((authorResult.data || []).map(story => [story.id, story.author_page_id])),
    readerStoryToCreator: new Map((readerResult.data || []).map(story => [story.id, story.user_id])),
  }
}

async function loadInteractionHistoryLegacy(userId, historyStart) {
  const [authorViewsResult, readerViewsResult] = await Promise.all([
    supabase.from('author_page_story_views').select('story_id, viewed_at')
      .eq('viewer_user_id', userId).gte('viewed_at', historyStart).order('viewed_at', { ascending: false }).limit(MAX_HISTORY_ROWS),
    supabase.from('reader_story_views').select('story_id, viewed_at')
      .eq('viewer_user_id', userId).gte('viewed_at', historyStart).order('viewed_at', { ascending: false }).limit(MAX_HISTORY_ROWS),
  ])
  if (authorViewsResult.error) throw authorViewsResult.error
  if (readerViewsResult.error) throw readerViewsResult.error
  const authorViews = authorViewsResult.data || []
  const readerViews = readerViewsResult.data || []
  const authorStoryIds = [...new Set(authorViews.map(row => row.story_id).filter(Boolean))]
  const readerStoryIds = [...new Set(readerViews.map(row => row.story_id).filter(Boolean))]
  const { authorStoryToCreator, readerStoryToCreator } = await readStoryCreatorMaps(authorStoryIds, readerStoryIds)
  return { authorViewCounts: countByCreator(authorViews, authorStoryToCreator),
    readerViewCounts: countByCreator(readerViews, readerStoryToCreator) }
}

function parseCreatorCounts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Discover story history counts')
  const entries = Object.entries(value)
  let total = 0
  for (const [, count] of entries) {
    if (!Number.isSafeInteger(count) || count < 1) throw new Error('Invalid Discover story view count')
    total += count
  }
  if (total > MAX_HISTORY_ROWS) throw new Error('Discover story history count limit exceeded')
  return new Map(entries)
}

async function loadInteractionHistory(userId) {
  const historyStart = new Date(Date.now() - HISTORY_DAYS * 86400000).toISOString()
  if (Date.now() < rpcMissingUntil) return loadInteractionHistoryLegacy(userId, historyStart)
  const { data, error } = await supabase.rpc('get_discover_story_history_counts_v1', {
    p_user_id: userId, p_history_start: historyStart,
  })
  if (['PGRST202', '42883'].includes(String(error?.code || ''))) {
    rpcMissingUntil = Date.now() + 60000
    return loadInteractionHistoryLegacy(userId, historyStart)
  }
  if (error) throw error
  rpcMissingUntil = 0
  return { authorViewCounts: parseCreatorCounts(data?.author_view_counts),
    readerViewCounts: parseCreatorCounts(data?.reader_view_counts) }
}

function setCacheEntry(key, value) {
  const now = Date.now()
  for (const [id, entry] of cache) if (entry.expiresAt <= now) cache.delete(id)
  cache.delete(key)
  while (cache.size >= MAX_CACHE_USERS) cache.delete(cache.keys().next().value)
  cache.set(key, { value, expiresAt: now + CACHE_TTL_MS })
}

export function invalidateDiscoverStoryPersonalizationCache(userId) {
  const key = String(userId || '').trim()
  if (!key) return
  cache.delete(key)
  const request = inflight.get(key)
  if (request) request.invalidated = true
  inflight.delete(key)
}

export async function getDiscoverStoryInteractionHistory(userId) {
  const key = String(userId || '').trim()
  if (!key) return { authorViewCounts: new Map(), readerViewCounts: new Map() }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const cached = cache.get(key)
    if (cached && cached.expiresAt > Date.now()) {
      cache.delete(key)
      cache.set(key, cached)
      return cached.value
    }
    cache.delete(key)
    let request = inflight.get(key)
    if (!request) {
      if (inflight.size >= MAX_INFLIGHT) throw new Error('Discover history is busy')
      request = { invalidated: false, promise: null }
      request.promise = (async () => {
        const value = await loadInteractionHistory(key)
        if (request.invalidated) return null
        setCacheEntry(key, value)
        return value
      })().finally(() => {
        if (inflight.get(key) === request) inflight.delete(key)
      })
      inflight.set(key, request)
    }
    const value = await request.promise
    if (value && !request.invalidated) return value
  }
  throw new Error('Discover history changed during read')
}
