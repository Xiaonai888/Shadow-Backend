import { supabase } from '../config/supabase.js'
import { evaluateSmartAdEligibility } from './smartAdEligibility.service.js'

export const STORY_SELECT = [
  'id', 'title', 'story_type', 'story_status', 'status', 'deleted_at',
  'admin_visibility_status', 'is_adult', 'is_shadow_exclusive', 'exclusive_status',
  'author_id', 'description', 'main_genre', 'tags', 'cover_url', 'story_language',
  'total_views', 'total_likes', 'created_at',
].join(',')
const MAX_PAGE = 100

function check(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.message}`)
  return result.data || []
}

function shortText(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function safeUrl(value) {
  const url = String(value || '').trim()
  return /^(https?:\/\/|\/[^/])/i.test(url) ? url : ''
}

function uniqueIds(values) {
  return [...new Set(values.filter(Boolean).map(String))]
}

// Opt-in only after sql/20261228_smart_ad_first_preview_images_v1.sql
// has been installed. This prevents a missing RPC from increasing ordinary
// Supabase API traffic on existing deployments.
function usePreviewRpc() {
  return process.env.SHADOW_SMART_AD_PREVIEW_RPC_ENABLED === 'true'
}

async function readPreviewSlides(db, storyIds) {
  if (!storyIds.length) return []
  if (usePreviewRpc()) {
    const result = await db.rpc('smart_ad_first_preview_images_v1', { p_story_ids: storyIds })
    if (result.error) throw new Error(`Smart Ad preview images: ${result.error.message}`)
    const rows = check(result, 'Smart Ad preview images')
    const requestedIds = new Set(storyIds.map(String))
    const seen = new Set()
    if (!Array.isArray(rows) || rows.length > storyIds.length) {
      throw new Error('Invalid Smart Ad preview image response')
    }
    for (const row of rows) {
      const id = String(row?.story_id || '')
      if (!requestedIds.has(id) || seen.has(id) || typeof row?.image_url !== 'string' || !row.image_url) {
        throw new Error('Invalid Smart Ad preview image response')
      }
      seen.add(id)
    }
    return rows
  }
  // Keep the original selection behavior until the SQL migration is installed.
  const result = await db.from('story_carousel_slides')
    .select('story_id,image_url,sort_order')
    .in('story_id', storyIds)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
  return check(result, 'Smart Ad slide images')
}

export function toSmartAdCatalogRecord(story, episode, author, slide, eligibility) {
  return {
    story_id: String(story.id),
    story_language: String(story.story_language || '').trim(),
    title: shortText(story.title, 200),
    story_type: String(story.story_type || 'novel'),
    story_status: story.story_status || 'New',
    story_kind: eligibility.story_kind,
    genre: shortText(story.main_genre, 100),
    main_genre: shortText(story.main_genre, 100),
    tags: Array.isArray(story.tags) ? story.tags.filter((tag) => typeof tag === 'string').slice(0, 12) : [],
    episode_count: Number(episode.published_episode_count) || 0,
    total_views: Math.max(0, Number(story.total_views) || 0),
    total_likes: Math.max(0, Number(story.total_likes) || 0),
    author_id: story.author_id || null,
    author_name: shortText(author?.page_name || author?.page_username, 100),
    author_username: author?.page_username || '',
    author_avatar_url: safeUrl(author?.avatar_url),
    cover_url: safeUrl(story.cover_url),
    preview_image_url: safeUrl(slide?.image_url) || safeUrl(story.cover_url),
    description_preview: shortText(story.description, 360),
    last_episode_published_at: episode.last_episode_published_at,
    first_episode_id: String(episode.first_episode_id),
    fresh_30_days: eligibility.fresh_30_days,
    created_at: story.created_at || null,
  }
}

export async function enrichSmartAdCandidates(stories, { db = supabase, now = Date.now(), includeMedia = true } = {}) {
  if (!Array.isArray(stories) || !stories.length) return []
  if (stories.length > MAX_PAGE) throw new RangeError('Smart Ad enrichment is limited to 100 stories')
  const storyIds = uniqueIds(stories.map((story) => story.id))
  const authorIds = uniqueIds(stories.map((story) => story.author_id))
  const [episodeResult, slidesResult, authorsResult] = await Promise.all([
    db.rpc('smart_ad_episode_summaries_v1', { p_story_ids: storyIds }),
    includeMedia ? readPreviewSlides(db, storyIds) : Promise.resolve([]),
    includeMedia && authorIds.length
      ? db.from('author_pages').select('id,page_name,page_username,avatar_url').in('id', authorIds)
      : Promise.resolve({ data: [], error: null }),
  ])
  const episodes = check(episodeResult, 'Smart Ad episode summaries')
  const slides = slidesResult
  const authors = check(authorsResult, 'Smart Ad author information')
  const episodeMap = new Map(episodes.map((entry) => [String(entry.story_id), entry]))
  const authorMap = new Map(authors.map((entry) => [String(entry.id), entry]))
  const slideMap = new Map()
  for (const slide of slides) {
    const key = String(slide.story_id)
    if (!slideMap.has(key) && slide.image_url) slideMap.set(key, slide)
  }
  return stories.flatMap((story) => {
    const summary = episodeMap.get(String(story.id))
    const decision = evaluateSmartAdEligibility(story, summary, now)
    if (!decision.eligible) return []
    return [toSmartAdCatalogRecord(
      story, summary, authorMap.get(String(story.author_id)), slideMap.get(String(story.id)), decision,
    )]
  })
}

export async function readSmartAdCandidatePage({
  offset = 0, limit = MAX_PAGE, db = supabase, now = Date.now(), includeMedia = false,
} = {}) {
  const start = Math.max(0, Math.floor(Number(offset) || 0))
  const pageSize = Math.max(1, Math.min(MAX_PAGE, Math.floor(Number(limit) || MAX_PAGE)))
  const result = await db.from('stories').select(STORY_SELECT)
    .eq('status', 'published').is('deleted_at', null)
    .or('admin_visibility_status.is.null,admin_visibility_status.eq.active')
    .or('is_adult.is.null,is_adult.eq.false')
    .or('is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false,exclusive_status.eq.approved')
    .in('story_type', ['novel', 'short_story', 'short', 'short_novel'])
    .order('total_views', { ascending: true, nullsFirst: false })
    .order('id', { ascending: true })
    .range(start, start + pageSize - 1)
  const stories = check(result, 'Smart Ad story candidates')
  return {
    rows_read: stories.length,
    records: await enrichSmartAdCandidates(stories, { db, now, includeMedia }),
    next_offset: stories.length === pageSize ? start + pageSize : null,
  }
}

export async function readSmartAdCatalogByIds(storyIds, { db = supabase, now = Date.now(), includeMedia = true } = {}) {
  const ids = uniqueIds(Array.isArray(storyIds) ? storyIds : [])
  if (ids.length > MAX_PAGE) throw new RangeError('Smart Ad catalog reads are limited to 100 IDs')
  if (!ids.length) return []
  const stories = check(await db.from('stories').select(STORY_SELECT).in('id', ids), 'Smart Ad story lookup')
  const records = await enrichSmartAdCandidates(stories, { db, now, includeMedia })
  const map = new Map(records.map((record) => [record.story_id, record]))
  return ids.map((id) => map.get(id)).filter(Boolean)
}
