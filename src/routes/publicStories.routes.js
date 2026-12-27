import express from 'express'
import { getStoryDistributionPool } from '../controllers/storyDistributionPool.controller.js'
import jwt from 'jsonwebtoken'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { parseEpisodeViewEventId, episodeViewRequestIdentity } from '../services/episodeViewIntegrity.service.js'
import { getLatestPublicEpisodes } from '../controllers/latestEpisodes.controller.js'
import { getActiveDiscoverSpecialPromotion } from '../controllers/discoverSpecialPromotion.controller.js'
import { getActiveDiscoverAuthorStorePromotions } from '../controllers/discoverAuthorStorePromotion.controller.js'
import {
  getPublicStoryRecommendations,
  countQualifiedEpisodeView,
  getPublicEpisodeById,
  getPublicShadowExclusiveStories,
  getPublicShadowExclusiveStoryById,
  getPublicStories,
  getPublicStoryById,
  getPublicStoryEpisodes,
} from '../controllers/publicStories.controller.js'
import { getPublicWeeklyUpdates } from '../controllers/weeklyUpdates.controller.js'
import { getPublicStoryUpdates } from '../controllers/storyUpdates.controller.js'
import { createSpamGuard } from '../middleware/spamGuard.middleware.js'
import { createRateLimit, createRateLimit as rateLimit } from '../middleware/rateLimit.middleware.js'
import { limitGenreReadBudget } from '../middleware/genreReadBudget.middleware.js'
import {
  cachePublicStoriesResponse,
  invalidatePublicStoriesCache,
} from '../services/publicStoriesResponseCache.service.js'
import { cachePublicStoryRecommendations } from '../services/publicStoryRecommendationsCache.service.js'
import { cachePublicStoryDataResponse } from '../services/publicStoryDataCache.service.js'
import { APP_REGISTRY } from '../config/appRegistry.js'
import { getSupabaseClient } from '../config/supabase.js'
import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'
import { traceStoryRecommendationFailures } from '../middleware/storyRecommendationsDiagnostics.middleware.js'
import {
  traceEpisodeView,
  traceReaderEpisodeList,
  traceReaderEpisodeDetail,
} from '../middleware/episodeViewDiagnostics.middleware.js'

const router = express.Router()
router.get('/discover-special-promotion/active', getActiveDiscoverSpecialPromotion)
router.get('/discover-author-store-promotion/active', getActiveDiscoverAuthorStorePromotions)

const publicStoriesListCacheHitLimit = createRateLimit({
  key: 'public-stories-list-cache-hit',
  windowMs: 60 * 1000,
  max: 1500,
  message: 'Too many requests. Please wait before trying again.',
})

const publicEpisodeDetailIpLimit = rateLimit({
  key: 'public-episode-detail-ip',
  windowMs: 60 * 1000,
  max: 120,
  message: 'Too many episode requests. Please try again shortly.',
})

const publicStoriesListReadSpamGuard = createSpamGuard({
  scope: 'reader_read',
  threshold: 300,
  windowSeconds: 60,
})

// Route-level 5xx tracing includes pre-cache failures as well as controller failures.
// This is diagnostics only: no extra requests, response changes, or database writes.
const PUBLIC_STORY_LIST_ERROR_WINDOW_MS = 60 * 1000
const PUBLIC_STORY_LIST_ERROR_MAX_LOGS = 8
let publicStoryListErrorMinute = 0
const publicStoryListErrorSignatures = new Set()

