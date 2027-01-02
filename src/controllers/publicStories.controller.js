import { recordReaderDailyActivity } from '../services/readerDailyActivity.service.js'
import { parseEpisodeViewEventId, recordEpisodeViewIntegrity } from '../services/episodeViewIntegrity.service.js'
import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'
import jwt from 'jsonwebtoken'
import { supabase } from '../config/supabase.js'
import { createSellerQualifiedReadHook } from '../services/sellerQualifiedReadHook.service.js'
import { createSellerRuntimeOptions } from '../services/sellerRuntimeConfig.service.js'
import { validateReaderDeviceSession } from '../services/readerDeviceSessions.service.js'
import lifecycleServiceModule from '../services/accountLifecycle.service.cjs'
import { attachEpisodePageParts } from '../services/episodePageParts.service.js'
import { isEpisodeSharedContentEnabled, loadEpisodeSharedContent } from '../services/episodeSharedContent.service.js'
import { incrementAuthorPageAnalytics } from '../services/authorAnalytics.service.js'
import { invalidatePublicStoryDataCache } from '../services/publicStoryDataCache.service.js'
import { invalidateMyStoriesCache } from '../services/myStoriesCache.service.js'
import { publishAuthorStoryStatsChanged } from '../services/authorPageNotificationSse.service.js'
import {
  applyEpisodeAccess,
  buildEpisodeAccess,
  getStoryEpisodeAccess,
} from '../services/episodeAccess.service.js'
import {
  applyAdultStoryVisibility,
  getReaderAgeAccess,
  hideAdultStory,
  isStoryVisibleToReader,
} from '../services/storyAgeAccess.service.js'
import {
  applyGenrePaginationQuery,
  decodeGenreCursor,
  finalizeGenrePage,
  finalizeQuickGenrePage,
} from '../services/publicGenrePagination.service.js'
import { isRelationshipGroup, normalizeRelationshipTag } from '../utils/storyRelationshipGroups.js'
import { makeSmartSearchOrFilter } from '../services/smartSearchCore.service.js'
import {
  buildStoryTitleCandidateFilter,
  hasStrongStoryTitle,
  mergeStorySearchCandidates,
  prioritizeStoryTitleMatches,
  STORY_SEARCH_CANDIDATE_LIMIT,
} from '../services/storySearchCandidates.service.js'
import {
  genreTitleIdFilter,
  resolveGenreTitleIds,
} from '../services/genreSearchTitleIds.service.js'
import { queryQuickGenreSearch } from '../services/genreQuickSearch.service.js'
import { searchConfidenceFields } from '../services/searchConfidenceReport.service.js'
import { searchSubmitCandidateFields } from '../services/searchSubmitCandidate.service.js'
import { getTrendingStoryPool } from '../services/trendingStoryPool.service.js'
import {
  isPublicMangaFeedRequest,
  MANGA_FEED_STORY_SELECT,
  MANGA_FEED_AUTHOR_SELECT,
  publicMangaFeedItem,
} from '../services/publicMangaFeedShape.service.js'
import { acceptEpisodeViewDeliveryEvidence } from '../services/episodeViewRecovery.service.js'


function resolveRelationshipGroup(value) {
  if (!isRelationshipGroup(value)) return ''

  const normalized = normalizeRelationshipTag(value)
  return ['lgbtq', 'lgbtq plus'].includes(normalized)
    ? 'LGBTQ+'
    : normalized.toUpperCase()
}

const FALLBACK_UNLOCK_RULES = {
  standard_free_first_episode_monthly_limit: 10,
  vip_free_first_episode_monthly_limit: 50,
  premium_free_first_episode_unlimited: true,
}

const WAIT_FREE_DAYS = 7
const WAIT_FREE_MS = WAIT_FREE_DAYS * 24 * 60 * 60 * 1000

const PUBLIC_STORY_LIST_SELECT = [
  'id',
  'author_id',
  'user_id',
  'title',
  'story_type',
  'story_language',
  'main_genre',
  'relationship_groups',
  'story_settings',
  'story_status',
  'tags',
  'description',
  'is_adult',
  'cover_url',
  'landscape_thumbnail_url',
  'status',
  'access_type',
  'is_shadow_exclusive',
  'exclusive_status',
  'exclusive_sections',
  'update_days',
  'total_episodes',
  'total_views',
  'total_likes',
  'total_comments',
  'created_at',
  'updated_at',
].join(', ')

const COMPACT_TRENDING_STORY_SELECT = [
  'id',
  'title',
  'cover_url',
  'main_genre',
  'is_adult',
  'total_views',
  'created_at',
  'updated_at',
].join(', ')

const GENRE_QUICK_STORY_SELECT = [
  'id',
  'title',
  'cover_url',
  'main_genre',
  'tags',
  'story_type',
  'story_status',
  'total_episodes',
  'created_at',
  'updated_at',
].join(', ')

const NEW_ARRIVALS_STORY_LIST_SELECT = [
  'id',
  'title',
  'cover_url',
  'main_genre',
  'is_adult',
  'story_status',
  'total_episodes',
].join(', ')

const READER_VISIBLE_EPISODE_EMBED =
  'reader_visible_episodes:episodes!inner(id)'

function withReaderVisibleEpisodes(columns) {
  return `${columns}, ${READER_VISIBLE_EPISODE_EMBED}`
}

function requireReaderVisibleEpisode(query) {
  return query
    .eq('reader_visible_episodes.status', 'published')
    .is('reader_visible_episodes.deleted_at', null)
    .or(
      `first_published_at.is.null,first_published_at.lte.${new Date().toISOString()}`,
      { referencedTable: 'reader_visible_episodes' }
    )
    .limit(1, { referencedTable: 'reader_visible_episodes' })
}

function publicAuthorPage(page) {
  if (!page) return null

  return {
    id: page.id,
    user_id: page.user_id,
    page_name: page.page_name,
    page_username: page.page_username,
    page_slug: page.page_slug,
    bio: page.bio,
    avatar_url: page.avatar_url,
    cover_url: page.cover_url,
    status: page.status,
    total_stories: page.total_stories,
    total_followers: page.total_followers,
    created_at: page.created_at,
    updated_at: page.updated_at,
  }
}

async function getStoryRankByViews(story) {
  const totalViews = Number(
    story?.total_views || 0
  )

  const { count, error } = await supabase
    .from('stories')
    .select('id', {
      count: 'exact',
      head: true,
    })
    .eq('status', 'published')
    .is('deleted_at', null)
    .or(
      'ranking_visibility_status.is.null,ranking_visibility_status.eq.visible'
    )
    .gt('total_views', totalViews)

  if (error) throw error

  const higherCount = Number(count || 0)

  return higherCount >= 100
    ? 101
    : higherCount + 1
}

function publicStory(story, slides = [], authorPage = null, rankByViews = null) {
  if (!story) return null

  return {
    id: story.id,
    author_id: story.author_id,
user_id: story.user_id,
author_page: publicAuthorPage(story.author_page),
title: story.title,
story_type: story.story_type || 'novel',
story_language: story.story_language,
    main_genre: story.main_genre,
    relationship_groups: story.relationship_groups || [],
    story_settings: story.story_settings || [],
    story_status: story.story_status || 'New',
    tags: story.tags || [],
    description: story.description,
    is_adult: story.is_adult,
    cover_url: story.cover_url,
landscape_thumbnail_url: story.landscape_thumbnail_url || null,
status: story.status,
    access_type: story.access_type || 'free',
    is_shadow_exclusive: Boolean(story.is_shadow_exclusive),
    exclusive_status: story.exclusive_status || 'none',
    exclusive_sections: story.exclusive_sections || [],
    update_days: story.update_days || [],
    total_episodes: story.total_episodes,
    total_views: story.total_views,
    rank_by_views: rankByViews,
    total_likes: story.total_likes,
    total_comments: story.total_comments,
    author_page: publicAuthorPage(authorPage),
    slides,
    created_at: story.created_at,
    updated_at: story.updated_at,
  }
}

function isStoryCompleted(story) {
  return String(story?.story_status || '')
    .trim()
    .toLowerCase() === 'completed'
}

function getEpisodePublishedTime(episode) {
  const value = episode?.first_published_at
  const time = value ? new Date(value).getTime() : 0

  return Number.isFinite(time) ? time : 0
}

function getCurrentWeekKeys() {
  const key = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Phnom_Penh' })
  const monday = new Date(`${key}T00:00:00Z`)
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  const nextMonday = new Date(monday)
  nextMonday.setUTCDate(monday.getUTCDate() + 7)
  return [monday.toISOString().slice(0, 10), nextMonday.toISOString().slice(0, 10)]
}

function isPublicEpisode(episode, now = Date.now()) {
  const status = String(
    episode?.status || 'published'
  )
    .trim()
    .toLowerCase()

  if (status && status !== 'published') return false

  const publishedTime = getEpisodePublishedTime(episode)

  if (publishedTime && publishedTime > now) return false

  return true
}

function compareEpisodeOrder(first, second) {
  const firstNumber = Number(first?.episode_number || 0)
  const secondNumber = Number(second?.episode_number || 0)

  if (firstNumber !== secondNumber) {
    return firstNumber - secondNumber
  }

  const firstTime =
    getEpisodePublishedTime(first) ||
    new Date(first?.created_at || 0).getTime()

  const secondTime =
    getEpisodePublishedTime(second) ||
    new Date(second?.created_at || 0).getTime()

  if (firstTime !== secondTime) {
    return firstTime - secondTime
  }

  return String(first?.id || '').localeCompare(
    String(second?.id || '')
  )
}

function getFirstVisibleEpisodeId(
  episodes = [],
  now = Date.now()
) {
  const visibleEpisodes = (episodes || [])
    .filter((episode) => isPublicEpisode(episode, now))
    .sort(compareEpisodeOrder)

  return visibleEpisodes[0]?.id || null
}

async function getFirstVisibleEpisodeIdForStory(storyId) {
  const access = await getStoryEpisodeAccess(storyId)

  return access.publishedEpisodes[0]?.id || null
}



function isWaitFreeEpisode(
  episode,
  access = null,
  now = Date.now()
) {
  const freePublishedEpisodeIds =
    access?.freePublishedEpisodeIds ||
    new Set()

  if (
    freePublishedEpisodeIds.has(
      String(episode?.id)
    )
  ) {
    return false
  }

  if (!episode?.is_locked) return false

  const publishedTime =
    getEpisodePublishedTime(episode)

  if (!publishedTime) return false

  return (
    now - publishedTime >= 0 &&
    now - publishedTime < WAIT_FREE_MS
  )
}

function isFreeEpisode(
  episode,
  firstVisibleEpisodeId = null,
  access = null
) {
  const freePublishedEpisodeIds =
    access?.freePublishedEpisodeIds ||
    new Set()

  if (
    freePublishedEpisodeIds.has(
      String(episode?.id)
    )
  ) {
    return true
  }

  if (
    firstVisibleEpisodeId &&
    episode?.id === firstVisibleEpisodeId
  ) {
    return true
  }

  if (!episode?.is_locked) return true

  return false
}

function isEpisodeFreeForReader(
  episode,
  firstVisibleEpisodeId,
  access
) {
  return isFreeEpisode(
    episode,
    firstVisibleEpisodeId,
    access
  )
}

async function getStoryAccessSummaries(
  storyIds = []
) {
  const ids = [
    ...new Set(
      storyIds
        .filter(Boolean)
        .map((id) => String(id))
    ),
  ]

  if (!ids.length) return new Map()

  const summaries = new Map(
    ids.map((id) => [
      id,
      {
        has_wait_free_episode: false,
        has_free_episode: false,
        wait_free_episode_count: 0,
        free_episode_count: 0,
        daily_update_count: 0,
        weekly_update_count: 0,
        last_episode_published_at: null,
      },
    ])
  )

  const { data, error } = await supabase.rpc(
    'get_public_story_access_summaries',
    {
      p_story_ids: ids,
    }
  )

  if (error) throw error

  for (const row of data || []) {
    const storyId = String(row.story_id || '')

    if (!summaries.has(storyId)) continue

    summaries.set(storyId, {
      has_wait_free_episode: Boolean(
        row.has_wait_free_episode
      ),
      has_free_episode: Boolean(
        row.has_free_episode
      ),
      wait_free_episode_count: Number(
        row.wait_free_episode_count || 0
      ),
      free_episode_count: Number(
        row.free_episode_count || 0
      ),
      daily_update_count: Number(
        row.daily_update_count || 0
      ),
      weekly_update_count: Number(
        row.weekly_update_count || 0
      ),
      last_episode_published_at:
        row.last_episode_published_at || null,
    })
  }

  return summaries
}

