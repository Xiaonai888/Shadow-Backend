import { supabase } from '../config/supabase.js'
import { recordReaderBoostInterest } from '../services/boostAnalyticsTracking.service.js'
import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'
import {
  getReaderAgeAccess,
  isStoryVisibleToReader,
} from '../services/storyAgeAccess.service.js'

const EPISODE_COUNT_CACHE_MS = 2 * 60 * 1000
const EPISODE_COUNT_CACHE_LIMIT = 256
const PROGRESS_TARGET_CACHE_MS = 2 * 60 * 1000
const PROGRESS_TARGET_CACHE_LIMIT = 1000
const episodeCountCache = new Map()
const episodeCountPending = new Map()
const progressTargetCache = new Map()
const progressTargetPending = new Map()
let embeddedStoryJoinAvailable = true

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || '').trim()
  )
}

function clampPercent(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.min(100, Math.max(0, Math.round(number)))
}

function progressTargetKey(storyId, episodeId) {
  return `${storyId}:${episodeId}`
}

function writeProgressTargetCache(key, value) {
  if (progressTargetCache.size >= PROGRESS_TARGET_CACHE_LIMIT) {
    progressTargetCache.delete(progressTargetCache.keys().next().value)
  }

  progressTargetCache.set(key, {
    ...value,
    expiresAt: Date.now() + PROGRESS_TARGET_CACHE_MS,
  })
}

async function loadProgressTarget(storyId, episodeId) {
  const key = progressTargetKey(storyId, episodeId)
  const cached = progressTargetCache.get(key)

  if (cached && cached.expiresAt > Date.now()) {
    return {
      story: cached.story,
      episode: cached.episode,
      validationPath: cached.validationPath,
      cacheHit: true,
    }
  }

  if (cached) {
    progressTargetCache.delete(key)
  }

  if (progressTargetPending.has(key)) {
    return progressTargetPending.get(key)
  }

  const pending = (async () => {
    let story = null
    let episode = null
    let useSeparateQueries = !embeddedStoryJoinAvailable

    if (!useSeparateQueries) {
      const { data, error } = await supabase
        .from('episodes')
        .select('id, story_id, episode_number, story:stories!inner(id, total_episodes, is_adult, status, deleted_at)')
        .eq('id', episodeId)
        .eq('story_id', storyId)
        .eq('status', 'published')
        .is('deleted_at', null)
        .eq('story.status', 'published')
        .is('story.deleted_at', null)
        .maybeSingle()

      if (error) {
        if (error.code !== 'PGRST200' && error.code !== 'PGRST201') {
          throw error
        }
        embeddedStoryJoinAvailable = false
        useSeparateQueries = true
      } else if (data) {
        episode = data
        story = Array.isArray(data.story) ? data.story[0] : data.story
        if (!story || story.status !== 'published' || story.deleted_at) {
          story = null
        }
      }
    }

    if (useSeparateQueries) {
      const [storyResult, episodeResult] = await Promise.all([
        supabase
          .from('stories')
          .select('id, total_episodes, is_adult')
          .eq('id', storyId)
          .eq('status', 'published')
          .is('deleted_at', null)
          .maybeSingle(),
        supabase
          .from('episodes')
          .select('id, story_id, episode_number')
          .eq('id', episodeId)
          .eq('story_id', storyId)
          .eq('status', 'published')
          .is('deleted_at', null)
          .maybeSingle(),
      ])

      if (storyResult.error) throw storyResult.error
      if (episodeResult.error) throw episodeResult.error
      story = storyResult.data
      episode = episodeResult.data
    }

    const result = {
      story,
      episode,
      validationPath: useSeparateQueries
        ? 'separate_queries'
        : 'embedded_join',
      cacheHit: false,
    }

    if (story && episode) {
      writeProgressTargetCache(key, result)
    }

    return result
  })()

  progressTargetPending.set(key, pending)

  try {
    return await pending
  } finally {
    if (progressTargetPending.get(key) === pending) {
      progressTargetPending.delete(key)
    }
  }
}