function classifyPublicStoryListFailure(body) {
  const suppliedCode = String(body?.code || '').trim().toUpperCase()
  if (/^[A-Z][A-Z0-9_]{2,63}$/.test(suppliedCode)) return suppliedCode

  const message = [body?.error, body?.message]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .slice(0, 1000)

  const pgCode = message.match(/\b(?:PGRST\d{3}|42P01|42703|42501|57014|53300|22P02|08P01|XX000)\b/i)
  if (pgCode) return pgCode[0].toUpperCase()
  if (/timeout|timed out|canceling statement due to statement timeout/i.test(message)) return 'UPSTREAM_TIMEOUT'
  if (/relation .* does not exist/i.test(message)) return 'DB_RELATION_MISSING'
  if (/column .* does not exist/i.test(message)) return 'DB_COLUMN_MISSING'
  if (/permission denied|row.level security/i.test(message)) return 'DB_PERMISSION_DENIED'
  if (/too many connections|remaining connection slots/i.test(message)) return 'DB_CONNECTION_LIMIT'
  if (/fetch failed|failed to fetch|ECONNRESET|EAI_AGAIN|ENOTFOUND/i.test(message)) return 'UPSTREAM_NETWORK_ERROR'
  return 'PUBLIC_STORIES_HTTP_5XX'
}

function tracePublicStoryListFailures(req, res, next) {
  const startedAt = Date.now()
  let recorded = false

  const recordFailure = (body, responseKind) => {
    if (recorded || Number(res.statusCode || 0) < 500) return
    recorded = true

    const cache = String(res.getHeader('X-Shadow-Public-Stories-Cache') || 'NONE').toUpperCase()
    const cacheState = ['HIT', 'MISS', 'WAIT'].includes(cache) ? cache : 'NONE'
    const stage = cacheState === 'MISS' ? 'origin_pipeline'
      : cacheState === 'WAIT' ? 'inflight_wait'
        : cacheState === 'HIT' ? 'cache_response' : 'before_cache_or_unhandled'
    const sort = String(req.query?.sort || 'latest')
      .trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'latest'
    const errorCode = classifyPublicStoryListFailure(body)
    const status = Number(res.statusCode || 500)

    markRequestDiagnostic({
      feature: 'public_story_list',
      stage,
      cache_state: cacheState,
      sort,
      error_code: errorCode,
      response_status: status,
      response_kind: responseKind,
    })

    // Avoid log storms when several visitors hit the same failure.
    const minute = Math.floor(Date.now() / PUBLIC_STORY_LIST_ERROR_WINDOW_MS)
    if (minute !== publicStoryListErrorMinute) {
      publicStoryListErrorMinute = minute
      publicStoryListErrorSignatures.clear()
    }
    const key = `${sort}|${stage}|${status}|${errorCode}`
    if (publicStoryListErrorSignatures.has(key) ||
        publicStoryListErrorSignatures.size >= PUBLIC_STORY_LIST_ERROR_MAX_LOGS) return

    publicStoryListErrorSignatures.add(key)
    console.warn('PUBLIC_STORIES_LIST_5XX', JSON.stringify({
      sort,
      stage,
      cache_state: cacheState,
      status,
      error_code: errorCode,
      response_kind: responseKind,
      elapsed_ms: Date.now() - startedAt,
    }))
  }

  const originalJson = res.json.bind(res)
  res.json = (body) => {
    recordFailure(body, 'json')
    return originalJson(body)
  }

  // Express may send a non-JSON error if a cache/pre-handler middleware fails.
  const originalEnd = res.end.bind(res)
  res.end = (...args) => {
    recordFailure(null, 'non_json')
    return originalEnd(...args)
  }

  return next()
}

const NEW_ARRIVALS_WINDOW_MS = 60 * 1000
const NEW_ARRIVALS_MAX_BOOKS = 100
const NEW_ARRIVALS_MAX_IDENTITIES = 20000
const newArrivalsReadBudgets = new Map()

function getNewArrivalsReaderIdentity(req) {
  const authorization = String(req.headers.authorization || '')
  const token = authorization.startsWith('Bearer ')
    ? authorization.slice(7)
    : ''

  if (token && process.env.JWT_SECRET) {
    try {
      const reader = jwt.verify(token, process.env.JWT_SECRET)
      if (reader?.type === 'reader' && reader.user_id) {
        return `reader:${reader.user_id}`
      }
    } catch {}
  }

  return `ip:${String(
    req.headers['cf-connecting-ip'] ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown'
  )}`
}