function publicStoryListItem(story, accessSummary = null) {
  if (!story) return null

  return {
    id: story.id,
author_id: story.author_id,
user_id: story.user_id,
author_page: publicAuthorPage(story.author_page),
title: story.title,
story_type: story.story_type || 'novel',
story_language: story.story_language,
    main_genre: story.main_genre,
    relationship_groups: story.relationship_groups || [],
    story_settings: story.story_settings || [],
    story_status: story.story_status || 'New',
    tags: story.tags || [],
    description: story.description,
    is_adult: story.is_adult,
    cover_url: story.cover_url,
landscape_thumbnail_url: story.landscape_thumbnail_url || null,
status: story.status,
    access_type: story.access_type || 'free',
    is_shadow_exclusive: Boolean(story.is_shadow_exclusive),
    exclusive_status: story.exclusive_status || 'none',
    exclusive_sections: story.exclusive_sections || [],
    update_days: story.update_days || [],
    total_episodes: story.total_episodes,
    total_views: story.total_views,
    rank_by_views: null,
    total_likes: story.total_likes,
    total_comments: story.total_comments,
    has_wait_free_episode: Boolean(accessSummary?.has_wait_free_episode),
    has_free_episode: Boolean(accessSummary?.has_free_episode),
    is_completed: isStoryCompleted(story),
    wait_free_episode_count: Number(accessSummary?.wait_free_episode_count || 0),
    last_episode_published_at: accessSummary?.last_episode_published_at || null,
    daily_update_count: Number(accessSummary?.daily_update_count || 0),
    weekly_update_count: Number(accessSummary?.weekly_update_count || 0),
    free_episode_count: Number(accessSummary?.free_episode_count || 0),
    created_at: story.created_at,
    updated_at: story.updated_at,
  }
}

function publicEpisodeListItem(
  episode,
  story = null,
  firstVisibleEpisodeId = null,
  access = null
) {
  if (!episode) return null

  const visibleEpisode =
    applyEpisodeAccess(episode, access)

  const freeForReader = story
    ? isEpisodeFreeForReader(
        visibleEpisode,
        firstVisibleEpisodeId,
        access
      )
    : isFreeEpisode(
        visibleEpisode,
        firstVisibleEpisodeId,
        access
      )

  return {
    id: visibleEpisode.id,
    story_id: visibleEpisode.story_id,
    title: visibleEpisode.title,
    cover_url: visibleEpisode.cover_url,
    is_adult: visibleEpisode.is_adult,
    is_locked: !freeForReader,
    is_free_published: Boolean(
      visibleEpisode.is_free_published
    ),
    published_rank:
      visibleEpisode.published_rank,
    unlock_methods:
      visibleEpisode.unlock_methods || [],
    status: visibleEpisode.status,
    episode_number:
      visibleEpisode.episode_number,
    internal_episode_number:
      visibleEpisode.internal_episode_number,
    page_count: Number(
      visibleEpisode.page_count || 0
    ),
    character_count:
      visibleEpisode.character_count,
    total_comments: Number(visibleEpisode.total_comments || 0),
    published_at:
      visibleEpisode.first_published_at || visibleEpisode.published_at,
    created_at: visibleEpisode.created_at,
    updated_at: visibleEpisode.updated_at,
  }
}


function publicEpisodePage(page) {
  return {
    id: page.id,
    episode_id: page.episode_id,
    story_id: page.story_id,
    image_url: page.image_url,
    sort_order: Number(page.sort_order || 0),
    width: page.width || null,
    height: page.height || null,
    file_size: page.file_size || null,
    mime_type: page.mime_type || null,
    parts: Array.isArray(page.parts)
      ? page.parts.map((part) => ({
          id: part.id,
          part_index: Number(part.part_index || 0),
          image_url: part.image_url,
          width: part.width || null,
          height: part.height || null,
          file_size: part.file_size || null,
          mime_type: part.mime_type || null,
        }))
      : [],
  }
}
async function getPublicEpisodePages({ episodeId, storyId }) {
  const { data, error } = await supabase
    .from('episode_pages')
    .select('id, episode_id, story_id, image_url, sort_order, width, height, file_size, mime_type')
    .eq('episode_id', episodeId)
    .eq('story_id', storyId)
    .order('sort_order', { ascending: true })

  if (error) throw error
return attachEpisodePageParts(data || [])
}

function publicEpisode(
  episode,
  story = null,
  unlocked = false,
  firstVisibleEpisodeId = null,
  pages = [],
  access = null
) {
  if (!episode) return null

  const visibleEpisode =
    applyEpisodeAccess(episode, access)

  const freeForReader = story
    ? isEpisodeFreeForReader(
        visibleEpisode,
        firstVisibleEpisodeId,
        access
      )
    : isFreeEpisode(
        visibleEpisode,
        firstVisibleEpisodeId,
        access
      )

  const accessible = Boolean(
    unlocked || freeForReader
  )

  return {
    id: visibleEpisode.id,
    story_id: visibleEpisode.story_id,
    title: visibleEpisode.title,
    cover_url: visibleEpisode.cover_url,
    content: visibleEpisode.content,
    author_note:
      accessible &&
      String(story?.story_type || 'novel').toLowerCase() === 'novel'
        ? visibleEpisode.author_note || null
        : null,
    youtube_video_id: visibleEpisode.youtube_video_id || null,
    youtube_title: visibleEpisode.youtube_title || null,
    is_adult: visibleEpisode.is_adult,
    is_locked: !accessible,
    is_free_published: Boolean(
      visibleEpisode.is_free_published
    ),
    published_rank:
      visibleEpisode.published_rank,
    unlock_methods:
      visibleEpisode.unlock_methods || [],
    status: visibleEpisode.status,
    episode_number:
      visibleEpisode.episode_number,
    internal_episode_number:
      visibleEpisode.internal_episode_number,
    page_count: Math.max(
      Number(visibleEpisode.page_count || 0),
      pages.length
    ),
    pages: accessible
      ? pages.map(publicEpisodePage)
      : [],
    character_count:
      visibleEpisode.character_count,
    published_at:
      visibleEpisode.first_published_at || visibleEpisode.published_at,
    created_at: visibleEpisode.created_at,
    updated_at: visibleEpisode.updated_at,
  }
}

function getOptionalUser(req) {
  try {
    const authHeader = req.headers.authorization || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''

    if (!token || !process.env.JWT_SECRET) return null

    const decoded = jwt.verify(token, process.env.JWT_SECRET)

    if (decoded.type !== 'reader') return null

    return decoded
  } catch {
    return null
  }
}

function normalizeTier(value) {
  const tier = String(value || 'standard').trim().toLowerCase()

  if (tier === 'vip') return 'vip'
  if (tier === 'premium') return 'premium'

  return 'standard'
}

function getReaderTier(user) {
  return normalizeTier(user?.reader_tier || user?.subscription_tier || user?.membership_tier || user?.role)
}

function getMonthKey(date = new Date()) {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')

  return `${year}-${month}`
}

async function isFirstEpisode(episode) {
  if (!episode?.story_id || !episode?.id) {
    return false
  }

  const access = await getStoryEpisodeAccess(
    episode.story_id
  )

  return (
    access.publishedEpisodes[0]?.id ===
    episode.id
  )
}


function getFreeFirstEpisodeLimit(rules, tier) {
  if (tier === 'premium' && rules.premium_free_first_episode_unlimited) return null
  if (tier === 'vip') return Number(rules.vip_free_first_episode_monthly_limit || FALLBACK_UNLOCK_RULES.vip_free_first_episode_monthly_limit)

  return Number(rules.standard_free_first_episode_monthly_limit || FALLBACK_UNLOCK_RULES.standard_free_first_episode_monthly_limit)
}

function normalizeLimit(value, fallback = 12, max = 48) {
  const number = Number(value)

  if (!Number.isFinite(number) || number <= 0) return fallback

  return Math.min(Math.floor(number), max)
}

function normalizeSearch(value) {
  return String(value || '').trim().slice(0, 120)
}

function isDiscoverMoreSort(sort) {
  return ['discover_more', 'discover-more', 'discover', 'hidden_gems', 'hidden-gems'].includes(String(sort || '').trim().toLowerCase())
}

function getWeekSeed(date = new Date()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 1)
  const today = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())

  return Math.floor((today - start) / (7 * 24 * 60 * 60 * 1000))
}

function getRotationScore(story, seed) {
  const text = `${story.id}-${seed}`
  let hash = 0

  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) % 1000000007
  }

  return hash
}

function pickDiscoverMoreStories(stories, limit) {
  const seed = getWeekSeed()

  return [...stories]
    .sort((a, b) => getRotationScore(a, seed) - getRotationScore(b, seed))
    .slice(0, limit)
}

function applyStorySort(query, sort) {
  if (sort === 'weekly_top' || sort === 'weekly' || sort === 'trending') {
    return query.order('total_views', { ascending: false }).order('updated_at', { ascending: false })
  }

    if (isDiscoverMoreSort(sort)) {
    return query.order('total_views', { ascending: true }).order('updated_at', { ascending: false })
  }
  if (sort === 'views') {
  return query.order('total_views', { ascending: false }).order('total_likes', { ascending: false }).order('updated_at', { ascending: false })
}

  if (sort === 'popular') {
    return query.order('total_likes', { ascending: false }).order('total_views', { ascending: false }).order('updated_at', { ascending: false })
  }

  if (sort === 'comments') {
  return query.order('total_comments', { ascending: false }).order('total_likes', { ascending: false }).order('updated_at', { ascending: false })
}

  if (sort === 'likes') {
    return query.order('total_likes', { ascending: false }).order('updated_at', { ascending: false })
  }

  if (['updated', 'episode_updated', 'weekly_updates'].includes(sort)) {
  return query.order('updated_at', { ascending: false })
}

  if (sort === 'new' || sort === 'newest' || sort === 'latest') {
    return query.order('created_at', { ascending: false })
  }

  return query.order('created_at', { ascending: false })
}

async function getPlatformUnlockRules() {
  const { data, error } = await supabase
    .from('platform_unlock_rules')
    .select('*')
    .eq('id', 1)
    .maybeSingle()

  if (error || !data) return FALLBACK_UNLOCK_RULES

  return {
    ...FALLBACK_UNLOCK_RULES,
    ...data,
  }
}

async function getFreeFirstEpisodeUsage({ userId, monthKey }) {
  const { count, error } = await supabase
    .from('free_first_episode_reads')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('month_key', monthKey)

  if (error) throw error

  return Number(count || 0)
}

async function hasFreeFirstEpisodeRead({ userId, storyId, monthKey }) {
  const { data, error } = await supabase
    .from('free_first_episode_reads')
    .select('id')
    .eq('user_id', userId)
    .eq('story_id', storyId)
    .eq('month_key', monthKey)
    .maybeSingle()

  if (error) throw error

  return Boolean(data)
}

async function saveFreeFirstEpisodeRead({ userId, storyId, episodeId, monthKey, tier }) {
  const { error } = await supabase
    .from('free_first_episode_reads')
    .upsert(
      {
        user_id: userId,
        story_id: storyId,
        episode_id: episodeId,
        month_key: monthKey,
        reader_tier: tier,
      },
      {
        onConflict: 'user_id,story_id,month_key',
      }
    )

  if (error) throw error
}

