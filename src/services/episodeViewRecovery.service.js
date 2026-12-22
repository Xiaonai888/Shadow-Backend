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