function limitNewArrivalsReadBudget(req, res, next) {
  if (String(req.query.new_arrivals_pagination || '') !== '1') {
    return next()
  }

  const offset = Number(req.query.offset ?? 0)
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(offset + 9)) {
    return res.status(400).json({
      ok: false,
      message: 'Invalid New Arrivals page offset',
    })
  }

  const value = Number(req.query.limit)
  const requested = Number.isFinite(value) && value > 0
    ? Math.max(1, Math.min(9, Math.floor(value)))
    : 9
  const books = requested
  const key = getNewArrivalsReaderIdentity(req)
  const now = Date.now()
  let state = newArrivalsReadBudgets.get(key)

  if (!state || state.resetAt <= now) {
    if (newArrivalsReadBudgets.size >= NEW_ARRIVALS_MAX_IDENTITIES) {
      for (const [identity, record] of newArrivalsReadBudgets) {
        if (record.resetAt <= now) newArrivalsReadBudgets.delete(identity)
      }
      if (newArrivalsReadBudgets.size >= NEW_ARRIVALS_MAX_IDENTITIES) {
        newArrivalsReadBudgets.delete(newArrivalsReadBudgets.keys().next().value)
      }
    }

    state = { used: 0, resetAt: now + NEW_ARRIVALS_WINDOW_MS }
    newArrivalsReadBudgets.set(key, state)
  }

  if (state.used + books > NEW_ARRIVALS_MAX_BOOKS) {
    const retryAfter = Math.max(
      1,
      Math.ceil((state.resetAt - now) / 1000)
    )
    res.setHeader('Retry-After', String(retryAfter))
    res.setHeader('Cache-Control', 'no-store')
    return res.status(429).json({
      ok: false,
      code: 'NEW_ARRIVALS_MINUTE_LIMIT',
      message: 'New Arrivals limit reached. Please try again in one minute.',
      retry_after_seconds: retryAfter,
    })
  }

  state.used += books
  return next()
}

const episodeReadRequests = new Map()
const EPISODE_READ_INFLIGHT_MAX = 250

function coalesceEpisodeRead(req, res, next) {
  const authorization = String(req.headers.authorization || '')
  const token = authorization.startsWith('Bearer ')
    ? authorization.slice(7)
    : ''
  if (!token || !process.env.JWT_SECRET) return next()

  try {
    const viewer = jwt.verify(token, process.env.JWT_SECRET)
    if (viewer?.type !== 'reader' || !viewer?.user_id) return next()
  } catch {
    return next()
  }

  const key = createHash('sha256')
    .update(`${token}\u001f${req.originalUrl}`)
    .digest('hex')
  const existing = episodeReadRequests.get(key)

  if (existing) {
    existing.promise.then((result) => {
      if (res.headersSent || res.writableEnded || res.destroyed) return
      if (!result) return next()
      res.set('Cache-Control', 'private, no-store')
      return res.status(result.status).json(result.body)
    })
    return
  }

  if (episodeReadRequests.size >= EPISODE_READ_INFLIGHT_MAX) return next()

  let resolvePending
  const entry = {
    promise: new Promise((resolve) => { resolvePending = resolve }),
  }
  episodeReadRequests.set(key, entry)
  const originalJson = res.json.bind(res)
  let completed = false

  const finish = (result) => {
    if (completed) return
    completed = true
    if (episodeReadRequests.get(key) === entry) episodeReadRequests.delete(key)
    resolvePending(result)
  }

  res.json = (body) => {
    finish({ status: res.statusCode || 200, body })
    return originalJson(body)
  }

  res.once('close', () => finish(null))
  next()
}