async function checkAndSaveFreeFirstEpisodeAccess({ user, storyId, episode }) {
  if (!(await isFirstEpisode(episode))) {
    return {
      ok: true,
      counted: false,
      limit: null,
      used: null,
      remaining: null,
    }
  }

  if (!user?.user_id) {
    return {
      ok: false,
      code: 'LOGIN_REQUIRED',
      message: 'Please login to read this episode.',
      status: 401,
    }
  }

  const rules = await getPlatformUnlockRules()
  const tier = getReaderTier(user)
  const limit = getFreeFirstEpisodeLimit(rules, tier)
  const monthKey = getMonthKey()

  if (limit === null) {
    await saveFreeFirstEpisodeRead({
      userId: user.user_id,
      storyId,
      episodeId: episode.id,
      monthKey,
      tier,
    })

    return {
      ok: true,
      counted: true,
      limit: 'unlimited',
      used: null,
      remaining: 'unlimited',
      tier,
      month_key: monthKey,
    }
  }

  const alreadyReadThisStory = await hasFreeFirstEpisodeRead({
    userId: user.user_id,
    storyId,
    monthKey,
  })

  if (alreadyReadThisStory) {
    const used = await getFreeFirstEpisodeUsage({
      userId: user.user_id,
      monthKey,
    })

    return {
      ok: true,
      counted: false,
      limit,
      used,
      remaining: Math.max(0, limit - used),
      tier,
      month_key: monthKey,
    }
  }

  const used = await getFreeFirstEpisodeUsage({
    userId: user.user_id,
    monthKey,
  })

  if (used >= limit) {
    return {
      ok: false,
      code: 'FREE_FIRST_EPISODE_MONTHLY_LIMIT_REACHED',
      message: `You reached your monthly free story-opening limit for ${tier} readers.`,
      status: 403,
      limit,
      used,
      remaining: 0,
      tier,
      month_key: monthKey,
    }
  }

  await saveFreeFirstEpisodeRead({
    userId: user.user_id,
    storyId,
    episodeId: episode.id,
    monthKey,
    tier,
  })

  return {
    ok: true,
    counted: true,
    limit,
    used: used + 1,
    remaining: Math.max(0, limit - used - 1),
    tier,
    month_key: monthKey,
  }
}

const FAST_VIEW_COOLDOWN_MINUTES = 1
const FAST_VIEW_DAILY_LIMIT = 20

const VIEW_COOLDOWN_CACHE_MS = 60 * 1000
let cachedViewCooldown = null
let pendingViewCooldown = null

async function getViewCooldownHours() {
  if (cachedViewCooldown && Date.now() < cachedViewCooldown.expiresAt) {
    return cachedViewCooldown.value
  }

  if (pendingViewCooldown) return pendingViewCooldown

  const pending = (async () => {
    const { data, error } = await supabase
      .from('platform_unlock_rules')
      .select('view_count_cooldown_hours')
      .eq('id', 1)
      .maybeSingle()

    if (error || !data) {
  cachedViewCooldown = {
    value: 3,
    expiresAt: Date.now() + 15 * 1000,
  }
  if (error) console.warn('VIEW_COOLDOWN_RULE_ERROR', { code: error.code, message: error.message })
  return 3
}

    const value = Number(data.view_count_cooldown_hours || 3)
    cachedViewCooldown = {
      value,
      expiresAt: Date.now() + VIEW_COOLDOWN_CACHE_MS,
    }
    return value
  })()

  pendingViewCooldown = pending
  try {
    return await pending
  } finally {
    if (pendingViewCooldown === pending) pendingViewCooldown = null
  }
}


const READER_EPISODE_DAILY_CACHE_LIMIT = 3000
const READER_EPISODE_DAILY_ERROR_INTERVAL_MS = 60 * 1000
const readerEpisodeDailyRecorded = new Map()
const readerEpisodeDailyPending = new Map()
let readerEpisodeDailyCacheDay = ''
let readerEpisodeDailySuccessDay = ''
let readerEpisodeDailyLastErrorAt = 0

console.info('READER STORY EPISODE DAILY HANDLER V3 READY')

async function recordReaderStoryEpisodeDaily({ userId, storyId, episodeId, counted, alreadyRecorded = false, recordedDay = null }) {
  const day = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
  if (readerEpisodeDailyCacheDay !== day) {
    readerEpisodeDailyCacheDay = day
    readerEpisodeDailyRecorded.clear()
    readerEpisodeDailyPending.clear()
  }

  const key = JSON.stringify([userId, storyId, episodeId])
  // Positive daily rows now commit atomically with the total counter.
  // Remember the success in the existing bounded cache with no second RPC.
  if (alreadyRecorded) {
    // A transaction that started before midnight belongs to the preceding day.
    if (recordedDay !== day) return
    readerEpisodeDailyRecorded.delete(key)
    readerEpisodeDailyRecorded.set(key, true)
    if (readerEpisodeDailyRecorded.size > READER_EPISODE_DAILY_CACHE_LIMIT) {
      readerEpisodeDailyRecorded.delete(readerEpisodeDailyRecorded.keys().next().value)
    }
    if (readerEpisodeDailySuccessDay !== day) {
      readerEpisodeDailySuccessDay = day
      console.info('READER STORY EPISODE DAILY RPC V3 SUCCESS')
    }
    return
  }
  if (!counted && readerEpisodeDailyRecorded.has(key)) return
  if (!counted && readerEpisodeDailyPending.has(key)) {
    await readerEpisodeDailyPending.get(key)
    return
  }

  const request = (async () => {
    try {
      const { error } = await supabase.rpc('record_reader_story_episode_daily', {
        p_user_id: String(userId),
        p_story_id: String(storyId),
        p_episode_id: String(episodeId),
        p_counted: counted === true,
      })
      if (error) throw error

      if (readerEpisodeDailyCacheDay === day) {
        readerEpisodeDailyRecorded.delete(key)
        readerEpisodeDailyRecorded.set(key, true)
        if (readerEpisodeDailyRecorded.size > READER_EPISODE_DAILY_CACHE_LIMIT) {
          readerEpisodeDailyRecorded.delete(readerEpisodeDailyRecorded.keys().next().value)
        }
      }
      if (readerEpisodeDailySuccessDay !== day) {
        readerEpisodeDailySuccessDay = day
        console.info('READER STORY EPISODE DAILY RPC V3 SUCCESS')
      }
    } catch (error) {
      const now = Date.now()
      if (now - readerEpisodeDailyLastErrorAt >= READER_EPISODE_DAILY_ERROR_INTERVAL_MS) {
        readerEpisodeDailyLastErrorAt = now
        console.error('READER STORY EPISODE DAILY ERROR:', {
          code: error?.code || null,
          message: error?.message || String(error),
          details: error?.details || null,
          hint: error?.hint || null,
        })
      }
    }
  })()

  if (!counted) readerEpisodeDailyPending.set(key, request)
  try {
    await request
  } finally {
    if (!counted && readerEpisodeDailyPending.get(key) === request) {
      readerEpisodeDailyPending.delete(key)
    }
  }
}

async function recordEpisodeView({
  userId,
  storyId,
  episodeId,
  mode = 'fast',
  eventId = null,
}) {
  if (!userId || !storyId || !episodeId) {
    return {
      counted: false,
      reason: 'missing_user_or_episode',
    }
  }

  const cooldownHours = await getViewCooldownHours()
  const normalizedMode = mode === 'qualified' ? 'qualified' : 'fast'

  return recordEpisodeViewIntegrity(supabase, {
    userId,
    storyId,
    episodeId,
    mode: normalizedMode,
    fastCooldownMinutes: FAST_VIEW_COOLDOWN_MINUTES,
    fastDailyLimit: FAST_VIEW_DAILY_LIMIT,
    normalCooldownHours: cooldownHours,
    eventId,
  })
}


async function getActiveEpisodeUnlock({ userId, episodeId }) {
  if (!userId || !episodeId) return null

  const { data, error } = await supabase
    .from('episode_unlocks')
    .select('id, access_type, expires_at, unlock_status')
    .eq('user_id', userId)
    .eq('episode_id', episodeId)
    .eq('unlock_status', 'active')
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  if (
    data.expires_at &&
    new Date(data.expires_at).getTime() < Date.now()
  ) {
    return null
  }

  return data
}

async function hasActiveEpisodeUnlock(args) {
  return Boolean(await getActiveEpisodeUnlock(args))
}

async function getAuthorPageById(authorId) {
  if (!authorId) return null

  const { data, error } = await supabase
    .from('author_pages')
    .select('id, user_id, page_name, page_username, page_slug, bio, avatar_url, cover_url, status, total_stories, total_followers, created_at, updated_at')
    .eq('id', authorId)
    .maybeSingle()

  if (error) throw error
  return data
}

function isValidStoryUuid(value) {
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(value || ''))
}

async function getPublishedReadableStory(storyId) {
  const { data, error } = await supabase
    .from('stories')
    .select('*')
    .eq('id', storyId)
    .eq('status', 'published')
    .is('deleted_at', null)
    .maybeSingle()

  if (error) throw error
  return data
}

async function getApprovedExclusiveStory(storyId) {
  const { data, error } = await supabase
    .from('stories')
    .select('*')
    .eq('id', storyId)
    .eq('status', 'published')
    .is('deleted_at', null)
    .eq('is_shadow_exclusive', true)
    .eq('exclusive_status', 'approved')
    .maybeSingle()

  if (error) throw error
  return data
}

