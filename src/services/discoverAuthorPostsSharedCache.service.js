import { supabase } from '../config/supabase.js'

const CACHE_TTL_MS = 5 * 60 * 1000
const CANDIDATE_LIMIT = 300
const POST_WINDOW_DAYS = 30
const MAX_SNAPSHOTS = 4
const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024
const MAX_INFLIGHT = 16
const CONTROL_LIMIT = 10
const POST_SELECT = 'id, author_page_id, user_id, post_type, content, image_urls, status, like_count, comment_count, echo_count, created_at, updated_at'
const snapshots = new Map()
const inflightRequests = new Map()
let latestSnapshotAt = ''
let latestRequest = null
let cacheGeneration = 0
let rpcMissingUntil = 0

function normalizeSnapshotAt(value) {
  const date = new Date(value || Date.now())
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString()
}

function getCutoffAt(snapshotAt) {
  return new Date(new Date(snapshotAt).getTime() - POST_WINDOW_DAYS * 86400000).toISOString()
}

function compareNewest(first, second) {
  const difference = new Date(second?.created_at || 0).getTime() - new Date(first?.created_at || 0).getTime()
  return difference !== 0 ? difference : String(second?.id || '').localeCompare(String(first?.id || ''))
}

function removeSnapshot(key) {
  snapshots.delete(key)
  if (latestSnapshotAt === key) latestSnapshotAt = ''
}

function pruneSnapshots() {
  const now = Date.now()
  for (const [key, entry] of snapshots) {
    if (!entry || entry.expiresAt <= now) removeSnapshot(key)
  }
  let bytes = [...snapshots.values()].reduce((sum, entry) => sum + entry.bytes, 0)
  const ordered = [...snapshots.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)
  while (ordered.length && (snapshots.size > MAX_SNAPSHOTS || bytes > MAX_SNAPSHOT_BYTES)) {
    const [key, entry] = ordered.shift()
    bytes -= entry.bytes
    removeSnapshot(key)
  }
}

async function getControlPosts(ids, snapshotAt) {
  if (!ids.length) return []
  if (Date.now() >= rpcMissingUntil) {
    const { data, error } = await supabase.rpc('discover_control_latest_posts_v1', {
      p_author_page_ids: ids,
      p_snapshot_at: snapshotAt,
    })
    if (!error) {
      const allowed = new Set(ids)
      const seen = new Set()
      if (!Array.isArray(data) || data.length > ids.length || data.some(post => {
        const id = String(post?.author_page_id || '')
        if (!post?.id || !allowed.has(id) || seen.has(id)) return true
        seen.add(id)
        return false
      })) throw new Error('Invalid Discover control posts response')
      rpcMissingUntil = 0
      return data
    }
    if (!['PGRST202', '42883'].includes(String(error.code || ''))) throw error
    rpcMissingUntil = Date.now() + 60000
  }
  const results = await Promise.all(ids.map(authorPageId =>
    supabase.from('author_page_posts').select(POST_SELECT)
      .eq('author_page_id', authorPageId).eq('status', 'active')
      .lte('created_at', snapshotAt).order('created_at', { ascending: false })
      .order('id', { ascending: false }).limit(1).maybeSingle()
  ))
  for (const result of results) if (result.error) throw result.error
  return results.map(result => result.data).filter(Boolean)
}

