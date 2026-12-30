import { supabase } from '../config/supabase.js'
import { readSmartAdCandidatePage, readSmartAdCatalogByIds, enrichSmartAdCandidates, STORY_SELECT } from './smartAdCatalog.service.js'
import { SMART_AD_POLICY, clampSmartAdCapacity } from './smartAdEligibility.service.js'
import {
  normalizeStoryLanguage,
  filterAutoAdStoriesByLanguage,
} from './ads/storyLanguageFilter.service.js'

const PAGE = 100
const MAX_SCAN = 12000
const CATALOG_TTL_MS = 2 * 60000
const catalogPageCache = new Map()
const inFlightPages = new Map()
const STORY_LANGUAGE_LABELS = Object.freeze({
  km: 'Khmer',
  en: 'English',
  zh: 'Chinese',
  ko: 'Korean',
  ja: 'Japanese',
})
let refreshPromise = null
let localEpoch = 0
let stateCache = new WeakMap()
let stateInflight = new WeakMap()
const STATE_TTL_MS = 3000

function verify(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.message}`)
  return result.data || []
}

function scoreCandidate(record, existing = false) {
  const views = Math.max(0, Number(record.total_views) || 0)
  const freshness = record.fresh_30_days ? 30 : 0
  return 100 / (1 + Math.log1p(views)) + freshness + (existing ? 4 : 0)
}

async function readPoolEntries(db) {
  const rows = []
  for (let start = 0; start < SMART_AD_POLICY.maxCapacity; start += PAGE) {
    const chunk = verify(await db.from('smart_ad_active_pool')
      .select('story_id,priority_score,story_kind').order('priority_score', { ascending: false })
      .order('story_id', { ascending: true }).range(start, start + PAGE - 1), 'Smart Ad pool read')
    rows.push(...chunk)
    if (chunk.length < PAGE) break
  }
  return rows
}

async function readSmartAdPoolStateOnce(db) {
  const cached = stateCache.get(db)
  if (cached && cached.expiresAt > Date.now()) return cached.value
  if (stateInflight.has(db)) return stateInflight.get(db)
  const epoch = localEpoch
  const pending = stateInflight
  const request = (async () => {
    const state = verify(await db.from('smart_ad_engine_state')
      .select('id,capacity,catalog_version,last_daily_check_at,last_weekly_refresh_at')
      .eq('id', 1).limit(1), 'Smart Ad state read')[0]
    if (!state) throw new Error('Smart Ad SQL setup is not installed')
    if (epoch !== localEpoch) return null
    stateCache.set(db, { value: state, expiresAt: Date.now() + STATE_TTL_MS })
    return state
  })().finally(() => {
    if (pending.get(db) === request) pending.delete(db)
  })
  pending.set(db, request)
  return request
}

export async function readSmartAdPoolState({ db = supabase } = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const epoch = localEpoch
    const state = await readSmartAdPoolStateOnce(db)
    if (state && epoch === localEpoch) return state
  }
  throw new Error('Smart Ad state changed during read')
}

export function invalidateSmartAdLocalCatalog() {
  localEpoch += 1
  catalogPageCache.clear()
  inFlightPages.clear()
  stateCache = new WeakMap()
  stateInflight = new WeakMap()
}

export async function refreshSmartAdPool({
  db = supabase, now = Date.now(), weekly = false, scanLimit = MAX_SCAN,
} = {}) {
  if (refreshPromise) return refreshPromise
  const execute = async () => {
    const state = await readSmartAdPoolState({ db })
    const existing = await readPoolEntries(db)
    const activeIds = existing.map((row) => String(row.story_id))
    const recordsById = new Map()
    for (let index = 0; index < activeIds.length; index += PAGE) {
      const records = await readSmartAdCatalogByIds(activeIds.slice(index, index + PAGE), { db, now, includeMedia: false })
      for (const record of records) recordsById.set(record.story_id, record)
    }
    const verifiedOld = new Set(recordsById.keys())
    const boundedScan = Math.max(PAGE, Math.min(MAX_SCAN, Math.floor(Number(scanLimit) || MAX_SCAN)))
    const fullPool = !weekly && clampSmartAdCapacity(state.capacity) === SMART_AD_POLICY.maxCapacity && verifiedOld.size >= SMART_AD_POLICY.maxCapacity
    for (let offset = 0; !fullPool && offset < boundedScan; offset += PAGE) {
      const page = await readSmartAdCandidatePage({ offset, limit: PAGE, db, now })
      for (const record of page.records) {
        if (!recordsById.has(record.story_id)) recordsById.set(record.story_id, record)
      }
      if (page.next_offset === null) break
    }
    const choices = [...recordsById.values()]
    choices.sort((a, b) => scoreCandidate(b, verifiedOld.has(b.story_id))
      - scoreCandidate(a, verifiedOld.has(a.story_id)) || a.story_id.localeCompare(b.story_id))
    const oldCapacity = clampSmartAdCapacity(state.capacity)
    const capacity = choices.length > oldCapacity && oldCapacity < SMART_AD_POLICY.maxCapacity
      ? clampSmartAdCapacity(Math.min(choices.length, oldCapacity + SMART_AD_POLICY.expansionStep))
      : oldCapacity
    const selected = weekly
      ? choices.slice(0, capacity)
      : [
        ...choices.filter((item) => verifiedOld.has(item.story_id)).slice(0, capacity),
        ...choices.filter((item) => !verifiedOld.has(item.story_id)),
      ].slice(0, capacity)
    const payload = selected.map((record) => ({
      story_id: record.story_id,
      story_kind: record.story_kind,
      priority_score: scoreCandidate(record, verifiedOld.has(record.story_id)),
    }))
    const result = await db.rpc('smart_ad_pool_reconcile_v1', {
      p_records: payload, p_capacity: capacity, p_weekly: Boolean(weekly),
    })
    verify(result, 'Smart Ad pool reconciliation')
    invalidateSmartAdLocalCatalog()
    return { ok: true, scanned: recordsById.size, active: selected.length, capacity,
      next_weekly_due_at: new Date(now + SMART_AD_POLICY.weeklyRefreshMs).toISOString() }
  }
  const promise = execute().finally(() => { if (refreshPromise === promise) refreshPromise = null })
  refreshPromise = promise
  return promise
}

export async function readSmartAdActiveCatalogPage(options = {}) {
  const db = options.db ?? supabase
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const epoch = localEpoch
    const result = await readSmartAdActiveCatalogPageOnce(options, epoch)
    const currentVersion = stateCache.get(db)?.value?.catalog_version
    if (result && epoch === localEpoch &&
        String(result.catalog_version) === String(currentVersion)) return result
  }
  throw new Error('Smart Ad catalog changed during read')
}

async function readSmartAdActiveCatalogPageOnce({
  cursor = 0, limit = 50, storyLanguage = 'km', db = supabase, now = Date.now(), includeMedia = true,
} = {}, epoch) {
  const language = normalizeStoryLanguage(storyLanguage)
  if (!language) throw new TypeError('Invalid Story Language')
  const offset = Math.max(0, Math.floor(Number(cursor) || 0))
  const take = Math.max(1, Math.min(PAGE, Math.floor(Number(limit) || 50)))
  const state = await readSmartAdPoolState({ db })
  if (epoch !== localEpoch) return null
  const key = `${epoch}:${state.catalog_version}:${language}:${offset}:${take}:${includeMedia ? 'full' : 'lite'}`
  const cached = catalogPageCache.get(key)

  if (cached) {
    catalogPageCache.delete(key)

    if (cached.expiresAt > Date.now()) {
      catalogPageCache.set(key, cached)
      return cached.value
    }
  }

  if (inFlightPages.has(key)) {
    return inFlightPages.get(key)
  }
  const promise = (async () => {
    const rows = verify(await db.from('smart_ad_active_pool')
      .select(`story_id,stories!inner(${STORY_SELECT})`)
      .ilike('stories.story_language', STORY_LANGUAGE_LABELS[language])
      .order('priority_score', { ascending: false })
      .order('story_id', { ascending: true })
      .range(offset, offset + take - 1), 'Smart Ad language catalog IDs')
    const sourceStories = rows.map(row => row.stories)
if (sourceStories.some((story, index) => !story || String(story.id) !== String(rows[index].story_id))) {
  throw new Error('Invalid Smart Ad catalog relationship')
}
const eligible = await enrichSmartAdCandidates(sourceStories, { db, now, includeMedia })
    const stories = filterAutoAdStoriesByLanguage(eligible, language)
    const result = {
      ok: true, stories: stories.map((story) => ({
        ...story, eligibility_version: Number(state.catalog_version),
      })), catalog_version: state.catalog_version,
      next_cursor: rows.length === take ? String(offset + take) : null,
    }
    if (epoch !== localEpoch || String(stateCache.get(db)?.value?.catalog_version) !== String(state.catalog_version)) return null
    const cacheNow = Date.now()

    for (const [cacheKey, entry] of catalogPageCache) {
      if (entry.expiresAt <= cacheNow) {
        catalogPageCache.delete(cacheKey)
      }
    }

    catalogPageCache.delete(key)

    while (catalogPageCache.size >= 24) {
      catalogPageCache.delete(
        catalogPageCache.keys().next().value
      )
    }

    catalogPageCache.set(key, {
      value: result,
      expiresAt: cacheNow + CATALOG_TTL_MS,
    })
    return result
  })().finally(() => {
    if (inFlightPages.get(key) === promise) inFlightPages.delete(key)
  })
  inFlightPages.set(key, promise)
  return promise
}

export async function removeSmartAdStories(storyIds, { db = supabase } = {}) {
  const ids = [...new Set((Array.isArray(storyIds) ? storyIds : []).filter(Boolean).map(String))]
  if (!ids.length || ids.length > PAGE) throw new RangeError('Supply 1–100 story IDs')
  const result = await db.rpc('smart_ad_pool_remove_v1', { p_story_ids: ids })
  verify(result, 'Smart Ad immediate removal')
  invalidateSmartAdLocalCatalog()
  return { ok: true, removed_ids: ids }
}
