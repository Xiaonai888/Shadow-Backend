import { deleteStoredMangaParts } from '../services/mangaPageStorage.service.js'
import { supabase } from '../config/supabase.js'
import { assertR2MediaReference } from '../services/mediaStoragePolicy.service.js'
import { getCachedMyStories } from '../services/myStoriesCache.service.js'
import {
  attachEpisodePageParts,
  syncEpisodePageParts,
} from '../services/episodePageParts.service.js'
import { blockedWordsWarningPayload, findBlockedWordsInContent } from '../utils/blockedWords.js'
import { validateAuthorNote } from '../utils/authorNote.js'
import {
  applyEpisodeAccess,
  buildEpisodeAccess,
  getStoryEpisodeAccess,
} from '../services/episodeAccess.service.js'
import {
  calculateEpisodeWordCount,
  episodeContentToPlainText,
  hasEpisodeReadableContent,
} from '../utils/episodeContent.js'
import { invalidateAdvertisementResponseCache } from '../services/advertisementsResponseCache.service.js'
import { invalidateSmartPromotionCatalog } from '../services/smartPromotionCatalog.service.js'

const ALLOWED_LANGUAGES = ['Khmer', 'English', 'Chinese', 'Japanese', 'Korean']
const ALLOWED_UPDATE_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const ALLOWED_STORY_STATUSES = ['New', 'Ongoing', 'Completed']
const ALLOWED_STORY_TYPES = ['novel', 'manga', 'chat_story']
const ALLOWED_UNLOCK_METHODS = ['gem', 'voucher', 'story_card', 'free_item']
const MIN_EPISODE_CHARACTERS = 1500
const MAX_EPISODE_CHARACTERS = 30000
const MIN_MANGA_PAGES = 10
const MAX_MANGA_PAGES = 100
const MAX_NOVEL_EPISODE_IMAGES = 2
const AUTHOR_TRASH_DAYS = 30
const ADMIN_ARCHIVE_DAYS = 90

function cleanText(value) {
  return String(value || '').trim()
}

function hasThaiCharacters(...values) {
  return values.some((value) => /[\u0E00-\u0E7F]/.test(String(value || '')))
}

function countEpisodeImages(value) {
  return (String(value || '').match(/<img\b[^>]*>/gi) || []).length
}

function cleanBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value === 1

  const text = String(value ?? '').trim().toLowerCase()

  if (['true', '1', 'yes', 'on'].includes(text)) return true
  if (['false', '0', 'no', 'off'].includes(text)) return false

  return fallback
}

function addDays(date, days) {
  const nextDate = new Date(date)
  nextDate.setDate(nextDate.getDate() + days)
  return nextDate
}