async function publishedEpisodeCount(storyId) {
  const now = Date.now()
  const cached = episodeCountCache.get(storyId)
  if (cached && cached.expiresAt > now) return cached.count
  if (cached) episodeCountCache.delete(storyId)

  if (episodeCountPending.has(storyId)) {
    return episodeCountPending.get(storyId)
  }

  const pending = (async () => {
    const { count, error } = await supabase
      .from('episodes')
      .select('id', { count: 'exact', head: true })
      .eq('story_id', storyId)
      .eq('status', 'published')
      .is('deleted_at', null)

    if (error) throw error

    const safeCount = Math.max(0, Number(count || 0))
    if (episodeCountCache.size >= EPISODE_COUNT_CACHE_LIMIT) {
      episodeCountCache.delete(episodeCountCache.keys().next().value)
    }
    episodeCountCache.set(storyId, {
      count: safeCount,
      expiresAt: Date.now() + EPISODE_COUNT_CACHE_MS,
    })
    return safeCount
  })()

  episodeCountPending.set(storyId, pending)
  try {
    return await pending
  } finally {
    if (episodeCountPending.get(storyId) === pending) {
      episodeCountPending.delete(storyId)
    }
  }
}

function reportReadingProgressFailure(operation, stage, error) {
  const code = String(error?.code || error?.name || 'UNKNOWN').slice(0, 60)
  markRequestDiagnostic({
    feature: `reading_progress_${operation}`,
    stage,
    progress_stage: stage,
    handler: operation === 'get' ? 'getReadingProgress' : 'saveReadingProgress',
    error_code: code,
    error_source: error?.code ? 'supabase' : 'backend',
  })
  console.error(`READING_PROGRESS_${operation.toUpperCase()}_FAILED`, {
    stage,
    code,
    message: String(error?.message || 'Unknown failure').slice(0, 240),
    details: String(error?.details || '').slice(0, 160),
    hint: String(error?.hint || '').slice(0, 160),
  })
}

export async function getReadingProgress(req, res) {
  let stage = 'initializing'

  try {
    const userId = String(req.user?.user_id || '').trim()
    const parsedLimit = Number(req.query.limit || 12)
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(30, Math.max(1, Math.floor(parsedLimit)))
      : 12

    stage = 'load_progress_rpc'

    markRequestDiagnostic({
      feature: 'reading_progress_get',
      progress_stage: stage,
      progress_lookup: 'shared_sql_rpc',
    })

    const { data, error } = await supabase.rpc(
      'shadow_reading_progress_list_v1',
      {
        p_user_id: userId,
        p_limit: limit,
      }
    )

    if (error) throw error

    if (!Array.isArray(data)) {
      throw new Error('Invalid reading progress response')
    }

    if (!data.length) {
      return res.json({ ok: true, items: [] })
    }

    stage = 'check_age_access'

    const ageAccess = data.some((row) => row.story?.is_adult)
      ? await getReaderAgeAccess(req)
      : null

    stage = 'format_progress'

    const items = data
      .filter((row) =>
        row.story &&
        row.episode &&
        String(row.episode.story_id) === String(row.story_id) &&
        isStoryVisibleToReader(row.story, ageAccess)
      )
      .map((row) => ({
        ...row,
        total_episodes: Math.max(
          1,
          Number(row.story.total_episodes || row.total_episodes || 1)
        ),
      }))

    return res.json({ ok: true, items })
  } catch (error) {
    reportReadingProgressFailure('get', stage, error)

    return res.status(500).json({
      ok: false,
      code: 'READING_PROGRESS_LOAD_FAILED',
      message: 'Failed to load reading progress',
    })
  }
}