export async function getPublicStories(req, res) {
  try {
    const newArrivalsPagination =
      String(req.query.new_arrivals_pagination || '') === '1'
    const requestedOffset = Number(req.query.offset ?? 0)
    const newArrivalsOffset = newArrivalsPagination ? requestedOffset : 0

    if (
      newArrivalsPagination &&
      (!Number.isSafeInteger(newArrivalsOffset) ||
        newArrivalsOffset < 0 ||
        !Number.isSafeInteger(newArrivalsOffset + 9))
    ) {
      return res.status(400).json({
        ok: false,
        message: 'Invalid New Arrivals page offset',
      })
    }

    const limit = normalizeLimit(
      req.query.limit,
      newArrivalsPagination ? 9 : 10,
      newArrivalsPagination ? 9 : 100
    )
    const genre = String(req.query.genre || '').trim()
    const relationshipGroup = resolveRelationshipGroup(genre)
    const language = String(req.query.language || '').trim()
    const storySetting = String(
      req.query.story_setting ||
      req.query.storySetting ||
      ''
    ).trim()
    const storyType = String(
      req.query.story_type ||
      req.query.storyType ||
      ''
    )
      .trim()
      .toLowerCase()
    const storyStatus = String(
      req.query.story_status ||
      req.query.storyStatus ||
      ''
    ).trim()

    const maxEpisodes = Number(
  req.query.max_episodes ||
  req.query.maxEpisodes
)
    
    const sort = String(
      req.query.sort || 'latest'
    ).trim()
    const normalizedSort = sort.toLowerCase()
    const queryLimit = isDiscoverMoreSort(sort)
      ? Math.min(Math.max(limit * 8, 24), 48)
      : normalizedSort === 'episode_updated'
  ? Math.min(Math.max(limit * 2, 30), 150)
  : normalizedSort === 'weekly_updates'
  ? Math.min(Math.max(limit * 5, 50), 150)
  : limit

    const authorId = String(
      req.query.authorId ||
      req.query.author_id ||
      ''
    ).trim()

    const exclude = String(
      req.query.exclude ||
      req.query.excludeId ||
      req.query.exclude_id ||
      ''
    ).trim()

    const search = normalizeSearch(
      req.query.q ||
      req.query.search ||
      req.query.keyword
    )

    const ageAccess =
      await getReaderAgeAccess(req)

    if (normalizedSort === 'trending_daily') {
      try {
        const result = await getTrendingStoryPool({
          language: language || 'Khmer',
          storyType,
          ageAccess,
        })

        return res.status(200).json({
          ok: true,
          ...result,
        })
      } catch (error) {
        if (error.code === 'INVALID_TRENDING_SCOPE') {
          return res.status(400).json({
            ok: false,
            message: error.message,
          })
        }

        throw error
      }
    }

    const rankingOnly =
      String(req.query.ranking || '') === '1'
    const genrePagination =
      String(
        req.query.genre_pagination || ''
      ) === '1'
    const genreCursor =
      genrePagination
        ? String(req.query.cursor || '').trim()
        : ''

    const genreFilter = String(req.query.genre_filter || '')
      .trim()
      .toLowerCase()

    const compactTrending =
      String(req.query.view || '').trim().toLowerCase() === 'compact' &&
      normalizedSort === 'trending' &&
      !newArrivalsPagination &&
      !genrePagination &&
      Object.keys(req.query).every((key) =>
        ['view', 'sort', 'limit', 'language'].includes(key)
      )

    const compactCardView =
      String(req.query.view || '').trim().toLowerCase() === 'card' &&
      ['latest', 'new', 'updated'].includes(normalizedSort) &&
      !newArrivalsPagination &&
      !genrePagination &&
      Object.keys(req.query).every((key) =>
        ['view', 'sort', 'limit', 'genre'].includes(key)
      )

    const mangaFeedView = isPublicMangaFeedRequest(req.query)

    if (genrePagination && ['wait_free', 'fully_free', 'completed'].includes(genreFilter)) {
      const parsedCursor = genreCursor ? decodeGenreCursor(genreCursor) : null

      if (genreCursor && (!parsedCursor || !Number.isFinite(Date.parse(parsedCursor.value)) ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(parsedCursor.id))) {
        return res.status(400).json({ ok: false, message: 'Invalid Genre cursor' })
      }

      const { data: quickRows, error: quickError } = await queryQuickGenreSearch(
        supabase,
        {
          p_mode: genreFilter,
          p_language: language,
          p_story_setting: storySetting,
          p_story_type: ['novel', 'manga', 'chat_story'].includes(storyType) ? storyType : '',
          p_story_status: storyStatus,
          p_genre: genre,
          p_relationship_group: relationshipGroup,
          p_search: search,
          p_can_view_adult: Boolean(ageAccess?.can_view_adult_stories),
          p_cursor_time: parsedCursor?.value || null,
          p_cursor_id: parsedCursor?.id || null,
        }
      )

      if (quickError && quickError.code !== 'PGRST202' && quickError.code !== '42883') {
        throw quickError
      }

      if (!quickError) {
        const quickPage = finalizeQuickGenrePage(quickRows || [])
        const ids = quickPage.stories.map((item) => item.story_id)
        let storyRows = []
  
        if (ids.length) {
          const { data: fetched, error: storyError } = await supabase
            .from('shadow_reader_visible_stories_v1')
            .select(GENRE_QUICK_STORY_SELECT)
            .in('id', ids)
            .eq('status', 'published')
            .is('deleted_at', null)
          if (storyError) throw storyError
          storyRows = fetched || []
        }
  
        const storyById = new Map(storyRows.map((story) => [String(story.id), story]))
        const stories = quickPage.stories.flatMap((entry) => {
          const story = storyById.get(String(entry.story_id))
          if (!story) return []
  
          const isCompleted = isStoryCompleted(story)
          const freeCount = Number(entry.free_episode_count || 0)
          return [{
            id: story.id,
            title: story.title,
            cover_url: story.cover_url,
            main_genre: story.main_genre,
            tags: story.tags || [],
            story_type: story.story_type || 'novel',
            story_status: story.story_status || 'New',
            total_episodes: story.total_episodes,
            is_completed: isCompleted,
            is_fully_free: Boolean(entry.is_fully_free),
            has_free_episode: freeCount > 0,
            free_episode_count: freeCount,
            has_wait_free_episode: Boolean(entry.has_wait_free_episode),
            wait_free_episode_count: entry.has_wait_free_episode ? 1 : 0,
            next_wait_free_at: entry.next_wait_free_at || null,
            completed_at: isCompleted ? story.updated_at : null,
            created_at: story.created_at,
            updated_at: story.updated_at,
          }]
        })
  
        return res.status(200).json({
          ok: true,
          stories,
                    pagination: quickPage.pagination,
          ...searchSubmitCandidateFields(search, stories, {
            submitted: req.query.search_submit === '1',
            firstPage: !genreCursor,
                        hasMore: quickPage.pagination.has_more === true,
            learnFrom: req.query.search_learn_from ?? null,
          }),
          ...searchConfidenceFields(search, stories, {
            scope: 'genre'
          }),
        })
      }
    }

    const useSharedStorySearch = Boolean(
      search &&
      !newArrivalsPagination &&
      !genrePagination &&
      !rankingOnly &&
      !isDiscoverMoreSort(sort) &&
      !['episode_updated', 'weekly_updates'].includes(normalizedSort)
    )

    const useGenreTitleSearch = Boolean(
      search && genrePagination && !newArrivalsPagination &&
      !rankingOnly &&
      !['wait_free', 'fully_free', 'completed'].includes(genreFilter)
    )

    let extraGenreTitleFilter = ''

    const buildStoriesQuery = (
      genreMode = 'main',
      titleCandidateFilter = ''
    ) => {
      const needsGenreSort = newArrivalsPagination && genre && !relationshipGroup
      const newArrivalsSelect = !needsGenreSort
        ? NEW_ARRIVALS_STORY_LIST_SELECT
        : normalizedSort === 'latest'
          ? `${NEW_ARRIVALS_STORY_LIST_SELECT}, created_at`
          : normalizedSort === 'updated'
            ? `${NEW_ARRIVALS_STORY_LIST_SELECT}, updated_at, created_at`
            : normalizedSort === 'popular'
              ? `${NEW_ARRIVALS_STORY_LIST_SELECT}, total_likes, updated_at, created_at`
              : `${NEW_ARRIVALS_STORY_LIST_SELECT}, created_at, updated_at, total_likes, total_views, total_comments`

      let nextQuery = supabase
  .from('shadow_reader_visible_stories_v1')
  .select(
    newArrivalsPagination
      ? newArrivalsSelect
      : compactTrending
        ? COMPACT_TRENDING_STORY_SELECT
        : compactCardView
          ? 'id,title,cover_url,main_genre,total_episodes,created_at'
          : mangaFeedView
            ? MANGA_FEED_STORY_SELECT
            : PUBLIC_STORY_LIST_SELECT
  )
  .eq('status', 'published')
  .is('deleted_at', null)
  .or(
    'is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false'
  )



     if (rankingOnly) {
  nextQuery = nextQuery.or(
    'ranking_visibility_status.is.null,ranking_visibility_status.eq.visible'
  )
}
      nextQuery = applyAdultStoryVisibility(
        nextQuery,
        ageAccess
      )

      if (storySetting) {
        nextQuery = nextQuery.contains(
          'story_settings',
          [storySetting]
        )
      }

            if (genre) {
        const tag = genre.replace(/^#+/, '').trim()
        const spellings = [
          tag,
          tag.toLocaleLowerCase(),
          tag.toLocaleUpperCase(),
          tag.replace(/\b[a-z]/gi, (letter) => letter.toLocaleUpperCase()),
        ]
        const variants = [...new Set(spellings.flatMap((value) => [value, `#${value}`]))]
        nextQuery = relationshipGroup
          ? nextQuery.contains('relationship_groups', [relationshipGroup])
          : genreMode === 'tag'
            ? nextQuery.overlaps('tags', variants)
            : nextQuery.ilike('main_genre', genre)
      }


      if (language) {
        nextQuery = nextQuery.eq(
          'story_language',
          language
        )
      }

      if (
        ['novel', 'manga', 'chat_story']
          .includes(storyType)
      ) {
        nextQuery = nextQuery.eq(
          'story_type',
          storyType
        )
      }

      if (storyStatus) {
        nextQuery = nextQuery.ilike(
          'story_status',
          storyStatus
        )
      }

      if (Number.isFinite(maxEpisodes) && maxEpisodes > 0) {
  nextQuery = nextQuery.lte('total_episodes', Math.floor(maxEpisodes))
}

      if (authorId) {
        nextQuery = nextQuery.eq(
          'author_id',
          authorId
        )
      }

      if (exclude) {
        nextQuery = nextQuery.neq(
          'id',
          exclude
        )
      }

      if (titleCandidateFilter) {
        nextQuery = nextQuery.or(titleCandidateFilter)
      } else if (search) {
        const tagKeyword = search
          .replace(/\\([%_])/g, '$1')
          .replace(/[\\",{}()]/g, '')
          .replace(/^#+/, '')
          .trim()

        const tagVariants = [
          tagKeyword,
          tagKeyword.toLocaleLowerCase(),
          tagKeyword.toLocaleUpperCase(),
          tagKeyword.replace(/\b[a-z]+/gi, (word) =>
            word[0].toUpperCase() + word.slice(1).toLowerCase()
          ),
        ]

        const tagValues = [...new Set(tagVariants.flatMap((tag) => [tag, `#${tag}`]))]
          .filter(Boolean)
          .map((tag) => `"${tag}"`)
          .join(',')
        const tagFilter = tagValues ? `,tags.ov.{${tagValues}}` : ''

        const oldFilter = `title.ilike.%${search}%,description.ilike.%${search}%,main_genre.ilike.%${search}%`
        const smartFilter = makeSmartSearchOrFilter(['title', 'description', 'main_genre'], search, 6)
        const extraFilter = extraGenreTitleFilter
          ? `,${extraGenreTitleFilter}`
          : ''

        nextQuery = nextQuery.or(
          `${smartFilter || oldFilter}${tagFilter}${extraFilter}`
        )
      }


      if (newArrivalsPagination) {
        const orderedQuery = (
          normalizedSort === 'popular'
            ? nextQuery
                .order('total_likes', { ascending: false })
                .order('updated_at', { ascending: false })
            : applyStorySort(nextQuery, sort)
        ).order('id', { ascending: false })

        return genre && !relationshipGroup
          ? orderedQuery.limit(newArrivalsOffset + limit + 1)
          : orderedQuery.range(
              newArrivalsOffset,
              newArrivalsOffset + limit
            )
      }

      if (genrePagination && !titleCandidateFilter) {
        return applyGenrePaginationQuery(
          nextQuery,
          genreCursor,
          sort
        )
      }

      const candidateLimit = titleCandidateFilter
        ? STORY_SEARCH_CANDIDATE_LIMIT
        : useSharedStorySearch
          ? Math.max(
              queryLimit,
              Math.min(STORY_SEARCH_CANDIDATE_LIMIT, limit * 3)
            )
          : queryLimit

      return applyStorySort(
        nextQuery,
        sort
      ).limit(candidateLimit)
    }

            if (useGenreTitleSearch) {
      try {
        const ids = await resolveGenreTitleIds({
          keyword: search,
          scope: [
            genre,
            relationshipGroup,
            language,
            storyType,
            storySetting,
            storyStatus,
            authorId,
            exclude,
            Number.isFinite(maxEpisodes)
              ? maxEpisodes
              : null,
            Boolean(ageAccess?.can_view_adult_stories),
            normalizedSort,
          ],
          loadRows: async (candidateFilter) => {
            const modes = genre && !relationshipGroup
              ? ['main', 'tag']
              : ['main']

            const results = await Promise.all(
              modes.map(mode =>
                buildStoriesQuery(mode, candidateFilter)
                  .select('id,title')
              )
            )

            const error = results.find(
              result => result.error
            )?.error

            if (error) throw error

            return results.flatMap(
              result => result.data || []
            )
          },
        })

        extraGenreTitleFilter = genreTitleIdFilter(ids)

      } catch (error) {
        console.error(
          'GENRE TITLE SEARCH ERROR:',
          error.message
        )
      }
    }

    let queryResults = genre && !relationshipGroup
      ? await Promise.all([
          buildStoriesQuery('main'),
          buildStoriesQuery('tag'),
        ])
      : [await buildStoriesQuery()]

        if (
      useSharedStorySearch &&
      queryResults.every(result => !result.error)
    ) {
      const primary = queryResults.flatMap(
        result => result.data || []
      )

      if (!hasStrongStoryTitle(search, primary)) {
        const candidateFilter =
          buildStoryTitleCandidateFilter(search)

        if (candidateFilter) {
          const fuzzyResults = genre && !relationshipGroup
            ? await Promise.all([
                buildStoriesQuery('main', candidateFilter),
                buildStoriesQuery('tag', candidateFilter),
              ])
            : [
                await buildStoriesQuery(
                  'main',
                  candidateFilter
                ),
              ]

          const fallback = fuzzyResults
            .filter(result => !result.error)
            .flatMap(result => result.data || [])

          queryResults = [{
            data: mergeStorySearchCandidates(
              search,
              primary,
              fallback
            ),
            error: null,
          }]
        }
      }
    }
    
    const queryError =
      queryResults.find(
        (result) => result.error
      )?.error

    if (queryError) {
      throw queryError
    }

    const mergedStories = []
    const seenStoryIds = new Set()

    for (const result of queryResults) {
      for (
        const story of result.data || []
      ) {
        const storyId = String(
          story.id || ''
        )

        if (
          !storyId ||
          seenStoryIds.has(storyId)
        ) {
          continue
        }

        seenStoryIds.add(storyId)
        mergedStories.push(story)
      }
    }

    if (newArrivalsPagination && genre && !relationshipGroup) {
      mergedStories.sort((first, second) =>
        String(second.id || '').localeCompare(String(first.id || ''))
      )
    }

    const episodeUpdateSummaries =
      [
        'episode_updated',
        'weekly_updates',
      ].includes(normalizedSort)
        ? await getStoryAccessSummaries(
            mergedStories.map(
              (story) => story.id
            )
          )
        : null

    const sortedStories =
      newArrivalsPagination && (!genre || relationshipGroup)
        ? [...mergedStories]
        : [...mergedStories].sort((first, second) => {
      if (
        normalizedSort ===
        'weekly_updates'
      ) {
        const firstCount = Number(
          episodeUpdateSummaries
            ?.get(first.id)
            ?.weekly_update_count || 0
        )

        const secondCount = Number(
          episodeUpdateSummaries
            ?.get(second.id)
            ?.weekly_update_count || 0
        )

        if (
          firstCount !== secondCount
        ) {
          return (
            secondCount -
            firstCount
          )
        }

        const firstTime =
          new Date(
            episodeUpdateSummaries
              ?.get(first.id)
              ?.last_episode_published_at ||
              0
          ).getTime()

        const secondTime =
          new Date(
            episodeUpdateSummaries
              ?.get(second.id)
              ?.last_episode_published_at ||
              0
          ).getTime()

        return (
          secondTime -
          firstTime
        )
      }

      if (
        normalizedSort ===
        'episode_updated'
      ) {
        const firstTime =
          new Date(
            episodeUpdateSummaries
              ?.get(first.id)
              ?.last_episode_published_at ||
              0
          ).getTime()

        const secondTime =
          new Date(
            episodeUpdateSummaries
              ?.get(second.id)
              ?.last_episode_published_at ||
              0
          ).getTime()

        return (
          secondTime -
          firstTime
        )
      }

      const firstCreated =
        new Date(
          first.created_at || 0
        ).getTime()

      const secondCreated =
        new Date(
          second.created_at || 0
        ).getTime()

      const firstUpdated =
        new Date(
          first.updated_at ||
          first.created_at ||
          0
        ).getTime()

      const secondUpdated =
        new Date(
          second.updated_at ||
          second.created_at ||
          0
        ).getTime()

      if (
        normalizedSort === 'updated'
      ) {
        return (
          secondUpdated -
          firstUpdated
        )
      }

      if (
        normalizedSort === 'views'
      ) {
        const difference =
          Number(
            second.total_views || 0
          ) -
          Number(
            first.total_views || 0
          )

        if (difference) {
          return difference
        }

        return (
          secondUpdated -
          firstUpdated
        )
      }

      if (
        normalizedSort === 'popular' ||
        normalizedSort === 'likes'
      ) {
        const difference =
          Number(
            second.total_likes || 0
          ) -
          Number(
            first.total_likes || 0
          )

        if (difference) {
          return difference
        }

        return (
          secondUpdated -
          firstUpdated
        )
      }

      if (
        normalizedSort === 'comments'
      ) {
        const difference =
          Number(
            second.total_comments || 0
          ) -
          Number(
            first.total_comments || 0
          )

        if (difference) {
          return difference
        }

        return (
          secondUpdated -
          firstUpdated
        )
      }

      if (
        normalizedSort ===
          'weekly_top' ||
        normalizedSort === 'weekly' ||
        normalizedSort === 'trending'
      ) {
        const difference =
          Number(
            second.total_views || 0
          ) -
          Number(
            first.total_views || 0
          )

        if (difference) {
          return difference
        }

        return (
          secondUpdated -
          firstUpdated
        )
      }

      return (
        secondCreated -
        firstCreated
      )
    })

    const rankedStories =
      normalizedSort ===
      'weekly_updates'
        ? sortedStories.filter(
            (story) =>
              Number(
                episodeUpdateSummaries
                  ?.get(story.id)
                  ?.weekly_update_count ||
                  0
              ) > 0
          )
        : useSharedStorySearch
          ? prioritizeStoryTitleMatches(search, sortedStories)
          : sortedStories

    const genrePaginationSortColumn =
      ['updated', 'episode_updated'].includes(
        normalizedSort
      )
        ? 'updated_at'
        : 'created_at'

    const genrePaginationRows =
      genrePagination
        ? [...rankedStories].sort(
            (first, second) => {
              const firstTime =
                new Date(
                  first?.[
                    genrePaginationSortColumn
                  ] || 0
                ).getTime()
              const secondTime =
                new Date(
                  second?.[
                    genrePaginationSortColumn
                  ] || 0
                ).getTime()

              if (firstTime !== secondTime) {
                return secondTime - firstTime
              }

              return String(
                second?.id || ''
              ).localeCompare(
                String(first?.id || '')
              )
            }
          )
        : rankedStories

    const genrePageResult =
      genrePagination
        ? finalizeGenrePage(
            genrePaginationRows,
            sort
          )
        : null

    const newArrivalsSliceStart =
      newArrivalsPagination && genre && !relationshipGroup
        ? newArrivalsOffset
        : 0

    const stories = newArrivalsPagination
      ? rankedStories.slice(
          newArrivalsSliceStart,
          newArrivalsSliceStart + limit
        )
      : genrePageResult
        ? genrePageResult.stories
        : isDiscoverMoreSort(sort)
          ? pickDiscoverMoreStories(
              rankedStories,
              limit
            )
          : rankedStories.slice(
              0,
              limit
            )

    const newArrivalsHasMore =
      newArrivalsPagination &&
      rankedStories.length > newArrivalsSliceStart + stories.length

    if (newArrivalsPagination) {
      return res.status(200).json({
        ok: true,
        stories: stories.map((story) => ({
          id: story.id,
          title: story.title,
          cover_url: story.cover_url,
          main_genre: story.main_genre,
          is_adult: story.is_adult,
          story_status: story.story_status,
          total_episodes: story.total_episodes,
          is_completed: isStoryCompleted(story),
        })),
        pagination: {
          offset: newArrivalsOffset,
          limit,
          has_more: newArrivalsHasMore,
          next_offset: newArrivalsHasMore
            ? newArrivalsOffset + stories.length
            : null,
        },
      })
    }

    if (compactTrending) {
      return res.status(200).json({
        ok: true,
        stories: stories.map((story) => ({
          id: story.id,
          title: story.title,
          cover_url: story.cover_url,
          main_genre: story.main_genre,
          is_adult: story.is_adult,
          total_views: story.total_views,
        })),
      })
    }

        if (compactCardView) {
      return res.status(200).json({
        ok: true,
        stories: stories.map((story) => ({
          id: story.id,
          title: story.title,
          cover_url: story.cover_url,
          main_genre: story.main_genre,
          total_episodes: story.total_episodes,
          created_at: story.created_at,
        })),
      })
    }

    if (req.query.view === 'tile' && ['popular', 'discover_more'].includes(normalizedSort) && !genrePagination && !newArrivalsPagination) {
      return res.status(200).json({
        ok: true,
        stories: stories.map(({ id, title, cover_url, main_genre, total_likes, total_episodes, is_adult }) => ({ id, title, cover_url, main_genre, total_likes, total_episodes, is_adult })),
      })
    }

    if (
  req.query.view === 'home_card' &&
  ['popular', 'trending', 'updated', 'latest'].includes(normalizedSort) &&
  !newArrivalsPagination &&
  !genrePagination &&
  Object.keys(req.query).every(key =>
    ['view', 'sort', 'limit', 'language', 'story_type', 'story_status', 'genre'].includes(key)
  ) &&
  Object.values(req.query).every(value => typeof value === 'string')
) {
  return res.status(200).json({
    ok: true,
    stories: stories.map(story => ({
      id: story.id,
      title: story.title,
      cover_url: story.cover_url,
      main_genre: story.main_genre,
      story_type: story.story_type || 'novel',
      story_status: story.story_status || 'New',
      total_episodes: story.total_episodes,
      is_adult: story.is_adult,
      is_completed: isStoryCompleted(story),
    })),
  })
}

    const searchCardView =
  req.query.view === 'search_card' &&
  !newArrivalsPagination &&
  !genrePagination &&
  ['weekly_top', 'popular', 'new'].includes(normalizedSort) &&
  Object.keys(req.query).every(key =>
    [
      'view', 'sort', 'limit', 'language',
      'story_type', 'search', 'search_submit',
      'search_learn_from',
    ].includes(key)
  ) &&
  Object.values(req.query).every(
    value => typeof value === 'string'
  )

    const authorIds = [
      ...new Set(
        stories
          .map(
            (story) =>
              story.author_id
          )
          .filter(Boolean)
      ),
    ]

    let authorPages = []

    if (authorIds.length) {
      const {
        data: authorPageRows,
        error: authorPagesError,
      } = await supabase
        .from('author_pages')
        .select(
          mangaFeedView
            ? MANGA_FEED_AUTHOR_SELECT
            : searchCardView
              ? 'id,page_name'
              : 'id, user_id, page_name, page_username, page_slug, bio, avatar_url, cover_url, status, total_stories, total_followers, created_at, updated_at'
        )
        .in('id', authorIds)

      if (authorPagesError) {
        throw authorPagesError
      }

      authorPages =
        authorPageRows || []
    }

    const authorPageMap =
      new Map(
        authorPages.map(
          (page) => [
            String(page.id),
            page,
          ]
        )
      )

    if (mangaFeedView) {
      return res.status(200).json({
        ok: true,
        stories: stories.map(story => publicMangaFeedItem(
          story,
          authorPageMap.get(String(story.author_id))
        )),
      })
    }

const accessSummaries = searchCardView
  ? null
  : (
      episodeUpdateSummaries ||
      await getStoryAccessSummaries(
        stories.map(story => story.id)
      )
    )

return res.status(200).json({
  ok: true,
  stories: stories.map(story =>
    searchCardView
      ? {
          id: story.id,
          title: story.title,
          cover_url: story.cover_url,
          total_likes: story.total_likes,
          total_views: story.total_views,
          is_adult: story.is_adult,
          author_page:
            authorPageMap.get(
              String(story.author_id)
            ) || null,
        }
      : publicStoryListItem(
          {
            ...story,
            author_page:
              authorPageMap.get(
                String(story.author_id)
              ) || null,
          },
          accessSummaries.get(story.id)
        )
  ),
      ...searchConfidenceFields(search, stories, {
        scope: genrePagination ? 'genre' : 'story',
      }),
      ...searchSubmitCandidateFields(search, stories, {
        submitted: req.query.search_submit === '1' &&
          (useSharedStorySearch || useGenreTitleSearch),
        firstPage: !genreCursor && !newArrivalsPagination,
                hasMore: genrePageResult?.pagination?.has_more === true,
        learnFrom: (useSharedStorySearch || useGenreTitleSearch)
          ? (req.query.search_learn_from ?? null)
          : null,
      }),
      ...(genrePageResult
        ? {
            pagination:
              genrePageResult.pagination,
          }
        : {}),
      ...(newArrivalsPagination
        ? {
            pagination: {
              offset: newArrivalsOffset,
              limit,
              has_more: newArrivalsHasMore,
              next_offset: newArrivalsHasMore
                ? newArrivalsOffset + stories.length
                : null,
            },
          }
        : {}),
    })
  } catch (error) {
    console.error(
      'GET PUBLIC STORIES ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load stories',
      error: error.message,
    })
  }
}

export async function getPublicStoryRecommendations(
  req,
  res
) {
  try {
    const storyId = String(
      req.params.storyId || ''
    ).trim()

    const authorId = String(
      req.query.authorId ||
        req.query.author_id ||
        ''
    ).trim()

    const genre = String(
      req.query.genre || ''
    ).trim()
    const relationshipGroup = resolveRelationshipGroup(genre)

    const storySetting = String(
      req.query.story_setting ||
      req.query.storySetting ||
      ''
    ).trim()

    if (!storyId) {
      return res.status(400).json({
        ok: false,
        message: 'Story ID is required',
      })
    }

        const ageAccess =
      await getReaderAgeAccess(req)

    const { data: currentStory, error: currentStoryError } =
      await supabase
        .from('stories')
        .select('story_language')
        .eq('id', storyId)
        .eq('status', 'published')
        .is('deleted_at', null)
        .maybeSingle()

    if (currentStoryError) {
      throw currentStoryError
    }

    const storyLanguage = String(
      currentStory?.story_language || ''
    ).trim()

    const buildBaseQuery = (limit) => {
  let query = supabase
.from('shadow_reader_visible_stories_v1')
.select(PUBLIC_STORY_LIST_SELECT)
        .eq('status', 'published')
        .is('deleted_at', null)
        .or(
          'is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false'
        )
        .neq('id', storyId)
        .limit(limit)

      
query = applyAdultStoryVisibility(
  query,
  ageAccess
)

      if (storySetting) {
        query = query.contains(
          'story_settings',
          [storySetting]
        )
      }

      return query
    }

    const buildSimilarQuery = (limit) => {
      return buildBaseQuery(limit)
        .eq('story_language', storyLanguage)
    }

    const [
      authorResult,
      similarMainResult,
      similarTagResult,
    ] = await Promise.all([
      authorId
        ? applyStorySort(
            buildBaseQuery(12).eq(
              'author_id',
              authorId
            ),
            'popular'
          )
        : Promise.resolve({
            data: [],
            error: null,
          }),

      genre
        ? applyStorySort(
            relationshipGroup
      storyLanguage && genre
        ? applyStorySort(
            relationshipGroup
              ? buildSimilarQuery(6).contains('relationship_groups', [relationshipGroup])
              : buildSimilarQuery(6).ilike('main_genre', genre),
            'popular'
          )
        : Promise.resolve({
            data: [],
            error: null,
          }),

      storyLanguage && genre && !relationshipGroup
        ? applyStorySort(
            buildSimilarQuery(6).contains(
              'tags',
              [genre]
            ),
            'popular'
          )
        : Promise.resolve({
            data: [],
            error: null,
          }),

    ])

    const queryError = [
      authorResult,
      similarMainResult,
      similarTagResult,
    ].find(
      (result) => result.error
    )?.error

    if (queryError) {
      throw queryError
    }

    const authorStories =
  [...(authorResult.data || [])]
    .sort(
      (a, b) =>
        Number(b.total_views || 0) -
        Number(a.total_views || 0)
    )
    .slice(0, 3)

    const similarMerged = []
    const seenSimilarIds = new Set()

    for (const result of [
      similarMainResult,
      similarTagResult,
    ]) {
      for (const story of result.data || []) {
        const id = String(story.id || '')

        if (
          !id ||
          seenSimilarIds.has(id)
        ) {
          continue
        }

        seenSimilarIds.add(id)
        similarMerged.push(story)
      }
    }

    similarMerged.sort(
      (first, second) => {
        const likesDifference =
          Number(
            second.total_likes || 0
          ) -
          Number(
            first.total_likes || 0
          )

        if (likesDifference) {
          return likesDifference
        }

        return (
          new Date(
            second.updated_at || 0
          ).getTime() -
          new Date(
            first.updated_at || 0
          ).getTime()
        )
      }
    )

    const authorStoryIds = new Set(
      authorStories.map((story) =>
        String(story.id)
      )
    )

    const eligibleSimilarIds = new Set(
      similarMerged
        .map(story => String(story.id || ''))
        .filter(id => id && !authorStoryIds.has(id))
    )

    let topStories = []

    if (storyLanguage && eligibleSimilarIds.size < 3) {
      const { data, error } = await applyStorySort(
        buildSimilarQuery(6),
        'popular'
      )

      if (error) throw error

      topStories = data || []
    }
    const recommendationMap =
      new Map()

    for (const story of [
      ...similarMerged,
      ...topStories,
    ]) {
      const id = String(story.id || '')

      if (
        !id ||
        authorStoryIds.has(id) ||
        recommendationMap.has(id)
      ) {
        continue
      }

      recommendationMap.set(
        id,
        story
      )
    }

    const similarStories = [
      ...recommendationMap.values(),
    ].slice(0, 3)

    const finalStories = [
      ...authorStories,
      ...similarStories,
    ]

    const authorPageIds = [
      ...new Set(
        finalStories
          .map(
            (story) =>
              story.author_id
          )
          .filter(Boolean)
      ),
    ]

    const [
      authorPagesResult,
      accessSummaries,
    ] = await Promise.all([
      authorPageIds.length
        ? supabase
            .from('author_pages')
            .select(
              'id, user_id, page_name, page_username, page_slug, bio, avatar_url, cover_url, status, total_stories, total_followers, created_at, updated_at'
            )
            .in(
              'id',
              authorPageIds
            )
        : Promise.resolve({
            data: [],
            error: null,
          }),

      getStoryAccessSummaries(
        finalStories.map(
          (story) => story.id
        )
      ),
    ])

    if (authorPagesResult.error) {
      throw authorPagesResult.error
    }

    const authorPageMap = new Map(
      (
        authorPagesResult.data || []
      ).map((page) => [
        String(page.id),
        page,
      ])
    )

    const serializeStory = (story) =>
      publicStoryListItem(
        {
          ...story,
          author_page:
            authorPageMap.get(
              String(
                story.author_id
              )
            ) || null,
        },
        accessSummaries.get(
          String(story.id)
        )
      )

    return res.status(200).json({
      ok: true,
      author_stories:
        authorStories.map(
          serializeStory
        ),
      similar_stories:
        similarStories.map(
          serializeStory
        ),
    })
  } catch (error) {
    console.error(
      'GET STORY RECOMMENDATIONS ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load story recommendations',
      error: error.message,
    })
  }
}

export async function getPublicShadowExclusiveStories(
  req,
  res
) {
  try {
    const limit =
      normalizeLimit(
        req.query.limit
      )

    const section = String(
      req.query.section || ''
    ).trim()

    const genre = String(
      req.query.genre || ''
    ).trim()
    const relationshipGroup = resolveRelationshipGroup(genre)

    const language = String(
      req.query.language || ''
    ).trim()

    const storySetting = String(
      req.query.story_setting ||
      req.query.storySetting ||
      ''
    ).trim()

    const storyType = String(
      req.query.story_type ||
      req.query.storyType ||
      ''
    )
      .trim()
      .toLowerCase()

    const storyStatus = String(
      req.query.story_status ||
      req.query.storyStatus ||
      ''
    ).trim()

    const sort = String(
      req.query.sort || 'latest'
    ).trim()

    const normalizedSort =
      sort.toLowerCase()

    const authorId = String(
      req.query.authorId ||
      req.query.author_id ||
      ''
    ).trim()

    const ageAccess =
      await getReaderAgeAccess(req)

    const rankingOnly =
      String(
        req.query.ranking || ''
      ) === '1'

    const queryLimit =
  normalizedSort === 'episode_updated'
    ? Math.min(Math.max(limit * 2, 30), 150)
    : normalizedSort === 'weekly_updates'
      ? Math.min(Math.max(limit * 5, 50), 150)
      : limit

    let query = supabase
      .from('stories')
      .select(withReaderVisibleEpisodes(PUBLIC_STORY_LIST_SELECT))
      .eq(
        'status',
        'published'
      )
      .is(
        'deleted_at',
        null
      )
      .eq(
        'is_shadow_exclusive',
        true
      )
      .eq(
        'exclusive_status',
        'approved'
      )
      .limit(queryLimit)

   query = requireReaderVisibleEpisode(query)
query =
  applyAdultStoryVisibility(
    query,
    ageAccess
  )

    if (storySetting) {
      query = query.contains(
        'story_settings',
        [storySetting]
      )
    }

    if (rankingOnly) {
      query = query.or(
        'ranking_visibility_status.is.null,ranking_visibility_status.eq.visible'
      )
    }

    if (genre) {
      query = relationshipGroup
        ? query.contains('relationship_groups', [relationshipGroup])
        : query.ilike('main_genre', genre)
    }

    if (language) {
      query = query.eq(
        'story_language',
        language
      )
    }

    if (
      [
        'novel',
        'manga',
        'chat_story',
      ].includes(storyType)
    ) {
      query = query.eq(
        'story_type',
        storyType
      )
    }

    if (storyStatus) {
      query = query.ilike(
        'story_status',
        storyStatus
      )
    }

    if (authorId) {
      query = query.eq(
        'author_id',
        authorId
      )
    }

    query = applyStorySort(
      query,
      sort
    )

    const {
      data,
      error,
    } = await query

    if (error) {
      throw error
    }

    let rankedStories =
      data || []

    let accessSummaries = null

    if (
      [
        'episode_updated',
        'weekly_updates',
      ].includes(normalizedSort)
    ) {
      accessSummaries =
        await getStoryAccessSummaries(
          rankedStories.map(
            (story) => story.id
          )
        )

      rankedStories = [
        ...rankedStories,
      ].sort((first, second) => {
        if (
          normalizedSort ===
          'weekly_updates'
        ) {
          const firstCount =
            Number(
              accessSummaries
                ?.get(first.id)
                ?.weekly_update_count ||
                0
            )

          const secondCount =
            Number(
              accessSummaries
                ?.get(second.id)
                ?.weekly_update_count ||
                0
            )

          if (
            firstCount !==
            secondCount
          ) {
            return (
              secondCount -
              firstCount
            )
          }
        }

        const firstTime =
          new Date(
            accessSummaries
              ?.get(first.id)
              ?.last_episode_published_at ||
              0
          ).getTime()

        const secondTime =
          new Date(
            accessSummaries
              ?.get(second.id)
              ?.last_episode_published_at ||
              0
          ).getTime()

        return (
          secondTime -
          firstTime
        )
      })

      if (
        normalizedSort ===
        'weekly_updates'
      ) {
        rankedStories =
          rankedStories.filter(
            (story) =>
              Number(
                accessSummaries
                  ?.get(story.id)
                  ?.weekly_update_count ||
                  0
              ) > 0
          )
      }
    }

    const stories =
      rankedStories.slice(
        0,
        limit
      )

    const finalAccessSummaries =
      accessSummaries ||
      await getStoryAccessSummaries(
        stories.map(
          (story) => story.id
        )
      )

    return res.status(200).json({
      ok: true,
      stories: stories.map(
        (story) =>
          publicStoryListItem(
            story,
            finalAccessSummaries.get(
              story.id
            )
          )
      ),
    })
  } catch (error) {
    console.error(
      'GET PUBLIC SHADOW EXCLUSIVE STORIES ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load Shadow Exclusive stories',
      error: error.message,
    })
  }
}

export async function getPublicStoryById(req, res) {
  let stage = 'story_lookup'
  const referenceId = req.shadowTraceId || null

  const fail = (status, code, message, source, responsible, diagnosticCode = code, rootCode = null) => {
    markRequestDiagnostic({
      feature: 'public_story_detail',
      stage,
      error_code: diagnosticCode,
      root_error_code: rootCode,
      error_source: source,
      responsible_party: responsible,
      response_status: status,
      reference_id: referenceId,
      endpoint: 'GET /api/public/stories/:storyId',
      file_path: 'src/controllers/publicStories.controller.js',
      expected_handler: 'getPublicStoryById',
    })

    return res.status(status).json({
      ok: false,
      code,
      message,
      diagnostic_code: diagnosticCode,
      error_source: source,
      responsible_party: responsible,
      reference_id: referenceId,
    })
  }

  try {
    const { storyId } = req.params

    if (!isValidStoryUuid(storyId)) {
      stage = 'invalid_story_id'
      return fail(400, 'INVALID_STORY_ID', 'Invalid story ID.', 'REQUEST', 'UNKNOWN')
    }

    const story = await getPublishedReadableStory(storyId)

    if (!story) {
      stage = 'story_not_found'
      return fail(404, 'STORY_NOT_FOUND', 'Story not found', 'CONTENT', 'NONE')
    }

    if (story.is_shadow_exclusive && story.exclusive_status !== 'approved') {
      stage = 'exclusive_not_approved'
      return fail(404, 'STORY_NOT_FOUND', 'Story not found', 'CONTENT', 'NONE')
    }

    stage = 'load_episode_access'
    const readableEpisodes = await getStoryEpisodeAccess(storyId)

    if (!readableEpisodes?.publishedEpisodes?.length) {
      stage = 'no_published_episodes'
      return fail(404, 'STORY_NOT_FOUND', 'Story not found', 'CONTENT', 'NONE')
    }

    stage = 'reader_age_access'
    const ageAccess = await getReaderAgeAccess(req)

    if (!isStoryVisibleToReader(story, ageAccess)) {
      markRequestDiagnostic({
        error_source: 'ACCESS',
        responsible_party: 'READER',
        reference_id: referenceId,
        endpoint: 'GET /api/public/stories/:storyId',
      })
      return hideAdultStory(res)
    }

    stage = 'load_story_metadata'
    const [
      { data: slides, error: slidesError },
      authorPage,
      rankByViews,
    ] = await Promise.all([
      supabase
        .from('story_carousel_slides')
        .select('*')
        .eq('story_id', storyId)
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
      getAuthorPageById(story.author_id),
      getStoryRankByViews(story),
    ])

    if (slidesError) throw slidesError

    return res.status(200).json({
      ok: true,
      story: publicStory(story, slides || [], authorPage, rankByViews),
    })
  } catch (error) {
    const rawCode = String(error?.code || '').toUpperCase()
    const rootCode = /^[A-Z0-9_]{1,60}$/.test(rawCode) ? rawCode : 'UNKNOWN'
    let source = 'UNKNOWN'
    let diagnosticCode = 'STORY_DETAIL_ERROR_UNKNOWN'

    if (rootCode === '57014') {
      source = 'DATABASE'
      diagnosticCode = 'STORY_DATABASE_QUERY_CANCELLED'
    } else if (/^08[A-Z0-9]{3}$/.test(rootCode) || ['PGRST000', 'PGRST001'].includes(rootCode)) {
      source = 'DATABASE'
      diagnosticCode = 'STORY_DATABASE_CONNECTION_FAILED'
    } else if (rootCode === 'PGRST002') {
      source = 'DATABASE'
      diagnosticCode = 'STORY_DATABASE_SCHEMA_UNAVAILABLE'
    } else if (rootCode === 'PGRST003') {
      source = 'DATABASE'
      diagnosticCode = 'STORY_DATABASE_POOL_TIMEOUT'
    } else if (rootCode === '42501') {
      source = 'DATABASE'
      diagnosticCode = 'STORY_DATABASE_PERMISSION_DENIED'
    } else if (error instanceof ReferenceError || error instanceof SyntaxError) {
      source = 'BACKEND'
      diagnosticCode = 'STORY_CONTROLLER_FAILED'
    }

    return fail(500, 'PUBLIC_STORY_DETAIL_FAILED', 'Failed to load story', source, 'ADMIN', diagnosticCode, rootCode)
  }
}

export async function getPublicShadowExclusiveStoryById(req, res) {
  let stage = 'story_lookup'

  try {
    const { storyId } = req.params

    const story = await getApprovedExclusiveStory(storyId)

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Shadow Exclusive story not found',
      })
    }

    stage = 'published_episodes'
    const readableEpisodes = await getStoryEpisodeAccess(storyId)

    if (!readableEpisodes?.publishedEpisodes?.length) {
      markRequestDiagnostic({
        feature: 'public_story_detail',
        stage: 'no_published_episodes',
        error_code: 'STORY_NOT_FOUND',
      })

      return res.status(404).json({
        ok: false,
        code: 'STORY_NOT_FOUND',
        message: 'Story not found',
      })
    }

    const [
  { data: slides, error: slidesError },
  authorPage,
  rankByViews,
] = await Promise.all([
  supabase
    .from('story_carousel_slides')
    .select('*')
    .eq('story_id', storyId)
    .eq('is_active', true)
    .order('sort_order', { ascending: true }),
  getAuthorPageById(story.author_id),
  getStoryRankByViews(story),
])

if (slidesError) throw slidesError

    return res.status(200).json({
      ok: true,
      story: publicStory(story, slides || [], authorPage, rankByViews),
    })
  } catch (error) {
    markRequestDiagnostic({
      feature: 'public_story_detail',
      stage,
      error_code: String(
        error?.code || error?.name || 'UNKNOWN'
      ).replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 60),
      response_status: 500,
    })

    console.error('GET PUBLIC SHADOW EXCLUSIVE STORY ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load Shadow Exclusive story',
      error: error.message,
    })
  }
}