function isRestoreExpired(value) {
  if (!value) return true

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return true

  return date.getTime() <= Date.now()
}
function calculateWordCount(value) {
  const text = String(value || '').trim()

  if (!text) return 0

  const latinWords = text
    .replace(/[\u1780-\u17FF]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length

  const khmerChars = (text.match(/[\u1780-\u17FF]/g) || []).length
  const khmerEstimatedWords = Math.ceil(khmerChars / 6)

  return latinWords + khmerEstimatedWords
}

function cleanNullableText(value) {
  const text = cleanText(value)
  return text || null
}

function extractYouTubeVideoId(value) {
  const input = cleanText(value)
  if (!input) return ''

  const source = /^https?:\/\//i.test(input) ? input : `https://${input}`

  try {
    const url = new URL(source)
    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    let videoId = ''

    if (host === 'youtu.be') {
      videoId = url.pathname.split('/').filter(Boolean)[0] || ''
    } else if (['youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) {
      if (url.pathname === '/watch') {
        videoId = url.searchParams.get('v') || ''
      } else {
        const parts = url.pathname.split('/').filter(Boolean)
        if (['shorts', 'live', 'embed'].includes(parts[0])) {
          videoId = parts[1] || ''
        }
      }
    }

    return /^[A-Za-z0-9_-]{11}$/.test(videoId) ? videoId : ''
  } catch {
    return ''
  }
}

function cleanMediaReference(
  value,
  {
    field = 'media',
    currentValue = '',
    allowedLegacyValues = [],
  } = {}
) {
  const input = cleanNullableText(value)

  if (!input) return null

  const legacyValues = new Set(
    [currentValue, ...allowedLegacyValues]
      .map((item) => cleanText(item))
      .filter(Boolean)
  )

  if (legacyValues.has(input)) return input

  return assertR2MediaReference(input, {
    field,
    allowEmpty: false,
  })
}

function extractHtmlImageSources(value) {
  const sources = []
  const html = String(value || '')
  const pattern = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
  let match

  while ((match = pattern.exec(html))) {
    const source = cleanText(match[1] || match[2] || match[3])
    if (source) sources.push(source)
  }

  return sources
}

function validateEpisodeContentMedia(content, currentContent = '') {
  const oldSources = new Set(extractHtmlImageSources(currentContent))

  extractHtmlImageSources(content).forEach((source, index) => {
    if (oldSources.has(source)) return

    assertR2MediaReference(source, {
      field: `episodes.content.images[${index}]`,
      allowEmpty: false,
    })
  })
}

function sendMediaAwareError(res, error, fallback) {
  const statusCode = String(error?.code || '').startsWith('AUTHOR_NOTE_')
  ? 400
  : Number(error?.statusCode) || 500

  return res.status(statusCode).json({
    ok: false,
    message: statusCode === 400 ? error.message : fallback,
    error: error.message,
  })
}

function cleanTags(value) {
  if (!Array.isArray(value)) return []

  return value
    .map((tag) => cleanText(tag))
    .filter(Boolean)
    .slice(0, 6)
}

function cleanStorySettings(value) {
  if (!Array.isArray(value)) return []

  return value
    .map((item) => cleanText(item))
    .filter(Boolean)
    .filter(
      (item, index, array) =>
        array.findIndex(
          (value) => value.toLowerCase() === item.toLowerCase()
        ) === index
    )
    .slice(0, 6)
}

function cleanUpdateDays(value) {
  if (!Array.isArray(value)) return []

  return value
    .map((day) => cleanText(day))
    .filter((day) => ALLOWED_UPDATE_DAYS.includes(day))
    .filter((day, index, array) => array.indexOf(day) === index)
}

function cleanStoryStatus(value) {
  const status = cleanText(value || 'New')
  return ALLOWED_STORY_STATUSES.includes(status) ? status : 'New'
}

function cleanStoryType(value, fallback = 'novel') {
  const type = cleanText(value || fallback).toLowerCase()
  return ALLOWED_STORY_TYPES.includes(type) ? type : fallback
}

function cleanOptionalPositiveInteger(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : null
}

function cleanEpisodePages(value, allowedLegacyValues = []) {
  if (!Array.isArray(value)) return []

  return value
    .slice(0, MAX_MANGA_PAGES)
    .map((page, index) => {
      const cleanedPage = {
        image_url: cleanMediaReference(
          page?.image_url || page?.imageUrl,
          {
            field: `episode_pages[${index}].image_url`,
            allowedLegacyValues,
          }
        ),
        storage_path: cleanNullableText(page?.storage_path || page?.storagePath),
        sort_order: index,
        width: cleanOptionalPositiveInteger(page?.width),
        height: cleanOptionalPositiveInteger(page?.height),
        file_size: cleanOptionalPositiveInteger(page?.file_size || page?.fileSize),
        mime_type: cleanNullableText(page?.mime_type || page?.mimeType),
      }

      if (
        Object.prototype.hasOwnProperty.call(
          page || {},
          'parts'
        )
      ) {
        cleanedPage.parts = Array.isArray(page.parts)
          ? page.parts
          : []
      }

      return cleanedPage
    })
    .filter((page) => page.image_url)
}

function cleanStorySlides(value, allowedLegacyValues = []) {
  if (!Array.isArray(value)) return []

  return value
    .slice(0, 5)
    .map((slide, index) => ({
      image_url: cleanMediaReference(
        slide?.image_url || slide?.imageUrl,
        {
          field: `story_carousel_slides[${index}].image_url`,
          allowedLegacyValues,
        }
      ),
      link_url: cleanNullableText(slide?.link_url || slide?.linkUrl),
      sort_order: Number.isFinite(Number(slide?.sort_order ?? slide?.sortOrder))
        ? Number(slide?.sort_order ?? slide?.sortOrder)
        : index,
      is_active: slide?.is_active ?? slide?.isActive ?? true,
    }))
    .filter((slide) => slide.image_url)
}

function publicEpisodePage(page) {
  return {
    id: page.id,
    episode_id: page.episode_id,
    story_id: page.story_id,
    image_url: page.image_url,
    storage_path: page.storage_path || null,
    sort_order: Number(page.sort_order || 0),
    width: page.width || null,
    height: page.height || null,
    file_size: page.file_size || null,
    mime_type: page.mime_type || null,
    parts: Array.isArray(page.parts)
      ? page.parts.map((part) => ({
          id: part.id,
          episode_page_id: part.episode_page_id,
          part_index: Number(part.part_index || 0),
          image_url: part.image_url,
          storage_path: part.storage_path || null,
          width: part.width || null,
          height: part.height || null,
          file_size: part.file_size || null,
          mime_type: part.mime_type || null,
        }))
      : [],
    created_at: page.created_at,
    updated_at: page.updated_at,
  }
}

function cleanUnlockMethods(value) {
  if (!Array.isArray(value)) return []

  return value
    .map((method) => cleanText(method))
    .filter((method) => ALLOWED_UNLOCK_METHODS.includes(method))
    .filter((method, index, array) => array.indexOf(method) === index)
}

function publicStory(story, slides = []) {
  if (!story) return null

  return {
    id: story.id,
    author_id: story.author_id,
    user_id: story.user_id,
    title: story.title,
    story_type: story.story_type || 'novel',
    story_language: story.story_language,
    main_genre: story.main_genre,
    story_settings: story.story_settings || [],
    story_status: story.story_status || 'New',
    tags: story.tags || [],
    description: story.description,
    is_adult: story.is_adult,
    cover_url: story.cover_url,
    landscape_thumbnail_url: story.landscape_thumbnail_url || null,
    status: story.status,
    update_days: story.update_days || [],
    total_episodes: story.total_episodes,
    total_views: story.total_views,
    total_likes: story.total_likes,
    total_comments: story.total_comments,
    slides,
    deleted_at: story.deleted_at || null,
    delete_expires_at: story.delete_expires_at || null,
    admin_archive_expires_at: story.admin_archive_expires_at || null,
    deleted_by_user_id: story.deleted_by_user_id || null,
    days_left: story.delete_expires_at
      ? Math.max(
          0,
          Math.ceil(
            (new Date(story.delete_expires_at).getTime() - Date.now()) /
              86400000
          )
        )
      : null,
    created_at: story.created_at,
    updated_at: story.updated_at,
  }
}

function publicEpisode(
  episode,
  pages = [],
  storyType = 'novel',
  access = null
) {
  if (!episode) return null

  const safePages = Array.isArray(pages) ? pages.map(publicEpisodePage) : []
  const visibleEpisode = applyEpisodeAccess(episode, access)

  return {
    id: visibleEpisode.id,
    story_id: visibleEpisode.story_id,
    author_id: visibleEpisode.author_id,
    user_id: visibleEpisode.user_id,
    story_type: storyType === 'manga' ? 'manga' : 'novel',
    title: visibleEpisode.title,
    cover_url: visibleEpisode.cover_url,
    content: visibleEpisode.content,
    author_note: episode.author_note || null,
    youtube_video_id: visibleEpisode.youtube_video_id || null,
    youtube_title: visibleEpisode.youtube_title || null,
    pages: safePages,
    page_count: Number(
      visibleEpisode.page_count ?? safePages.length ?? 0
    ),
    is_adult: visibleEpisode.is_adult,
    is_locked: Boolean(visibleEpisode.is_locked),
    is_author_free: Boolean(visibleEpisode.is_author_free),
    is_free_published: Boolean(visibleEpisode.is_free_published),
    published_rank: visibleEpisode.published_rank,
    unlock_methods: visibleEpisode.unlock_methods || [],
    status: visibleEpisode.status,
    episode_number: visibleEpisode.episode_number,
    internal_episode_number: visibleEpisode.internal_episode_number,
    character_count: visibleEpisode.character_count,
    word_count: visibleEpisode.word_count,
    total_likes: visibleEpisode.total_likes || 0,
    published_at: visibleEpisode.published_at,
    scheduled_at: visibleEpisode.scheduled_at,
    deleted_at: visibleEpisode.deleted_at || null,
    delete_expires_at: visibleEpisode.delete_expires_at || null,
    created_at: visibleEpisode.created_at,
    updated_at: visibleEpisode.updated_at,
  }
}

async function getAuthorPageForUser(userId) {
  const { data, error } = await supabase
    .from('author_pages')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw error
  return data
}

async function getOwnedStory({ storyId, userId, includeDeleted = false }) {
  let query = supabase
    .from('stories')
    .select('*')
    .eq('id', storyId)
    .eq('user_id', userId)

  if (!includeDeleted) {
    query = query.is('deleted_at', null)
  }

  const { data, error } = await query.maybeSingle()

  if (error) throw error
  return data
}

async function getOwnedEpisode({ storyId, episodeId, userId, includeDeleted = false }) {
  let query = supabase
    .from('episodes')
    .select('*')
    .eq('id', episodeId)
    .eq('story_id', storyId)
    .eq('user_id', userId)

  if (!includeDeleted) {
    query = query.is('deleted_at', null)
  }

  const { data, error } = await query.maybeSingle()

  if (error) throw error
  return data
}

async function getEpisodePages(episodeId) {
  const { data, error } = await supabase
    .from('episode_pages')
    .select('*')
    .eq('episode_id', episodeId)
    .order('sort_order', { ascending: true })

  if (error) throw error

  return attachEpisodePageParts(data || [])
}

function getMangaPageMediaUrls(pages = []) {
  const urls = new Set()

  for (const page of Array.isArray(pages) ? pages : []) {
    const parts = Array.isArray(page?.parts)
      ? page.parts.filter((part) => part?.image_url || part?.imageUrl)
      : []

    if (parts.length) {
      parts.forEach((part) => {
        const url = cleanText(part?.image_url || part?.imageUrl)
        if (url) urls.add(url)
      })
      continue
    }

    const imageUrl = cleanText(page?.image_url || page?.imageUrl)
    if (imageUrl) urls.add(imageUrl)
  }

  return urls
}

async function cleanupStaleMangaMedia(previousPages = [], nextPages = []) {
  const previousUrls = getMangaPageMediaUrls(previousPages)
  const nextUrls = getMangaPageMediaUrls(nextPages)
  const staleUrls = [...previousUrls].filter(
    (url) => !nextUrls.has(url)
  )

  if (!staleUrls.length) return

  const referencedUrls = new Set()
  const batchSize = 20

  for (let index = 0; index < staleUrls.length; index += batchSize) {
    const batch = staleUrls.slice(index, index + batchSize)
    const [
      { data: partRows, error: partError },
      { data: pageRows, error: pageError },
    ] = await Promise.all([
      supabase.from('episode_page_parts').select('image_url').in('image_url', batch),
      supabase.from('episode_pages').select('image_url').in('image_url', batch),
    ])

    if (partError) throw partError
    if (pageError) throw pageError

    for (const row of [...(partRows || []), ...(pageRows || [])]) {
      const url = cleanText(row?.image_url)
      if (url) referencedUrls.add(url)
    }
  }

  const removableUrls = staleUrls.filter(
    (url) => !referencedUrls.has(url)
  )

  if (!removableUrls.length) return

  await deleteStoredMangaParts(
    removableUrls.map((imageUrl) => ({ image_url: imageUrl }))
  )
}
async function saveEpisodePages({ episodeId, storyId, pages }) {
  const cleanPages = Array.isArray(pages) ? pages : []
  const previousPages = await getEpisodePages(episodeId)
  const now = new Date().toISOString()

  if (!cleanPages.length) {
    const { error } = await supabase
      .from('episode_pages')
      .delete()
      .eq('episode_id', episodeId)

    if (error) throw error
    await cleanupStaleMangaMedia(previousPages, [])
    return []
  }

  const rows = cleanPages.map((page) => ({
    episode_id: episodeId,
    story_id: storyId,
    image_url: page.image_url,
    storage_path: page.storage_path,
    sort_order: page.sort_order,
    width: page.width,
    height: page.height,
    file_size: page.file_size,
    mime_type: page.mime_type,
    updated_at: now,
  }))

  const { error: upsertError } = await supabase
    .from('episode_pages')
    .upsert(rows, {
      onConflict: 'episode_id,sort_order',
    })

  if (upsertError) throw upsertError

  const { error: staleError } = await supabase
    .from('episode_pages')
    .delete()
    .eq('episode_id', episodeId)
    .gte('sort_order', rows.length)

  if (staleError) throw staleError

  const savedPages = await getEpisodePages(episodeId)

const syncedPages = await syncEpisodePageParts({
  savedPages,
  requestedPages: cleanPages,
})

await cleanupStaleMangaMedia(previousPages, syncedPages)

return syncedPages
}

async function getNextEpisodeNumber(storyId) {
  const { data, error } = await supabase
    .from('episodes')
    .select('episode_number')
    .eq('story_id', storyId)
    .order('episode_number', { ascending: false })
    .limit(1)

  if (error) throw error

  const latestNumber = data?.[0]?.episode_number || 0
  return latestNumber + 1
}

async function updateStoryEpisodeCount(storyId) {
  const { count, error: countError } = await supabase
    .from('episodes')
    .select('id', { count: 'exact', head: true })
    .eq('story_id', storyId)
    .is('deleted_at', null)

  if (countError) throw countError

  const { error: updateError } = await supabase
    .from('stories')
    .update({
      total_episodes: count || 0,
      updated_at: new Date().toISOString(),
    })
    .eq('id', storyId)

  if (updateError) throw updateError

  return count || 0
}

async function updateStoryStatusAfterEpisodeChange(storyId) {
  const { data: publishedEpisodes, error: publishedError } = await supabase
    .from('episodes')
    .select('id')
    .eq('story_id', storyId)
    .eq('status', 'published')
    .is('deleted_at', null)
    .limit(1)

  if (publishedError) throw publishedError

  const hasPublishedEpisode = Boolean(publishedEpisodes?.length)

  if (hasPublishedEpisode) {
    const { error } = await supabase
      .from('stories')
      .update({
        status: 'published',
        updated_at: new Date().toISOString(),
      })
      .eq('id', storyId)

    if (error) throw error
  }
}

async function getStorySlides(storyId) {
  const { data, error } = await supabase
    .from('story_carousel_slides')
    .select('*')
    .eq('story_id', storyId)
    .order('sort_order', { ascending: true })

  if (error) throw error
  return data || []
}

async function replaceStorySlides(storyId, slides) {
  const slideRows = (Array.isArray(slides) ? slides : [])
    .map((slide) => ({
      story_id: storyId,
      image_url: slide.image_url,
      link_url: slide.link_url,
      sort_order: slide.sort_order,
      is_active: slide.is_active,
    }))

  const { error: deleteError } = await supabase
    .from('story_carousel_slides')
    .delete()
    .eq('story_id', storyId)

  if (deleteError) throw deleteError
  if (!slideRows.length) return []

  const { data, error } = await supabase
    .from('story_carousel_slides')
    .insert(slideRows)
    .select()

  if (error) throw error

  return data || []
}

function validateStoryPayload({
  title,
  storyLanguage,
  mainGenre,
  storySettings,
  description,
  requireStorySettings = false,
}) {
  if (!title) {
    return 'Story title is required'
  }

  if (title.length < 2) {
    return 'Story title must be at least 2 characters'
  }

  if (!ALLOWED_LANGUAGES.includes(storyLanguage)) {
    return 'Invalid story language'
  }

  if (!mainGenre) {
    return 'Main genre is required'
  }

  if (
    requireStorySettings &&
    (!Array.isArray(storySettings) || storySettings.length < 1)
  ) {
    return 'Choose at least 1 Story Setting'
  }

  if (Array.isArray(storySettings) && storySettings.length > 6) {
    return 'Story Setting allows up to 6 selections'
  }

  if (description && description.length > 5000) {
    return 'Description must be 5000 characters or less'
  }

  return ''
}

const CREATE_REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function getCreateRequestId(req) {
  const supplied = req.body?.create_request_id ?? req.body?.createRequestId ?? req.headers?.['idempotency-key']
  if (supplied === undefined || supplied === null || supplied === '') {
    return { value: null, error: '' }
  }
  if (typeof supplied !== 'string' || !CREATE_REQUEST_ID_PATTERN.test(supplied.trim())) {
    return { value: null, error: 'create_request_id must be a valid UUID' }
  }
  return { value: supplied.trim().toLowerCase(), error: '' }
}

async function findCreatedStoryByRequestId(userId, requestId) {
  if (!requestId) return null
  const { data, error } = await supabase
    .from('stories')
    .select('*')
    .eq('user_id', userId)
    .eq('create_request_id', requestId)
    .maybeSingle()
  if (error) throw error
  return data
}

async function findCreatedEpisodeByRequestId(storyId, userId, requestId) {
  if (!requestId) return null
  const { data, error } = await supabase
    .from('episodes')
    .select('*')
    .eq('story_id', storyId)
    .eq('user_id', userId)
    .eq('create_request_id', requestId)
    .maybeSingle()
  if (error) throw error
  return data
}

async function respondWithCreatedStory(res, story) {
  const slides = await getStorySlides(story.id)
  return res.status(200).json({
    ok: true,
    replayed: true,
    message: 'Story already created for this request',
    story: publicStory(story, slides),
  })
}

async function respondWithCreatedEpisode(res, story, episode) {
  // Idempotency retries must never return a deleted episode as a successful new episode.
  if (episode.deleted_at) {
    return res.status(409).json({
      ok: false,
      code: 'EPISODE_CREATE_REQUEST_DELETED',
      message: 'This episode was deleted. Start a new episode with a new create request ID.',
    })
  }

  const pages = story.story_type === 'manga' ? await getEpisodePages(episode.id) : []
  const access = await getStoryEpisodeAccess(story.id)
  return res.status(200).json({
    ok: true,
    replayed: true,
    message: 'Episode already created for this request',
    episode: publicEpisode(episode, pages, story.story_type, access),
    total_episodes: Number(story.total_episodes || 0),
  })
}

export async function createStory(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const authorPage = await getAuthorPageForUser(userId)

    if (!authorPage) {
      return res.status(403).json({
        ok: false,
        message: 'Please create an author page first',
      })
    }

    const { value: createRequestId, error: requestIdError } = getCreateRequestId(req)
    if (requestIdError) {
      return res.status(400).json({ ok: false, message: requestIdError })
    }
    const priorStory = await findCreatedStoryByRequestId(userId, createRequestId)
    if (priorStory) return await respondWithCreatedStory(res, priorStory)

    const title = cleanText(req.body.title)
const storyType = cleanText(
  req.body.story_type || req.body.storyType
)
    const storyLanguage = cleanText(
      req.body.story_language || req.body.storyLanguage || 'Khmer'
    )
    const mainGenre = cleanText(
      req.body.main_genre || req.body.mainGenre
    )
    const storySettings = cleanStorySettings(
      req.body.story_settings || req.body.storySettings
    )
    const storyStatus = cleanStoryStatus(
      req.body.story_status || req.body.storyStatus || 'New'
    )
    const tags = cleanTags(req.body.tags)
    const description = cleanNullableText(req.body.description)
    const isAdult = Boolean(req.body.is_adult ?? req.body.isAdult)
    const coverUrl = cleanMediaReference(
      req.body.cover_url || req.body.coverUrl,
      { field: 'stories.cover_url' }
    )
    const landscapeThumbnailUrl = cleanMediaReference(
      req.body.landscape_thumbnail_url ||
        req.body.landscapeThumbnailUrl,
      { field: 'stories.landscape_thumbnail_url' }
    )
    const updateDays = cleanUpdateDays(
      req.body.update_days || req.body.updateDays
    )
    const slides = cleanStorySlides(req.body.slides)

    const payloadError = validateStoryPayload({
  title,
  storyLanguage,
  mainGenre,
  storySettings,
  description,
  requireStorySettings: false,
})

    if (payloadError) {
      return res.status(400).json({
        ok: false,
        message: payloadError,
      })
    }

    const { data: story, error: storyError } = await supabase
      .from('stories')
      .insert({
        author_id: authorPage.id,
        user_id: userId,
        ...(createRequestId ? { create_request_id: createRequestId } : {}),
        story_type: storyType,
        title,
        story_language: storyLanguage,
        main_genre: mainGenre,
        story_settings: storySettings,
        story_status: storyStatus,
        tags,
        description,
        is_adult: isAdult,
        cover_url: coverUrl,
        landscape_thumbnail_url: landscapeThumbnailUrl,
        update_days: updateDays,
        status: 'draft',
      })
      .select()
      .single()

    if (storyError) {
      if (storyError.code === '23505' && createRequestId) {
        const prior = await findCreatedStoryByRequestId(userId, createRequestId)
        if (prior) return await respondWithCreatedStory(res, prior)
      }
      throw storyError
    }

    const createdSlides = await replaceStorySlides(story.id, slides)

    return res.status(201).json({
      ok: true,
      message: 'Story created successfully',
      story: publicStory(story, createdSlides),
    })
  } catch (error) {
    console.error('CREATE STORY ERROR:', error)
    return sendMediaAwareError(res, error, 'Failed to create story')
  }
}

export async function updateStory(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const oldStory = await getOwnedStory({ storyId, userId })

    if (!oldStory) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const title = cleanText(req.body.title)
    const storyType = cleanStoryType(
      req.body.story_type || req.body.storyType,
      oldStory.story_type || 'novel'
    )
    const storyLanguage = cleanText(
      req.body.story_language ||
        req.body.storyLanguage ||
        oldStory.story_language ||
        'Khmer'
    )
    const storyStatus = cleanStoryStatus(
      req.body.story_status ||
        req.body.storyStatus ||
        oldStory.story_status ||
        'New'
    )
    const mainGenre = cleanText(
  req.body.main_genre || req.body.mainGenre
) || 'Other'

    const hasStorySettingsPayload =
      Object.prototype.hasOwnProperty.call(
        req.body,
        'story_settings'
      ) ||
      Object.prototype.hasOwnProperty.call(
        req.body,
        'storySettings'
      )

    const oldStorySettings = cleanStorySettings(
      oldStory.story_settings
    )
    const storySettings = hasStorySettingsPayload
      ? cleanStorySettings(
          req.body.story_settings ?? req.body.storySettings
        )
      : oldStorySettings

    const tags = cleanTags(req.body.tags)
    const description = cleanNullableText(req.body.description)
    const isAdult = Boolean(req.body.is_adult ?? req.body.isAdult)
    const coverUrl = cleanMediaReference(
      req.body.cover_url || req.body.coverUrl,
      {
        field: 'stories.cover_url',
        currentValue: oldStory.cover_url,
      }
    )
    const landscapeThumbnailUrl = cleanMediaReference(
      req.body.landscape_thumbnail_url ||
        req.body.landscapeThumbnailUrl,
      {
        field: 'stories.landscape_thumbnail_url',
        currentValue: oldStory.landscape_thumbnail_url,
      }
    )
    const updateDays = cleanUpdateDays(
      req.body.update_days || req.body.updateDays
    )
    const existingSlides = await getStorySlides(storyId)
    const legacySlideUrls = existingSlides
      .map((slide) => slide.image_url)
      .filter(Boolean)
    const slides = cleanStorySlides(
      req.body.slides,
      legacySlideUrls
    )

    const payloadError = validateStoryPayload({
      title,
      storyLanguage,
      mainGenre,
      storySettings,
      description,
      requireStorySettings: oldStorySettings.length > 0,
    })

    if (payloadError) {
      return res.status(400).json({
        ok: false,
        message: payloadError,
      })
    }

    const updatePayload = {
      title,
      story_type: storyType,
      story_language: storyLanguage,
      main_genre: mainGenre,
      story_status: storyStatus,
      tags,
      description,
      is_adult: isAdult,
      cover_url: coverUrl,
      landscape_thumbnail_url: landscapeThumbnailUrl,
      update_days: updateDays,
      updated_at: new Date().toISOString(),
    }

    if (
      hasStorySettingsPayload ||
      oldStorySettings.length > 0
    ) {
      updatePayload.story_settings = storySettings
    }

    const expectedUpdatedAt = cleanText(req.body.expected_updated_at)
    if (expectedUpdatedAt && Number.isNaN(Date.parse(expectedUpdatedAt))) {
      return res.status(400).json({
        ok: false,
        message: 'Invalid expected story version',
      })
    }

    let storyUpdateQuery = supabase
      .from('stories')
      .update(updatePayload)
      .eq('id', storyId)
      .eq('user_id', userId)

    if (expectedUpdatedAt) {
      storyUpdateQuery = storyUpdateQuery.eq('updated_at', expectedUpdatedAt)
    }

    const { data: story, error: storyError } = await storyUpdateQuery
      .select()
      .maybeSingle()

    if (storyError) throw storyError
    if (!story) {
      return res.status(409).json({
        ok: false,
        code: 'STORY_VERSION_CONFLICT',
        message: 'Story changed on the server. Reload and review before saving.',
      })
    }

    const updatedSlides = await replaceStorySlides(storyId, slides)

    return res.status(200).json({
      ok: true,
      message: 'Story updated successfully',
      story: publicStory(story, updatedSlides),
    })
  } catch (error) {
    console.error('UPDATE STORY ERROR:', error)
    return sendMediaAwareError(res, error, 'Failed to update story')
  }
}