const episodeViewRequests = new Map()
const EPISODE_VIEW_DEDUPE_MS = 20 * 1000
const EPISODE_VIEW_DEDUPE_MAX = 1500

function coalesceEpisodeView(req, res, next) {
  const authorization = String(req.headers.authorization || '')
  const token = authorization.startsWith('Bearer ')
    ? authorization.slice(7)
    : ''
  if (!token || !process.env.JWT_SECRET) return next()

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    if (decoded?.type !== 'reader' || !decoded?.user_id) return next()
  } catch {
    return next()
  }

  const mode = req.body?.mode === 'qualified' ? 'qualified' : 'fast'
  const viewEvent = parseEpisodeViewEventId(req.body)
  if (!viewEvent.ok) return next() // Controller returns a validated 400.
  const key = createHash('sha256')
    .update(episodeViewRequestIdentity({
      token,
      storyId: req.params.storyId,
      episodeId: req.params.episodeId,
      mode,
      eventId: viewEvent.eventId,
    }))
    .digest('hex')
  const now = Date.now()
  const existing = episodeViewRequests.get(key)

  if (existing && (existing.pending || existing.expiresAt > now)) {
    if (!existing.pending) return res.status(200).json(existing.body)
    existing.promise.then((body) => {
      if (res.headersSent || res.writableEnded) return
      if (body) res.status(200).json(body)
      else next()
    })
    return
  }

  if (episodeViewRequests.size >= EPISODE_VIEW_DEDUPE_MAX) {
    for (const [entryKey, entry] of episodeViewRequests) {
      if (!entry.pending && entry.expiresAt <= now) episodeViewRequests.delete(entryKey)
    }
    if (episodeViewRequests.size >= EPISODE_VIEW_DEDUPE_MAX) {
      const oldest = [...episodeViewRequests].find(([, entry]) => !entry.pending)
      if (oldest) episodeViewRequests.delete(oldest[0])
    }
  }

  if (episodeViewRequests.size >= EPISODE_VIEW_DEDUPE_MAX) return next()

  let finish
  const entry = {
    pending: true,
    expiresAt: 0,
    body: null,
    promise: new Promise((resolve) => { finish = resolve }),
  }
  episodeViewRequests.set(key, entry)
  const originalJson = res.json.bind(res)

  res.json = (body) => {
    const success = res.statusCode >= 200 && res.statusCode < 300 && body?.ok !== false
    if (episodeViewRequests.get(key) === entry) {
      if (success) {
        entry.pending = false
        entry.body = body
        entry.expiresAt = Date.now() + EPISODE_VIEW_DEDUPE_MS
      } else {
        episodeViewRequests.delete(key)
      }
    }
    finish(success ? body : null)
    return originalJson(body)
  }

  res.once('close', () => {
    if (entry.pending && episodeViewRequests.get(key) === entry) {
      episodeViewRequests.delete(key)
      finish(null)
    }
  })

  next()
}

function invalidatePublicStoriesAfterCountedView(req, res, next) {
  const originalJson = res.json.bind(res)

  res.json = (body) => {
    if (
      res.statusCode >= 200 &&
      res.statusCode < 300 &&
      body?.ok !== false &&
      body?.view?.counted === true
    ) {
      invalidatePublicStoriesCache({ viewSensitiveOnly: true })
    }

    return originalJson(body)
  }

  next()
}

let publicAppsReadPending = null

async function readPublicAppsSettings(client) {
  if (publicAppsReadPending) {
    return publicAppsReadPending
  }

  const pending = Promise.resolve().then(() =>
    client
      .from('app_settings')
      .select('app_key,name,profile_url,hidden,disabled')
      .in('app_key', APP_REGISTRY.map(({ appKey }) => appKey))
  )

  publicAppsReadPending = pending

  try {
    return await pending
  } finally {
    if (publicAppsReadPending === pending) {
      publicAppsReadPending = null
    }
  }
}