export async function getPublicStoryEpisodes(req, res) {
  let stage = 'story_lookup'
  try {
    const { storyId } = req.params

    if (!isValidStoryUuid(storyId)) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_STORY_ID',
        message: 'Invalid story ID.',
      })
    }

    const story = await getPublishedReadableStory(storyId)

    if (!story) {
            return res.status(404).json({
        ok: false,
        code: 'STORY_NOT_FOUND',
        message: 'Story not found',
      })
    }

    if (
      story.is_shadow_exclusive &&
      story.exclusive_status !== 'approved'
    ) {
            return res.status(404).json({
        ok: false,
        code: 'STORY_NOT_FOUND',
        message: 'Story not found',
      })
    }

    stage = 'reader_age_access'
const ageAccess = await getReaderAgeAccess(req)

if (!isStoryVisibleToReader(story, ageAccess)) {
  return hideAdultStory(res)
}

    stage = 'episodes_query'
    const { data, error } = await supabase
      .from('episodes')
      .select(
        'id, story_id, title, cover_url, is_adult, is_locked, is_free_published, unlock_methods, status, scheduled_at, episode_number, page_count, character_count, published_at, first_published_at, created_at, updated_at, deleted_at'
      )
      .eq('story_id', storyId)
      .is('deleted_at', null)
      .order('episode_number', { ascending: true })
      .order('created_at', { ascending: true })

    if (error) throw error

    const now = Date.now()
    const allEpisodes = data || []
    const scheduledEpisodes = allEpisodes
      .filter((episode) => {
        if (String(episode.status || '').trim().toLowerCase() !== 'scheduled') return false
        const publishTime = Date.parse(episode.scheduled_at || '')
        return Number.isFinite(publishTime) && publishTime > now
      })
      .sort((a, b) =>
        Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at) ||
        Number(a.episode_number || 0) - Number(b.episode_number || 0)
      )
    res.locals.publicStoryEpisodeNextScheduledAt = scheduledEpisodes.length
      ? Date.parse(scheduledEpisodes[0].scheduled_at)
      : null
    const upcomingEpisode = scheduledEpisodes.find((episode) =>
      !episode.is_adult || Boolean(ageAccess?.can_view_adult_stories)
    ) || null
    const visibleEpisodes = allEpisodes.filter((episode) =>
      isPublicEpisode(episode, now)
    )

    const commentCounts = new Map()
    const visibleEpisodeIds = visibleEpisodes
      .map((episode) => episode.id)
      .filter(Boolean)

    if (visibleEpisodeIds.length) {
      stage = 'episode_comment_totals'
      const { data: totals, error: commentError } =
        await supabase.rpc(
          'get_episode_comment_totals',
          {
            p_episode_ids: visibleEpisodeIds,
          }
        )

      if (commentError) throw commentError

      for (const row of totals || []) {
        commentCounts.set(
          String(row.episode_id || ''),
          Number(row.total || 0)
        )
      }
    }

    for (const episode of visibleEpisodes) {
      episode.total_comments = Number(
        commentCounts.get(String(episode.id)) || 0
      )
    }

    const access = buildEpisodeAccess(allEpisodes, now)
    const firstVisibleEpisodeId =
      access.publishedEpisodes[0]?.id ||
      getFirstVisibleEpisodeId(visibleEpisodes, now)

    return res.status(200).json({
      ok: true,
      story_is_adult: Boolean(story.is_adult),
      first_visible_episode_id: firstVisibleEpisodeId,
      free_published_episode_ids: [
        ...access.freePublishedEpisodeIds,
      ],
      upcoming_episode: upcomingEpisode ? {
        title: upcomingEpisode.title || '',
        episode_number: Number(upcomingEpisode.episode_number || 0),
        cover_url: upcomingEpisode.cover_url || story.cover_url || null,
        scheduled_at: upcomingEpisode.scheduled_at,
      } : null,
      episodes: visibleEpisodes.map((episode) =>
        publicEpisodeListItem(
          episode,
          story,
          firstVisibleEpisodeId,
          access
        )
      ),
    })
    } catch (error) {
    const rootCode = String(
      error?.code || error?.name || 'EPISODES_FAILED'
    )
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .slice(0, 60)

    markRequestDiagnostic({
      feature: 'public_story_episodes',
      stage,
      error_code: rootCode,
      response_status: 500,
    })

    console.error(
      'GET PUBLIC STORY EPISODES ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      code: 'PUBLIC_STORY_EPISODES_FAILED',
      message: 'Failed to load episodes',
    })
  }
}