export async function getMyStories(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const view = req.query.view === 'summary'
      ? 'summary'
      : 'full'

    const fields = view === 'summary'
      ? 'id,title,status,story_type,total_views,total_likes,total_comments,total_episodes,cover_url,main_genre,story_language,created_at,updated_at'
      : '*'

    const stories = await getCachedMyStories(
      userId,
      async () => {
        const authorPage = await getAuthorPageForUser(userId)

        if (!authorPage) {
          return []
        }

        const { data, error } = await supabase
          .from('stories')
          .select(fields)
          .eq('author_id', authorPage.id)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })

        if (error) throw error

        return data || []
      },
      { view }
    )

    res.set('Cache-Control', 'private, no-store')

    return res.status(200).json({
      ok: true,
      stories,
    })
  } catch (error) {
    console.error('GET MY STORIES ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to fetch stories',
      error: error.message,
    })
  }
}

export async function getStoryById(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const story = await getOwnedStory({ storyId, userId })

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const slides = await getStorySlides(storyId)

    return res.status(200).json({
      ok: true,
      story: publicStory(story, slides || []),
    })
  } catch (error) {
    console.error('GET STORY BY ID ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to fetch story',
      error: error.message,
    })
  }
}

export async function createEpisode(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const story = await getOwnedStory({ storyId, userId })

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const { value: createRequestId, error: requestIdError } = getCreateRequestId(req)
    if (requestIdError) {
      return res.status(400).json({ ok: false, message: requestIdError })
    }
    const priorEpisode = await findCreatedEpisodeByRequestId(storyId, userId, createRequestId)
    if (priorEpisode) return await respondWithCreatedEpisode(res, story, priorEpisode)

    const isManga = story.story_type === 'manga'
const title = cleanText(req.body.title)
const content = isManga ? '' : String(req.body.content || '')
const authorNote = validateAuthorNote(req.body.author_note)

    if (!isManga) {
      validateEpisodeContentMedia(content)
    }

    const pagesInput = isManga
      ? req.body.pages || req.body.episode_pages || req.body.episodePages || []
      : []
    const pages = isManga ? cleanEpisodePages(pagesInput) : []
    const pageCount = pages.length
    const coverUrl = cleanMediaReference(
      req.body.cover_url || req.body.coverUrl,
      { field: 'episodes.cover_url' }
    )
    const isAdult = Boolean(req.body.is_adult ?? req.body.isAdult)

    const youtubeUrl = cleanText(req.body.youtube_url || req.body.youtubeUrl)
    const youtubeVideoId = youtubeUrl ? extractYouTubeVideoId(youtubeUrl) : null
    const youtubeTitle = youtubeVideoId
      ? cleanNullableText(req.body.youtube_title || req.body.youtubeTitle)
      : null

    if (youtubeUrl && !youtubeVideoId) {
      return res.status(400).json({
        ok: false,
        message: 'Only valid YouTube video links are supported',
      })
    }

    if (youtubeTitle && youtubeTitle.length > 120) {
      return res.status(400).json({
        ok: false,
        message: 'YouTube title must be 120 characters or less',
      })
    }

const isFreePublished = cleanBoolean(
  req.body.is_free_published ?? req.body.isFreePublished,
  false
)

    const status = cleanText(req.body.status || 'draft')
    const plainContent = isManga ? '' : episodeContentToPlainText(content)
    const characterCount = plainContent.length
    const wordCount = calculateEpisodeWordCount(content)

    if (!title) {
      return res.status(400).json({
        ok: false,
        message: 'Episode title is required',
      })
    }

    if (status !== 'draft' && title.length < 2) {
      return res.status(400).json({
        ok: false,
        message: 'Episode title must be at least 2 characters',
      })
    }

    if (!['draft', 'ready'].includes(status)) {
      return res.status(400).json({
        ok: false,
        message: 'Invalid episode status',
      })
    }

    if (isManga) {
      if (Array.isArray(pagesInput) && pagesInput.length > MAX_MANGA_PAGES) {
        return res.status(400).json({
          ok: false,
          message: `Manga episode must have ${MAX_MANGA_PAGES} pages or less`,
        })
      }

      if (status !== 'draft' && pageCount < MIN_MANGA_PAGES) {
        return res.status(400).json({
          ok: false,
          message: `Manga episode needs at least ${MIN_MANGA_PAGES} pages`,
        })
      }
    } else {
      if (countEpisodeImages(content) > MAX_NOVEL_EPISODE_IMAGES) {
        return res.status(400).json({
          ok: false,
          message: 'Novel episode can contain up to 2 images',
        })
      }

      if (status !== 'draft' && !hasEpisodeReadableContent(content)) {
        return res.status(400).json({
          ok: false,
          message: 'Episode content is required',
        })
      }

      if (status !== 'draft' && characterCount < MIN_EPISODE_CHARACTERS) {
        return res.status(400).json({
          ok: false,
          message: `Episode needs at least ${MIN_EPISODE_CHARACTERS} characters`,
        })
      }

      if (characterCount > MAX_EPISODE_CHARACTERS) {
        return res.status(400).json({
          ok: false,
          message: `Episode must be ${MAX_EPISODE_CHARACTERS} characters or less`,
        })
      }
    }

    const episodeNumber = await getNextEpisodeNumber(storyId)
const isLocked =
  typeof req.body.is_locked === 'boolean'
    ? req.body.is_locked
    : typeof req.body.isLocked === 'boolean'
      ? req.body.isLocked
      : true

    const unlockMethods = cleanUnlockMethods(req.body.unlock_methods || req.body.unlockMethods)

    const { data: episode, error: episodeError } = await supabase
      .from('episodes')
      .insert({
        story_id: story.id,
        author_id: story.author_id,
        user_id: userId,
        ...(createRequestId ? { create_request_id: createRequestId } : {}),
        title,
        cover_url: coverUrl,
        content,
        author_note: authorNote ?? null,
        youtube_video_id: youtubeVideoId,
        youtube_title: youtubeTitle,
        is_adult: isAdult,
        is_free_published: isFreePublished,
        is_locked: isLocked,
        unlock_methods: unlockMethods,
        status,
        published_at: null,
        episode_number: episodeNumber,
        character_count: characterCount,
        word_count: wordCount,
        page_count: pageCount,
      })
      .select()
      .single()

    if (episodeError) {
      if (episodeError.code === '23505' && createRequestId) {
        const prior = await findCreatedEpisodeByRequestId(storyId, userId, createRequestId)
        if (prior) return await respondWithCreatedEpisode(res, story, prior)
      }
      throw episodeError
    }

    let savedPages = []

    try {
      if (isManga) {
        savedPages = await saveEpisodePages({
          episodeId: episode.id,
          storyId: story.id,
          pages,
        })
      }
    } catch (pageError) {
      await supabase
        .from('episodes')
        .delete()
        .eq('id', episode.id)
        .eq('user_id', userId)

      throw pageError
    }

    const totalEpisodes = await updateStoryEpisodeCount(storyId)
const access = await getStoryEpisodeAccess(storyId)

return res.status(201).json({
  ok: true,
  message: isManga
    ? 'Manga episode created successfully'
    : 'Episode created successfully',
  episode: publicEpisode(
    episode,
    savedPages,
    story.story_type,
    access
  ),
  total_episodes: totalEpisodes,
})
  } catch (error) {
    console.error('CREATE EPISODE ERROR:', error)
    return sendMediaAwareError(res, error, 'Failed to create episode')
  }
}