router.get('/apps', async (req, res) => {
  try {
    const client = getSupabaseClient()
    if (!client) {
      return res.status(503).json({ ok: false, message: 'App settings unavailable' })
    }

    const { data, error } =
      await readPublicAppsSettings(client)

    if (error) throw error

    const stored = new Map((data || []).map((item) => [item.app_key, item]))
    const apps = APP_REGISTRY.map((definition) => {
      const row = stored.get(definition.appKey)
      return {
        appKey: definition.appKey,
        name: row?.name || definition.name,
        profile: row?.profile_url || definition.profile || null,
        hidden: row?.hidden ?? definition.hidden,
        disabled: row?.disabled ?? definition.disabled,
      }
    })

    res.set('Cache-Control', 'public, max-age=30, must-revalidate')
    return res.json({ ok: true, apps })
  } catch (error) {
    console.error('PUBLIC APPS ERROR:', error)
    return res.status(503).json({ ok: false, message: 'App settings unavailable' })
  }
})

router.get(
  '/stories',
  tracePublicStoryListFailures,
  compressEpisodeJsonResponse,
  publicStoriesListCacheHitLimit,
  limitNewArrivalsReadBudget,
  cachePublicStoriesResponse,
  limitGenreReadBudget,
  publicStoriesListReadSpamGuard,
  getPublicStories
)
router.get(
  '/stories/distribution-pool',
  tracePublicStoryListFailures,
  compressEpisodeJsonResponse,
  createRateLimit({
    key: 'story-distribution-pool',
    windowMs: 60 * 1000,
    max: 60,
    message: 'Too many distribution requests. Please try again shortly.',
  }),
  getStoryDistributionPool
)
router.get('/weekly-updates', compressEpisodeJsonResponse, getPublicWeeklyUpdates)
router.get('/story-updates', compressEpisodeJsonResponse, getPublicStoryUpdates)
router.get('/shadow-exclusive/stories', compressEpisodeJsonResponse, getPublicShadowExclusiveStories)
router.get('/shadow-exclusive/stories/:storyId', getPublicShadowExclusiveStoryById)

router.get(
  '/stories/:storyId/recommendations',
  traceStoryRecommendationFailures,
  compressEpisodeJsonResponse,
  cachePublicStoryRecommendations,
  getPublicStoryRecommendations
)

router.get(
  '/stories/:storyId',
  compressEpisodeJsonResponse,
  cachePublicStoryDataResponse('detail'),
  getPublicStoryById
)

function compressEpisodeJsonResponse(req, res, next) {
  if (req.method !== 'GET') return next()

  res.vary('Accept-Encoding')

  const acceptsGzip = String(req.headers['accept-encoding'] || '')
    .split(',')
    .some((option) => {
      const [encoding, ...attributes] = option.trim().split(';')

      if (encoding.trim().toLowerCase() !== 'gzip') return false

      const quality = attributes.find((attribute) =>
        /^q\s*=/i.test(attribute.trim())
      )

      if (!quality) return true

      const value = Number(quality.split('=')[1])
      return Number.isFinite(value) && value > 0
    })

  if (!acceptsGzip) return next()

  const originalSend = res.send

  res.send = function compressedEpisodeJsonSend(body) {
    if (
      res.headersSent ||
      res.statusCode !== 200 ||
      typeof body !== 'string' ||
      res.getHeader('Content-Encoding') ||
      !String(res.getHeader('Content-Type') || '')
        .toLowerCase()
        .includes('application/json')
    ) {
      return originalSend.call(this, body)
    }

    const rawBytes = Buffer.byteLength(body)

    if (
      rawBytes < 1024 ||
      rawBytes > 2 * 1024 * 1024
    ) {
      return originalSend.call(this, body)
    }

    try {
      const compressed = gzipSync(Buffer.from(body), {
        level: 1,
      })

      if (compressed.length + 64 >= rawBytes) {
        return originalSend.call(this, body)
      }

      res.setHeader('Content-Encoding', 'gzip')
      res.removeHeader('Content-Length')

      return originalSend.call(this, compressed)
    } catch {
      return originalSend.call(this, body)
    }
  }

  return next()
}