async function getPublicEpisodeReadContext({
  userId,
  storyId,
  episodeId,
  useShared = false,
}) {
  const { data, error } = await supabase.rpc(
    useShared ? 'get_public_episode_read_metadata_v1' : 'get_public_episode_read_context_v1',
    {
      p_user_id: userId || null,
      p_story_id: storyId,
      p_episode_id: episodeId,
    }
  )

  if (error) throw error

  return Array.isArray(data)
    ? data[0] || null
    : data || null
}

function buildEpisodeAccessFromReadContext(
  context
) {
  const episode = context?.episode || null
  const id = String(episode?.id || '')
  const currentNumber = Number(
    context?.current_episode_number
  )
  const publishedRank = Number(
    context?.published_rank
  )
  const freePublishedEpisodeIds = new Set(
    (
      Array.isArray(
        context?.free_published_episode_ids
      )
        ? context.free_published_episode_ids
        : []
    ).map((value) => String(value))
  )
  const firstVisibleEpisodeId = String(
    context?.first_visible_episode_id || ''
  )

  return {
    activeEpisodes: [],
    publishedEpisodes:
      firstVisibleEpisodeId
        ? [{ id: firstVisibleEpisodeId }]
        : [],
    currentNumberById: new Map(
      id
        ? [
            [
              id,
              Number.isFinite(currentNumber) &&
              currentNumber > 0
                ? currentNumber
                : Math.max(
                    1,
                    Number(
                      episode?.episode_number || 1
                    )
                  ),
            ],
          ]
        : []
    ),
    publishedRankById: new Map(
      id &&
      Number.isFinite(publishedRank) &&
      publishedRank > 0
        ? [[id, publishedRank]]
        : []
    ),
    freePublishedEpisodeIds,
  }
}

