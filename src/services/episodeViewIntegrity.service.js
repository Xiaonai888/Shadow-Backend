import { enqueueFailedEpisodeView } from './episodeViewRecovery.service.js'

// Pure validation and database RPC adapter. No direct Supabase client import:
// the existing Backend service-role client is supplied by the controller.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseEpisodeViewEventId(body) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, 'view_event_id')) {
    return { ok: true, eventId: null }
  }
  const value = body.view_event_id
  if (typeof value !== 'string' || !UUID.test(value)) {
    return { ok: false, eventId: null }
  }
  return { ok: true, eventId: value.toLowerCase() }
}

export function episodeViewRequestIdentity({ token, storyId, episodeId, mode, eventId }) {
  return JSON.stringify([
    token, String(storyId), String(episodeId),
    mode === 'qualified' ? 'qualified' : 'fast', eventId || null,
  ])
}

export async function recordEpisodeViewIntegrity(db, {
  userId, storyId, episodeId, mode, fastCooldownMinutes,
  fastDailyLimit, normalCooldownHours, eventId = null,
}) {
  try {
  const { data, error } = await db.rpc('record_episode_view_integrity_v1', {
    p_user_id: userId,
    p_story_id: storyId,
    p_episode_id: episodeId,
    p_mode: mode === 'qualified' ? 'qualified' : 'fast',
    p_fast_cooldown_minutes: fastCooldownMinutes,
    p_fast_daily_limit: fastDailyLimit,
    p_normal_cooldown_hours: normalCooldownHours,
    p_event_id: eventId,
  })
  if (error) throw error
  // Never re-run v2 as a fallback: the first request may already have committed.
  if (!data || typeof data !== 'object' || typeof data.counted !== 'boolean') {
    throw Object.assign(new Error('Invalid episode view result'), {
      code: 'VIEW_INTEGRITY_INVALID_RESULT',
    })
  }
  return data
  } catch (error) {
    await enqueueFailedEpisodeView(db, { userId, storyId, episodeId, mode, eventId })
    throw error
  }
}