export async function getStoryEpisodes(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const story = await getOwnedStory({ storyId, userId })

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const { data, error } = await supabase
      .from('episodes')
      .select('*')
      .eq('story_id', storyId)
      .is('deleted_at', null)
      .order('episode_number', { ascending: true })

    if (error) throw error

const access = buildEpisodeAccess(data || [])

return res.status(200).json({
  ok: true,
  story_type: story.story_type || 'novel',
  episodes: (data || []).map((episode) =>
    publicEpisode(
      episode,
      [],
      story.story_type,
      access
    )
  ),
})
  } catch (error) {
    console.error('GET STORY EPISODES ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to fetch episodes',
      error: error.message,
    })
  }
}

export async function getEpisodeById(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId, episodeId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const story = await getOwnedStory({ storyId, userId })

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const episode = await getOwnedEpisode({ storyId, episodeId, userId })

    if (!episode) {
      return res.status(404).json({
        ok: false,
        message: 'Episode not found',
      })
    }

    const pages = story.story_type === 'manga'
  ? await getEpisodePages(episodeId)
  : []

const access = await getStoryEpisodeAccess(storyId)

return res.status(200).json({
  ok: true,
  story_type: story.story_type || 'novel',
  episode: publicEpisode(
    episode,
    pages,
    story.story_type,
    access
  ),
})
  } catch (error) {
    console.error('GET EPISODE BY ID ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to fetch episode',
      error: error.message,
    })
  }
}