async function loadCatalog(snapshotAt) {
  const [controlResult, candidateResult] = await Promise.all([
    supabase.from('admin_discover_control_authors').select('author_page_id')
      .order('created_at', { ascending: false }).limit(CONTROL_LIMIT),
    supabase.from('author_page_posts').select(POST_SELECT).eq('status', 'active')
      .lte('created_at', snapshotAt).gte('created_at', getCutoffAt(snapshotAt))
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(CANDIDATE_LIMIT),
  ])
  if (controlResult.error) throw controlResult.error
  if (candidateResult.error) throw candidateResult.error
  const discoverControlAuthorPageIds = [...new Set((controlResult.data || [])
    .map(row => String(row.author_page_id || '')).filter(Boolean))].slice(0, CONTROL_LIMIT)
  const controlPosts = await getControlPosts(discoverControlAuthorPageIds, snapshotAt)
  const postById = new Map()
  for (const post of [...(candidateResult.data || []), ...controlPosts]) {
    if (post?.id) postById.set(String(post.id), post)
  }
  const posts = [...postById.values()].sort(compareNewest)
  const authorPageIds = [...new Set(posts.map(post => post.author_page_id).filter(Boolean))]
  const postIds = [...new Set(posts.map(post => post.id).filter(Boolean))]
  const [pagesResult, hashtagsResult] = await Promise.all([
    authorPageIds.length ? supabase.from('author_pages')
      .select('id, user_id, page_name, page_username, avatar_url, status, total_followers')
      .in('id', authorPageIds).eq('status', 'active') : Promise.resolve({ data: [], error: null }),
    postIds.length ? supabase.from('author_post_hashtags').select('post_id, hashtag_id')
      .in('post_id', postIds) : Promise.resolve({ data: [], error: null }),
  ])
  if (pagesResult.error) throw pagesResult.error
  if (hashtagsResult.error) throw hashtagsResult.error
  return { snapshotAt, discoverControlAuthorPageIds, candidatePosts: posts,
    pages: pagesResult.data || [], postHashtags: hashtagsResult.data || [] }
}

async function readSnapshot(snapshotAt, makeLatest) {
  pruneSnapshots()
  const cached = snapshots.get(snapshotAt)
  if (cached && cached.expiresAt > Date.now()) {
    if (makeLatest) latestSnapshotAt = snapshotAt
    return cached.value
  }
  let request = inflightRequests.get(snapshotAt)
  if (!request) {
    if (inflightRequests.size >= MAX_INFLIGHT) throw new Error('Discover catalog is busy')
    const generation = cacheGeneration
    request = { generation, promise: null }
    request.promise = (async () => {
      const value = await loadCatalog(snapshotAt)
      if (generation !== cacheGeneration) return null
      const bytes = Buffer.byteLength(JSON.stringify(value))
      if (bytes <= MAX_SNAPSHOT_BYTES) {
        const now = Date.now()
        snapshots.set(snapshotAt, { value, bytes, createdAt: now, expiresAt: now + CACHE_TTL_MS })
        pruneSnapshots()
      }
      return value
    })().finally(() => {
      if (inflightRequests.get(snapshotAt) === request) inflightRequests.delete(snapshotAt)
    })
    inflightRequests.set(snapshotAt, request)
  }
  const value = await request.promise
  if (request.generation !== cacheGeneration || !value) return null
  if (makeLatest && snapshots.has(snapshotAt)) latestSnapshotAt = snapshotAt
  return value
}

export function invalidateDiscoverAuthorPostsSharedCache() {
  cacheGeneration += 1
  latestSnapshotAt = ''
  latestRequest = null
  snapshots.clear()
  inflightRequests.clear()
}

export async function getDiscoverAuthorPostsSharedCatalog({ snapshotAt = '' } = {}) {
  const requestedSnapshot = String(snapshotAt || '').trim()
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (requestedSnapshot) {
      const value = await readSnapshot(normalizeSnapshotAt(requestedSnapshot), false)
      if (value) return value
      continue
    }
    pruneSnapshots()
    if (latestSnapshotAt) {
      const cached = snapshots.get(latestSnapshotAt)
      if (cached && cached.expiresAt > Date.now()) return cached.value
    }
    let request = latestRequest
    if (!request) {
      request = { generation: cacheGeneration, promise: null }
      request.promise = readSnapshot(new Date().toISOString(), true).finally(() => {
        if (latestRequest === request) latestRequest = null
      })
      latestRequest = request
    }
    const value = await request.promise
    if (value && request.generation === cacheGeneration) return value
  }
  throw new Error('Discover catalog changed during read')
}
