import { supabase } from '../config/supabase.js'
import { readLifecycleStates } from './storyDistributionLifecycleRead.service.js'
import { registerRuntimeInspectable } from './runtimeMemoryInspector.service.js'
import {
  createDistributionPoolCache, mergeDistinct, DISTRIBUTION_TYPES, DISTRIBUTION_POLICY,
} from './storyDistributionPoolCore.service.js'

const FIELDS = 'id,title,cover_url,landscape_thumbnail_url,main_genre,tags,story_type,story_language,story_status,total_episodes,total_views,total_likes,is_adult,created_at,updated_at'
const DAY = 86400000
const MIN_DISTRIBUTION_EPISODES = 5
const MAX_INACTIVE_DAYS = 30

function query(language, type, fields) {
  const activeSince = new Date(
    Date.now() - MAX_INACTIVE_DAYS * DAY
  ).toISOString()

  return supabase
    .from('shadow_reader_visible_stories_v1')
    .select(fields)
    .eq('status', 'published')
    .is('deleted_at', null)
    .or('is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false')
    .or('ranking_visibility_status.is.null,ranking_visibility_status.eq.visible')
    .eq('story_language', language)
    .eq('story_type', type)
    .gte('total_episodes', MIN_DISTRIBUTION_EPISODES)
    .or(
      `story_status.eq.completed,updated_at.gte.${activeSince}`
    )
}
async function readRows(request) {
  const { data, error } = await request
  if (error) throw error
  return Array.isArray(data) ? data : []
}

async function loadBase({ language, type, limit, now }) {
  // Reserve space for proven, recently updated, and overlooked stories.
  // Read IDs only. Recent publications get separate slots on every metadata refresh.
  const groupSize = Math.ceil(limit / 2)
  const explorationOffset = (Math.floor(now / (7 * DAY)) % 4) * Math.ceil(limit / 4)
  const [popular, active, overlooked] = await Promise.all([
    readRows(query(language, type, 'id')
      .order('total_views', { ascending: false, nullsFirst: false })
      .order('id').limit(groupSize)),
    readRows(query(language, type, 'id')
      .order('updated_at', { ascending: false, nullsFirst: false })
      .order('id').limit(groupSize)),
    readRows(query(language, type, 'id')
      .order('total_views', { ascending: true, nullsFirst: false })
      .order('id').range(explorationOffset, explorationOffset + groupSize - 1)),
  ])
  return mergeDistinct([popular, active, overlooked], limit).map(row => row.id)
}

async function loadMetadata({ language, type, ids, recentCapacity, capacity }) {
  const [base, recent] = await Promise.all([
    ids.length ? readRows(query(language, type, FIELDS).in('id', ids).limit(ids.length)) : [],
    readRows(query(language, type, FIELDS)
      .order('created_at', { ascending: false, nullsFirst: false })
      .order('id').limit(recentCapacity)),
  ])
  const byId = new Map(base.map(row => [String(row.id), row]))
  const ordered = ids.map(id => byId.get(String(id))).filter(Boolean)
  // Cap tags in the compact response; do not return full story descriptions or episodes.
  const candidates = mergeDistinct(
    [recent, ordered],
    capacity
  )

  let states = {}

  if (
    candidates.length &&
    process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED === 'true'
  ) {
    try {
      states = await readLifecycleStates(
        candidates.map(row => String(row.id))
      )
    } catch {
      // Preserve normal recommendations if lifecycle is unavailable.
      states = {}
    }
  }

  return candidates.map(row => {
    const state = states[String(row.id)]

    return {
      ...row,
      tags: Array.isArray(row.tags)
        ? row.tags.slice(0, 12)
        : [],
      distribution_state: state
        ? {
            status: state.status,
            performance: Math.max(
              0,
              Math.min(10, Number(state.performance) || 0)
            ),
            nextTestAt: Number(state.nextTestAt) || null,
          previousAudience: /^v1:[0-7]$/.test(state.previousAudience)
  ? state.previousAudience
  : null,
          }
        : null,
    }
  })
}

const cache = createDistributionPoolCache({ loadBase, loadMetadata })

export function invalidateStoryDistributionPool() {
  cache.invalidate()
}

export async function readStoryDistributionPool({ language, storyType, limit, restricted = true }) {
  const types = storyType ? [storyType] : DISTRIBUTION_TYPES
  const groups = await Promise.all(types.map(type => cache.read(language, type)))
  const take = Math.max(1, Math.min(DISTRIBUTION_POLICY.maxResponse,
    Math.floor(Number(limit) || DISTRIBUTION_POLICY.defaultResponse)))
  return mergeDistinct(groups.map(rows => restricted ? rows.filter(row => !Boolean(row.is_adult)) : rows), take)
}

registerRuntimeInspectable({
  name: 'Story Distribution Pool',
  mode: 'memory_cache',
  reader: () => ({
    ...cache.inspect(),
    max_candidates: 1000,
    max_scopes: 15,
    metadata_ttl_seconds: DISTRIBUTION_POLICY.metadataMs / 1000,
    weekly_ttl_seconds: DISTRIBUTION_POLICY.weeklyMs / 1000,
  }),
})