export async function updateEpisode(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId, episodeId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const story = await getOwnedStory({ storyId, userId })

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const episode = await getOwnedEpisode({
      storyId,
      episodeId,
      userId,
      includeDeleted: true,
    })

    if (!episode) {
      return res.status(404).json({
        ok: false,
        message: 'Episode not found',
      })
    }

    if (episode.deleted_at) {
      return res.status(409).json({
        ok: false,
        code: 'EPISODE_DELETED',
        message: 'This episode was deleted. Start a new episode instead of overwriting it.',
      })
    }

    const isManga = story.story_type === 'manga'
    const pagesPayload =
      req.body.pages ??
      req.body.episode_pages ??
      req.body.episodePages
    const hasPagesPayload = Array.isArray(pagesPayload)
    const currentPages = isManga
      ? await getEpisodePages(episodeId)
      : []
    const legacyPageUrls = currentPages
      .map((page) => page.image_url)
      .filter(Boolean)
    const pages = isManga
      ? hasPagesPayload
        ? cleanEpisodePages(pagesPayload, legacyPageUrls)
        : currentPages
      : []
    const pageCount = pages.length
    const title = cleanText(req.body.title)
    const content = isManga ? '' : String(req.body.content || '')
    const authorNote = validateAuthorNote(req.body.author_note)

    if (!isManga) {
      validateEpisodeContentMedia(content, episode.content || '')
    }

    const coverUrl = cleanMediaReference(
      req.body.cover_url || req.body.coverUrl,
      {
        field: 'episodes.cover_url',
        currentValue: episode.cover_url,
      }
    )
    const isAdult = Boolean(req.body.is_adult ?? req.body.isAdult)

    const hasYouTubeUrlPayload =
      Object.prototype.hasOwnProperty.call(req.body, 'youtube_url') ||
      Object.prototype.hasOwnProperty.call(req.body, 'youtubeUrl')
    const hasYouTubeTitlePayload =
      Object.prototype.hasOwnProperty.call(req.body, 'youtube_title') ||
      Object.prototype.hasOwnProperty.call(req.body, 'youtubeTitle')

    const youtubeUrl = hasYouTubeUrlPayload
      ? cleanText(req.body.youtube_url ?? req.body.youtubeUrl)
      : ''

    const youtubeVideoId = hasYouTubeUrlPayload
      ? youtubeUrl
        ? extractYouTubeVideoId(youtubeUrl)
        : null
      : episode.youtube_video_id || null

    const youtubeTitle = hasYouTubeTitlePayload
      ? youtubeVideoId
        ? cleanNullableText(req.body.youtube_title ?? req.body.youtubeTitle)
        : null
      : hasYouTubeUrlPayload && !youtubeVideoId
        ? null
        : episode.youtube_title || null

    if (hasYouTubeUrlPayload && youtubeUrl && !youtubeVideoId) {
      return res.status(400).json({
        ok: false,
        message: 'Only valid YouTube video links are supported',
      })
    }

    if (youtubeTitle && youtubeTitle.length > 120) {
      return res.status(400).json({
        ok: false,
        message: 'YouTube title must be 120 characters or less',
      })
    }

  const isFreePublished = cleanBoolean(
  req.body.is_free_published ?? req.body.isFreePublished,
  Boolean(episode.is_free_published)
)

const status = cleanText(req.body.status || episode.status || 'draft')
    const isLocked =
  typeof req.body.is_locked === 'boolean'
    ? req.body.is_locked
    : typeof req.body.isLocked === 'boolean'
      ? req.body.isLocked
      : Boolean(episode.is_locked)
    const unlockMethods = cleanUnlockMethods(
      req.body.unlock_methods ||
      req.body.unlockMethods ||
      episode.unlock_methods
    )
    const plainContent = isManga ? '' : episodeContentToPlainText(content)
    const characterCount = plainContent.length
    const wordCount = calculateEpisodeWordCount(content)

    if (!title) {
      return res.status(400).json({
        ok: false,
        message: 'Episode title is required',
      })
    }

    if (status !== 'draft' && title.length < 2) {
      return res.status(400).json({
        ok: false,
        message: 'Episode title must be at least 2 characters',
      })
    }

    if (!['draft', 'ready', 'published', 'scheduled'].includes(status)) {
      return res.status(400).json({
        ok: false,
        message: 'Invalid episode status',
      })
    }

    if (isManga) {
      if (hasPagesPayload && pagesPayload.length > MAX_MANGA_PAGES) {
        return res.status(400).json({
          ok: false,
          message: `Manga episode must have ${MAX_MANGA_PAGES} pages or less`,
        })
      }

      if (status !== 'draft' && pageCount < MIN_MANGA_PAGES) {
        return res.status(400).json({
          ok: false,
          message: `Manga episode needs at least ${MIN_MANGA_PAGES} pages`,
        })
      }
    } else {
      if (countEpisodeImages(content) > MAX_NOVEL_EPISODE_IMAGES) {
        return res.status(400).json({
          ok: false,
          message: 'Novel episode can contain up to 2 images',
        })
      }

      if (!hasEpisodeReadableContent(content)) {
        return res.status(400).json({
          ok: false,
          message: 'Episode content is required',
        })
      }

      if (status !== 'draft' && characterCount < MIN_EPISODE_CHARACTERS) {
        return res.status(400).json({
          ok: false,
          message: `Episode needs at least ${MIN_EPISODE_CHARACTERS} characters`,
        })
      }

      if (characterCount > MAX_EPISODE_CHARACTERS) {
        return res.status(400).json({
          ok: false,
          message: `Episode must be ${MAX_EPISODE_CHARACTERS} characters or less`,
        })
      }
    }

    let savedPages = currentPages

    if (isManga && hasPagesPayload) {
      savedPages = await saveEpisodePages({
        episodeId,
        storyId,
        pages,
      })
    }

    const updatePayload = {
      title,
      cover_url: coverUrl,
      content,
      ...(authorNote !== undefined ? { author_note: authorNote } : {}),
      youtube_video_id: youtubeVideoId,
      youtube_title: youtubeTitle,
      is_adult: isAdult,
      is_free_published: isFreePublished,
      is_locked: isLocked,
      unlock_methods: unlockMethods,
      status,
      character_count: characterCount,
      word_count: wordCount,
      page_count: pageCount,
      updated_at: new Date().toISOString(),
    }

    const { data: updatedEpisode, error: updateError } = await supabase
      .from('episodes')
      .update(updatePayload)
      .eq('id', episodeId)
      .eq('story_id', storyId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select()
      .maybeSingle()

    if (updateError) throw updateError
    if (!updatedEpisode) {
      return res.status(409).json({
        ok: false,
        code: 'EPISODE_DELETED_OR_CHANGED',
        message: 'This episode is no longer available for saving. Your editor content was not saved.',
      })
    }

    await supabase
  .from('stories')
  .update({
    updated_at: new Date().toISOString(),
  })
  .eq('id', storyId)

const access = await getStoryEpisodeAccess(storyId)

return res.status(200).json({
  ok: true,
  message: isManga
    ? 'Manga episode updated successfully'
    : 'Episode updated successfully',
  episode: publicEpisode(
    updatedEpisode,
    savedPages,
    story.story_type,
    access
  ),
})
  } catch (error) {
    console.error('UPDATE EPISODE ERROR:', error)
    return sendMediaAwareError(res, error, 'Failed to update episode')
  }
}