router.use(
  '/stories/:storyId/episodes',
  compressEpisodeJsonResponse
)

router.get(
  '/stories/:storyId/episodes',
  traceReaderEpisodeList,
  personalizeStoryEpisodeList,
  cachePublicStoryDataResponse('episodes'),
  getPublicStoryEpisodes
)
function personalizeStoryEpisodeList(req, res, next) {
  const authorization = String(req.headers.authorization || '')
  const token = authorization.startsWith('Bearer ')
    ? authorization.slice(7)
    : ''
  if (!token || !process.env.JWT_SECRET) return next()

  let viewer
  try {
    viewer = jwt.verify(token, process.env.JWT_SECRET)
  } catch {
    return next()
  }
  if (viewer?.type !== 'reader' || !viewer.user_id) return next()

  res.setHeader('Cache-Control', 'private, no-store')
  const originalJson = res.json.bind(res)
  res.json = async (body) => {
    if (
      res.statusCode !== 200 ||
      body?.ok === false ||
      !Array.isArray(body?.episodes) ||
      !body.episodes.some((episode) => episode.is_locked)
    ) {
      return originalJson(body)
    }

    try {
      const activeUnlocks = new Map()
      const batchSize = 1000
      const now = Date.now()

      for (let offset = 0; ; offset += batchSize) {
        const { data, error } = await getSupabaseClient()
          .from('episode_unlocks')
          .select('episode_id, unlock_type, access_type, expires_at')
          .eq('user_id', viewer.user_id)
          .eq('story_id', req.params.storyId)
          .eq('unlock_status', 'active')
          .or(`expires_at.is.null,expires_at.gt.${new Date(now).toISOString()}`)
          .order('episode_id', { ascending: true })
          .range(offset, offset + batchSize - 1)

        if (error) throw error

        for (const grant of data || []) {
          const unlockType = String(grant.unlock_type || '').toLowerCase()
          const accessType = String(grant.access_type || '').toLowerCase()
          const permanent = accessType === 'permanent' ||
            ['diamond', 'voucher', 'story_card', 'free_item'].includes(unlockType)
          const expiresAt = grant.expires_at ? Date.parse(grant.expires_at) : null
          const active = grant.expires_at
            ? Number.isFinite(expiresAt) && expiresAt > now
            : permanent

          if (active) activeUnlocks.set(String(grant.episode_id), grant)
        }

        if ((data || []).length < batchSize) break
      }

      return originalJson({
        ...body,
        episodes: body.episodes.map((episode) => {
          const grant = activeUnlocks.get(String(episode.id))
          return {
            ...episode,
            is_locked: Boolean(episode.is_locked && !grant),
            is_unlocked: Boolean(!episode.is_locked || grant),
            unlock_type: grant?.unlock_type || null,
            unlock_expires_at: grant?.expires_at || null,
          }
        }),
      })
    } catch (error) {
      console.error('PERSONALIZE EPISODE UNLOCK LIST ERROR:', error)
      return res.status(503).json({
        ok: false,
        message: 'Failed to check episode unlock access',
      })
    }
  }
  return next()
}

router.get(
  '/stories/:storyId/episodes/:episodeId',
  publicEpisodeDetailIpLimit,
  traceReaderEpisodeDetail,
  coalesceEpisodeRead,
  getPublicEpisodeById
)
router.post(
  '/stories/:storyId/episodes/:episodeId/view',
  traceEpisodeView,
  coalesceEpisodeView,
  invalidatePublicStoriesAfterCountedView,
  countQualifiedEpisodeView
)
router.get('/latest-episodes', getLatestPublicEpisodes)

export default router