export async function getPublicEpisodeById(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  return sendPublicEpisodeById(req, res, isEpisodeSharedContentEnabled())
}

function isCurrentEpisodeUnlock(unlock) {
  if (!unlock || unlock.unlock_status !== 'active') return false
  if (!unlock.expires_at) return true
  const expiresAt = Date.parse(unlock.expires_at)
  return Number.isFinite(expiresAt) && expiresAt > Date.now()
}

async function sendPublicEpisodeById(req, res, useShared) {
  try {
    const { storyId, episodeId } = req.params
const user = getOptionalUser(req)

if (!user?.user_id) {
  return res.status(401).json({
    ok: false,
    code: 'LOGIN_REQUIRED',
    message: 'Please sign in to read this episode',
  })
}

const userId = user.user_id

let context
    try {
      context = await getPublicEpisodeReadContext({ userId, storyId, episodeId, useShared })
    } catch (error) {
      if (useShared && ['PGRST202', '42883'].includes(String(error?.code))) {
        return sendPublicEpisodeById(req, res, false)
      }
      throw error
    }

    if (
      !context ||
      context.ok === false ||
      !context.story
    ) {
      const episodeMissing =
        context?.code ===
        'EPISODE_NOT_FOUND'

      return res.status(404).json({
        ok: false,
        code: episodeMissing
          ? 'EPISODE_NOT_FOUND'
          : 'STORY_NOT_FOUND',
        message: episodeMissing
          ? 'Episode not found'
          : 'Story not found',
      })
    }

    const story = context.story
    if (
      story.is_shadow_exclusive &&
      story.exclusive_status !== 'approved'
    ) {
      return res.status(404).json({
        ok: false,
        code: 'STORY_NOT_FOUND',
        message: 'Story not found',
      })
    }

    const ageAccess =
      await getReaderAgeAccess(req)

    if (
      !isStoryVisibleToReader(
        story,
        ageAccess
      )
    ) {
      return hideAdultStory(res)
    }

    let episode = context.episode || null

    if (
      !episode ||
      !isPublicEpisode(episode)
    ) {
      return res.status(404).json({
        ok: false,
        code: 'EPISODE_NOT_FOUND',
        message: 'Episode not found',
      })
    }

    const authorPage =
      context.author_page || null
    const access =
      buildEpisodeAccessFromReadContext(
        context
      )
    const firstVisibleEpisodeId =
      context.first_visible_episode_id ||
      access.publishedEpisodes[0]?.id ||
      null
    const freeEpisode =
      isEpisodeFreeForReader(
        episode,
        firstVisibleEpisodeId,
        access
      )
    const activeUnlock = freeEpisode
      ? null
      : context.active_unlock || null
    const unlocked = freeEpisode || isCurrentEpisodeUnlock(activeUnlock)
    const storyType = String(story.story_type || 'novel').trim().toLowerCase()
    const isManga = storyType === 'manga'

    if (!unlocked) {
      return res.status(423).json({
        ok: false,
        code: 'EPISODE_LOCKED',
        message:
          'This episode is locked',
        locked: true,
        story: publicStory(
          story,
          [],
          authorPage
        ),
        episode: {
          ...publicEpisodeListItem(
            episode,
            story,
            firstVisibleEpisodeId,
            access
          ),
          content: '',
        },
      })
    }

    if (useShared && ['novel', 'chat_story'].includes(storyType)) {
      const version = episode.shared_content_version
      const cacheStoryId = String(story.id)
      const cacheEpisodeId = String(episode.id)
      if (!version) return sendPublicEpisodeById(req, res, false)

      let payload
      try {
        payload = await loadEpisodeSharedContent({
          storyId: cacheStoryId,
          episodeId: cacheEpisodeId,
          version,
          load: async () => {
            const { data, error } = await supabase.rpc('get_public_episode_content_payload_v1', {
              p_user_id: userId || null,
              p_story_id: cacheStoryId,
              p_episode_id: cacheEpisodeId,
              p_version: version,
            })
            if (error) throw error
            return data
          },
        })
      } catch (error) {
        if (['PGRST202', '42883'].includes(String(error?.code))) {
          return sendPublicEpisodeById(req, res, false)
        }
        throw error
      }

      if (!payload || payload.story_id !== cacheStoryId || payload.episode_id !== cacheEpisodeId ||
        payload.version !== version || !Object.hasOwn(payload, 'content') || !Object.hasOwn(payload, 'author_note')) {
        return sendPublicEpisodeById(req, res, false)
      }
      episode = { ...episode, content: payload.content, author_note: payload.author_note }
    } else if (useShared && !Object.hasOwn(episode, 'content')) {
      return sendPublicEpisodeById(req, res, false)
    }

    const episodePages = isManga ? await getPublicEpisodePages({ episodeId, storyId }) : []

    if (!freeEpisode && !isCurrentEpisodeUnlock(activeUnlock)) {
      if (useShared) return sendPublicEpisodeById(req, res, false)
      return res.status(423).json({
        ok: false,
        code: 'EPISODE_LOCKED',
        message: 'This episode is locked',
        locked: true,
        story: publicStory(story, [], authorPage),
        episode: { ...publicEpisodeListItem(episode, story, firstVisibleEpisodeId, access), content: '' },
      })
    }

    return res.status(200).json({
      ok: true,
      locked: false,
      first_visible_episode_id:
        firstVisibleEpisodeId,
      free_published_episode_ids: [
        ...access.freePublishedEpisodeIds,
      ],
      story: publicStory(
        story,
        [],
        authorPage
      ),
      episode: publicEpisode(
        episode,
        story,
        unlocked,
        firstVisibleEpisodeId,
        episodePages,
        access
      ),
      free_first_episode:
        firstVisibleEpisodeId &&
        episode.id ===
          firstVisibleEpisodeId
          ? {
              counted: false,
              limit: 'unlimited',
              used: null,
              remaining: 'unlimited',
              tier:
                getReaderTier(user),
              month_key:
                getMonthKey(),
            }
          : null,
      cache_access: {
        private_access: Boolean(
          !freeEpisode &&
          activeUnlock
        ),
        access_type: freeEpisode
          ? 'public'
          : activeUnlock?.access_type ||
            null,
        expires_at: freeEpisode
          ? null
          : activeUnlock?.expires_at ||
            null,
      },
      view: {
        counted: false,
        reason:
          'qualified_view_required',
      },
    })
    } catch (error) {
    const rootCode = String(
      error?.code || error?.name || 'UNKNOWN'
    )
      .replace(/[^A-Z0-9_]/gi, '_')
      .slice(0, 60)

    markRequestDiagnostic({
      feature: 'public_episode_detail',
      stage: 'episode_detail_failed',
      error_code: rootCode,
    })

    console.error(
      'GET PUBLIC EPISODE ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      code: 'PUBLIC_EPISODE_DETAIL_FAILED',
      message: 'Failed to load episode',
    })
  }
}