export async function updateEpisodeStatus(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId, episodeId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const story = await getOwnedStory({ storyId, userId })

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const episode = await getOwnedEpisode({
      storyId,
      episodeId,
      userId,
      includeDeleted: true,
    })

    if (!episode) {
      return res.status(404).json({
        ok: false,
        message: 'Episode not found',
      })
    }

    if (episode.deleted_at) {
      return res.status(409).json({
        ok: false,
        code: 'EPISODE_DELETED',
        message: 'This episode was deleted. Start a new episode instead of overwriting it.',
      })
    }

    const isManga = story.story_type === 'manga'
    const pages = isManga ? await getEpisodePages(episodeId) : []
    const status = cleanText(req.body.status)
    const isFreePublished = cleanBoolean(
  req.body.is_free_published ?? req.body.isFreePublished,
  Boolean(episode.is_free_published)
)

    if (!['published', 'scheduled', 'draft'].includes(status)) {
      return res.status(400).json({
        ok: false,
        message: 'Invalid publish status',
      })
    }

   if (
  ['published', 'scheduled'].includes(status) &&
  cleanStorySettings(story.story_settings).length < 1
) {
  return res.status(400).json({
    ok: false,
    message: 'Choose at least 1 Story Setting',
  })
}

    if (['published', 'scheduled'].includes(status)) {
      if (
        hasThaiCharacters(
          story.title,
          story.description,
          episode.title,
          episode.youtube_title,
          isManga ? '' : episode.content
        )
      ) {
        return res.status(422).json({
          ok: false,
          code: 'THAI_CHARACTERS_FOUND',
          message: 'មិនអាចបោះផ្សាយបានទេ។ មាតិកានេះមានអក្សរភាសាថៃ។ សូមលុប ឬកែអក្សរថៃចេញសិន។',
        })
      }

      if (isManga) {
        if (pages.length < MIN_MANGA_PAGES || pages.length > MAX_MANGA_PAGES) {
          return res.status(400).json({
            ok: false,
            message: `Manga episode needs ${MIN_MANGA_PAGES}-${MAX_MANGA_PAGES} pages before publishing`,
          })
        }
      } else {
        if (countEpisodeImages(episode.content) > MAX_NOVEL_EPISODE_IMAGES) {
          return res.status(400).json({
            ok: false,
            message: 'Novel episode can contain up to 2 images',
          })
        }

        if (Number(episode.character_count || 0) < MIN_EPISODE_CHARACTERS) {
          return res.status(400).json({
            ok: false,
            message: `Episode needs at least ${MIN_EPISODE_CHARACTERS} characters before publishing`,
          })
        }
      }

      const blockedMatches = await findBlockedWordsInContent([
        { label: 'Story Title', value: story.title },
        { label: 'Story Description', value: story.description },
        { label: 'Episode Title', value: episode.title },
        { label: 'YouTube Title', value: episode.youtube_title },
        { label: 'Episode Content', value: isManga ? '' : episode.content },
      ])

      if (blockedMatches.length) {
        return res.status(422).json(blockedWordsWarningPayload(blockedMatches))
      }
    }

    const updatePayload = {
  status,
  is_adult: cleanBoolean(
    req.body.is_adult ?? req.body.isAdult,
    Boolean(episode.is_adult)
  ),
  is_free_published: isFreePublished,
  page_count: isManga ? pages.length : Number(episode.page_count || 0),
  updated_at: new Date().toISOString(),
}

    if (status === 'published') {
  updatePayload.published_at =
  episode.published_at || new Date().toISOString()
  updatePayload.first_published_at = episode.first_published_at || updatePayload.published_at
  updatePayload.scheduled_at = null
}

    if (status === 'scheduled') {
      const scheduledAt = cleanText(req.body.scheduled_at || req.body.scheduledAt)

      if (!scheduledAt) {
        return res.status(400).json({
          ok: false,
          message: 'Schedule date and time are required',
        })
      }

      const scheduleDate = new Date(scheduledAt)

      if (Number.isNaN(scheduleDate.getTime())) {
        return res.status(400).json({
          ok: false,
          message: 'Invalid schedule date and time',
        })
      }

      updatePayload.scheduled_at = scheduleDate.toISOString()
      updatePayload.published_at = episode.published_at || null
    }

    if (status === 'draft') {
      updatePayload.scheduled_at = null
      updatePayload.published_at = episode.published_at || null
    }

    const { data: updatedEpisode, error: updateError } = await supabase
      .from('episodes')
      .update(updatePayload)
      .eq('id', episodeId)
      .eq('story_id', storyId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select()
      .maybeSingle()

    if (updateError) throw updateError
    if (!updatedEpisode) {
      return res.status(409).json({
        ok: false,
        code: 'EPISODE_DELETED_OR_CHANGED',
        message: 'This episode is no longer available for publishing. Your editor content was not published.',
      })
    }

    if (status === 'published') {
  await updateStoryStatusAfterEpisodeChange(storyId)
}

const access = await getStoryEpisodeAccess(storyId)

return res.status(200).json({
  ok: true,
  message:
    status === 'published'
      ? 'Episode published successfully'
      : status === 'scheduled'
        ? 'Episode scheduled successfully'
        : 'Episode saved as draft',
  episode: publicEpisode(
    updatedEpisode,
    pages,
    story.story_type,
    access
  ),
})
  } catch (error) {
    console.error('UPDATE EPISODE STATUS ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to update episode status',
      error: error.message,
    })
  }
}

