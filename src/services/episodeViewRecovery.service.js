// One best-effort handoff to the central queue; never replay a count here.
export async function enqueueFailedEpisodeView(db, { userId, storyId, episodeId, mode, eventId }) {
  if (!eventId || !userId || !storyId || !episodeId) return false
  try {
    const { error } = await db.rpc('enqueue_episode_view_recovery_v1', {
      p_user_id: userId, p_event_id: eventId, p_story_id: storyId,
      p_episode_id: episodeId, p_mode: mode === 'qualified' ? 'qualified' : 'fast',
    })
    return !error
  } catch {
    // Preserve the original count failure. No retry or extra database call.
    return false
  }
}

// Untrusted client evidence is diagnostic only, never authorizes a count.
export async function acceptEpisodeViewDeliveryEvidence(db, { userId, storyId, episodeId, evidence, currentEventId }) {
  const id = evidence?.event_id
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) || id.toLowerCase() === currentEventId || !['fast','qualified'].includes(evidence?.mode)) return null
  return await enqueueFailedEpisodeView(db, {userId,storyId,episodeId,mode:evidence.mode,eventId:id.toLowerCase()}) ? id : null
}