export async function countQualifiedEpisodeView(
  req,
  res
) {
  try {
    const { storyId, episodeId } =
      req.params
    const user = getOptionalUser(req)

    if (!user?.user_id) {
      return res.status(401).json({
        ok: false,
        code: 'EPISODE_VIEW_LOGIN_REQUIRED',
        message: 'Please login to count view.',
      })
    }
    const viewEvent = parseEpisodeViewEventId(req.body)
    if (!viewEvent.ok) {
      return res.status(400).json({
        ok: false,
        code: 'EPISODE_VIEW_EVENT_ID_INVALID',
        message: 'Invalid view event ID.',
      })
    }
    const { data: context, error: accessError } =
  await supabase.rpc('get_public_episode_access_context_v1', {
    p_user_id: user.user_id,
    p_story_id: storyId,
    p_episode_id: episodeId,
  })

if (accessError) throw accessError

    if (
      !context ||
      context.ok === false ||
      !context.story
    ) {
      const episodeMissing =
        context?.code ===
        'EPISODE_NOT_FOUND'

      const code = episodeMissing ? 'EPISODE_NOT_FOUND' : 'STORY_NOT_FOUND'
      markRequestDiagnostic({
        feature: 'qualified_episode_view',
        stage: !context ? 'read_context_missing' : episodeMissing ? 'read_context_episode_missing' : 'read_context_story_unavailable',
        error_code: code,
        response_status: 404,
      })
      return res.status(404).json({
        ok: false,
        code,
        message: episodeMissing
          ? 'Episode not found'
          : 'Story not found',
      })
    }

    const story = context.story

    if (
      story.is_shadow_exclusive &&
      story.exclusive_status !== 'approved'
    ) {
      markRequestDiagnostic({
        feature: 'qualified_episode_view',
        stage: 'exclusive_not_approved',
        error_code: 'STORY_NOT_FOUND',
        response_status: 404,
      })
      return res.status(404).json({
        ok: false,
        code: 'STORY_NOT_FOUND',
        message: 'Story not found',
      })
    }

    const episode =
      context.episode || null

    if (
      !episode ||
      !isPublicEpisode(episode)
    ) {
      markRequestDiagnostic({
        feature: 'qualified_episode_view',
        stage: !episode ? 'episode_missing' : 'episode_not_public',
        error_code: 'EPISODE_NOT_FOUND',
        response_status: 404,
      })
      return res.status(404).json({
        ok: false,
        code: 'EPISODE_NOT_FOUND',
        message: 'Episode not found',
      })
    }

    const access =
      buildEpisodeAccessFromReadContext(
        context
      )
    const firstVisibleEpisodeId =
      context.first_visible_episode_id ||
      access.publishedEpisodes[0]?.id ||
      null
    const freeEpisode =
      isEpisodeFreeForReader(
        episode,
        firstVisibleEpisodeId,
        access
      )
    const activeUnlock = freeEpisode
      ? null
      : context.active_unlock || null

    if (
      !freeEpisode &&
      !activeUnlock
    ) {
      return res.status(423).json({
        ok: false,
        code: 'EPISODE_LOCKED',
        message:
          'This episode is locked',
      })
    }

    const recoveryEvidenceAck =
  await acceptEpisodeViewDeliveryEvidence(supabase, {
    userId: user.user_id,
    storyId,
    episodeId,
    evidence: req.body?.recovery_evidence,
    currentEventId: viewEvent.eventId,
  })

      const sellerViewStartedAt =
  req.body?.sellerTracking === true &&
  req.body?.mode === 'qualified'
    ? new Date().toISOString()
    : null

const [viewResult] = await Promise.all([
      recordEpisodeView({
        userId: user.user_id,
        storyId,
        episodeId,
        mode: req.body?.mode,
        eventId: viewEvent.eventId,
      }),
      recordReaderDailyActivity(user.user_id).catch((error) => {
        console.error('READER DAILY ACTIVITY ERROR:', error)
      }),
       ])

    if (viewResult.event_conflict === true) {
      return res.status(409).json({
        ok: false,
        code: 'EPISODE_VIEW_EVENT_CONFLICT',
        message: 'View event ID belongs to a different reading action.',
      })
    }

    const replayed = viewResult.replayed === true
    if (sellerViewStartedAt && viewResult.counted === true && !replayed) {
      try {
        const sellerRuntime = createSellerRuntimeOptions()

        if (sellerRuntime.qualifiedReadReady === true) {
          const lifecycle =
            lifecycleServiceModule.createAccountLifecycleService(supabase)

          const afterQualifiedRead = createSellerQualifiedReadHook({
            ready: true,
            db: supabase,
            validateReaderDeviceSession,
            canAccess: userId => lifecycle.canAccess(userId),
            onError: code => console.warn(code),
          })

          await afterQualifiedRead({
            trackingRequested: true,
            decoded: user,
            storyId,
            episodeId,
            mode: req.body?.mode,
            viewResult,
            viewStartedAt: sellerViewStartedAt,
          })
        }
      } catch {
        console.warn('SELLER_QUALIFIED_READ_FAILED')
      }
    }

    if (!replayed) {
      try {
        await recordReaderStoryEpisodeDaily({
          userId: user.user_id,
          storyId,
          episodeId,
          counted: viewResult.counted === true,
          alreadyRecorded: viewResult.counted === true,
          recordedDay: viewResult.integrity_activity_date || null,
        })
      } catch (sideEffectError) {
        console.error('READER_EPISODE_DAILY_AFTER_VIEW_FAILED', {
          code: sideEffectError?.code || sideEffectError?.name || 'unknown',
        })
      }
    }


    if (viewResult.counted === true) {
  try {
    invalidatePublicStoryDataCache(storyId)
    if (story.user_id) {
      invalidateMyStoriesCache(story.user_id)
      if (!replayed) {
        publishAuthorStoryStatsChanged({
          userId: story.user_id,
          storyId,
          stat: 'views',
          delta: 1,
        })
      }
    }
  } catch (sideEffectError) {
    console.error('VIEW_CACHE_NOTIFICATION_FAILED', {
      code: sideEffectError?.code || sideEffectError?.name || 'unknown',
    })
  }
}

    if (viewResult.counted && story.author_id && !replayed) {
  try {
    await incrementAuthorPageAnalytics(story.author_id, 'story_reads')
  } catch (sideEffectError) {
    console.error('VIEW_AUTHOR_ANALYTICS_FAILED', {
      code: sideEffectError?.code || sideEffectError?.name || 'unknown',
    })
  }
}

    return res.status(200).json({
  ok: true,
  view: viewResult,
  recovery_evidence_ack: recoveryEvidenceAck,
})
   } catch (error) {
    const rootCode = String(
      error?.code || error?.name || 'UNKNOWN'
    )
      .replace(/[^A-Z0-9_]/gi, '_')
      .slice(0, 60)

    markRequestDiagnostic({
      feature: 'qualified_episode_view',
      stage: 'count_view_failed',
      error_code: rootCode,
    })

    console.error(
      'COUNT QUALIFIED EPISODE VIEW ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      code: 'EPISODE_VIEW_COUNT_FAILED',
      message: 'Failed to count view',
    })
  }
}