export async function moveEpisodeToTrash(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId, episodeId } = req.params

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const story = await getOwnedStory({ storyId, userId })

    if (!story) {
      return res.status(404).json({ ok: false, message: 'Story not found' })
    }

    const episode = await getOwnedEpisode({ storyId, episodeId, userId })

    if (!episode) {
      return res.status(404).json({ ok: false, message: 'Episode not found' })
    }

    const now = new Date().toISOString()
    const deleteExpiresAt = addDays(new Date(), AUTHOR_TRASH_DAYS).toISOString()

    const { data: deletedEpisode, error } = await supabase
      .from('episodes')
      .update({
        deleted_at: now,
        delete_expires_at: deleteExpiresAt,
        updated_at: now,
      })
      .eq('id', episodeId)
      .eq('story_id', storyId)
      .eq('user_id', userId)
      .select()
      .single()

    if (error) throw error

    const totalEpisodes = await updateStoryEpisodeCount(storyId)

    return res.status(200).json({
      ok: true,
      message: 'Episode moved to trash',
      episode: publicEpisode(deletedEpisode),
      total_episodes: totalEpisodes,
    })
  } catch (error) {
    console.error('MOVE EPISODE TO TRASH ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to delete episode',
      error: error.message,
    })
  }
}

export async function getStoryTrash(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const authorPage = await getAuthorPageForUser(userId)

    if (!authorPage) {
      return res.status(200).json({
        ok: true,
        stories: [],
      })
    }

    const { data, error } = await supabase
      .from('stories')
      .select('*')
      .eq('author_id', authorPage.id)
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })

    if (error) throw error

    return res.status(200).json({
      ok: true,
      stories: (data || []).map((story) => publicStory(story)),
    })
  } catch (error) {
    console.error('GET STORY TRASH ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to fetch story trash',
      error: error.message,
    })
  }
}