export async function saveReadingProgress(req, res) {
  let stage = 'initializing'
  try {
    const userId = String(req.user?.user_id || '').trim()
    const storyId = String(req.body?.story_id || '').trim()
    const episodeId = String(req.body?.episode_id || '').trim()
    const readingPercent = clampPercent(req.body?.reading_percent)
    const progressSource = String(
      req.headers['x-shadow-reading-progress-source'] ||
      req.body?.progress_source ||
      'unknown'
    ).trim().toLowerCase().slice(0, 40)

    markRequestDiagnostic({
      feature: 'reading_progress_save',
      progress_source: progressSource,
      reading_percent: readingPercent,
    })

    if (!isUuid(storyId) || !isUuid(episodeId)) {
      markRequestDiagnostic({
        feature: 'reading_progress_save',
        stage: 'validate_ids',
        progress_stage: 'validate_ids',
        handler: 'saveReadingProgress',
        error_code: 'READING_PROGRESS_INVALID_IDS',
        save_result: 'invalid_ids',
      })

      return res.status(400).json({
        ok: false,
        code: 'READING_PROGRESS_INVALID_IDS',
        message: 'Valid story_id and episode_id are required',
      })
    }

    stage = 'validate_story_and_episode'
    const target = await loadProgressTarget(storyId, episodeId)
    const story = target.story
    const episode = target.episode

    markRequestDiagnostic({
      validation_path: target.validationPath,
      validation_cache: target.cacheHit ? 'hit' : 'miss',
      embedded_join_available: embeddedStoryJoinAvailable,
    })

    if (!story || !episode) {
      const reason = target.validationPath === 'embedded_join' && !episode
        ? 'published_story_episode_pair_unavailable'
        : !story && !episode
          ? 'story_and_episode_unavailable'
          : !story
            ? 'story_unavailable'
            : 'episode_unavailable'

      markRequestDiagnostic({
        feature: 'reading_progress_save',
        stage,
        progress_stage: stage,
        handler: 'saveReadingProgress',
        error_code: 'READING_PROGRESS_TARGET_NOT_FOUND',
        save_result: 'story_or_episode_not_found',
        target_reason: reason,
        story_found: Boolean(story),
        episode_found: Boolean(episode),
      })

      return res.status(404).json({
        ok: false,
        code: 'READING_PROGRESS_TARGET_NOT_FOUND',
        message: 'Story or episode was not found',
      })
    }

    stage = 'check_age_access'
    if (
      story.is_adult &&
      !isStoryVisibleToReader(
        story,
        await getReaderAgeAccess(req)
      )
    ) {
      markRequestDiagnostic({
        feature: 'reading_progress_save',
        stage,
        progress_stage: stage,
        handler: 'saveReadingProgress',
        error_code: 'READING_PROGRESS_TARGET_NOT_FOUND',
        save_result: 'age_access_restricted',
        target_reason: 'age_access_restricted',
      })

      return res.status(404).json({
        ok: false,
        code: 'READING_PROGRESS_TARGET_NOT_FOUND',
        message: 'Story or episode was not found',
      })
    }

    stage = 'count_published_episodes'
    const count = await publishedEpisodeCount(storyId)
    const now = new Date().toISOString()
    const totalEpisodes = Math.max(
      1,
      Number(count || story.total_episodes || 1)
    )

    stage = 'save_progress_upsert'
    const { data, error } = await supabase
      .from('reading_progress')
      .upsert(
        {
          user_id: userId,
          story_id: storyId,
          episode_id: episodeId,
          episode_number: Math.max(1, Number(episode.episode_number || 1)),
          total_episodes: totalEpisodes,
          reading_percent: readingPercent,
          last_read_at: now,
          updated_at: now,
        },
        {
          onConflict: 'user_id,story_id',
        }
      )
      .select(
        'id, story_id, episode_id, episode_number, total_episodes, reading_percent, last_read_at'
      )
      .single()

    if (error) throw error

    if (userId && readingPercent > 0) {
      const dayKh = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
      void recordReaderBoostInterest({
        readerId: userId,
        eventType: 'read',
        sourceId: `story:${storyId}`,
        actionId: `${episodeId}:${dayKh}`,
      }).catch((trackingError) => {
        console.error('BOOST_READING_INTEREST_ERROR', {
          code: trackingError?.code || trackingError?.name || 'unknown',
          message: String(trackingError?.message || '').slice(0, 200),
        })
      })
    }

    return res.json({
      ok: true,
      progress: data,
    })
  } catch (error) {
    reportReadingProgressFailure('save', stage, error)
    return res.status(500).json({
      ok: false,
      code: 'READING_PROGRESS_SAVE_FAILED',
      message: 'Failed to save reading progress',
    })
  }
}