export async function moveStoryToTrash(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const story = await getOwnedStory({ storyId, userId })

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const now = new Date()
    const deletedAt = now.toISOString()
    const deleteExpiresAt = addDays(now, AUTHOR_TRASH_DAYS).toISOString()
    const adminArchiveExpiresAt = addDays(now, AUTHOR_TRASH_DAYS + ADMIN_ARCHIVE_DAYS).toISOString()

    const { data: updatedStory, error: storyError } = await supabase
      .from('stories')
      .update({
        deleted_at: deletedAt,
        delete_expires_at: deleteExpiresAt,
        admin_archive_expires_at: adminArchiveExpiresAt,
        deleted_by_user_id: userId,
        updated_at: deletedAt,
      })
      .eq('id', storyId)
      .eq('user_id', userId)
           .is('deleted_at', null)
      .select()
      .single()

    if (storyError) throw storyError

    invalidateAdvertisementResponseCache('opening')
    invalidateAdvertisementResponseCache('freeUnlock')
    invalidateAdvertisementResponseCache('me')
    invalidateSmartPromotionCatalog()

    const { error: episodeError } = await supabase
      .from('episodes')
      .update({
        deleted_at: deletedAt,
        delete_expires_at: deleteExpiresAt,
        updated_at: deletedAt,
      })
      .eq('story_id', storyId)
      .eq('user_id', userId)
      .is('deleted_at', null)

    if (episodeError) throw episodeError

    return res.status(200).json({
      ok: true,
      message: 'Story moved to Trash. You can restore it within 30 days.',
      story: publicStory(updatedStory),
    })
  } catch (error) {
    console.error('MOVE STORY TO TRASH ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to move story to Trash',
      error: error.message,
    })
  }
}

export async function restoreStoryFromTrash(req, res) {
  try {
    const userId = req.user?.user_id
    const { storyId } = req.params

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const story = await getOwnedStory({ storyId, userId, includeDeleted: true })

    if (!story || !story.deleted_at) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found in Trash',
      })
    }

    if (isRestoreExpired(story.delete_expires_at)) {
      return res.status(403).json({
        ok: false,
        message: 'Restore period expired. This story is now in admin archive.',
      })
    }

    const restoredAt = new Date().toISOString()

    const { data: restoredStory, error: storyError } = await supabase
      .from('stories')
      .update({
        deleted_at: null,
        delete_expires_at: null,
        admin_archive_expires_at: null,
        deleted_by_user_id: null,
        updated_at: restoredAt,
      })
      .eq('id', storyId)
      .eq('user_id', userId)
      .not('deleted_at', 'is', null)
      .select()
      .single()

    if (storyError) throw storyError

    invalidateAdvertisementResponseCache('opening')
    invalidateAdvertisementResponseCache('freeUnlock')
    invalidateAdvertisementResponseCache('me')
    invalidateSmartPromotionCatalog()

    const { error: episodeError } = await supabase
      .from('episodes')
      .update({
        deleted_at: null,
        delete_expires_at: null,
        updated_at: restoredAt,
      })
      .eq('story_id', storyId)
      .eq('user_id', userId)
      // moveStoryToTrash assigns this exact timestamp to episodes deleted with the story.
      // Do NOT restore episodes the author deleted earlier or separately.
      .eq('deleted_at', story.deleted_at)

    if (episodeError) throw episodeError

    await updateStoryEpisodeCount(storyId)

    return res.status(200).json({
      ok: true,
      message: 'Story restored successfully',
      story: publicStory(restoredStory),
    })
  } catch (error) {
    console.error('RESTORE STORY FROM TRASH ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to restore story',
      error: error.message,
    })
  }
}
