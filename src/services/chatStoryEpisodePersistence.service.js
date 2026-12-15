const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const clean = (value) => String(value || '').trim()
const messages = {
  CHAT_STORY_NOT_FOUND: 'Chat Story not found',
  CHAT_EP_INVALID_PAYLOAD: 'Invalid episode payload',
  CHAT_EP_INVALID_ID: 'Invalid episode identifier',
  CHAT_EP_MODE_CONFLICT: 'Create and edit identifiers must not be mixed',
  CHAT_EP_VERSION_REQUIRED: 'Reload the episode before saving. Your local draft is kept.',
  CHAT_EP_NOT_FOUND: 'Episode not found',
  EPISODE_DELETED: 'This episode was deleted. Your local draft is kept.',
  EPISODE_CREATE_ID_DELETED: 'This draft identifier belongs to a deleted episode. Your local draft is kept.',
  EPISODE_CREATE_ID_REUSED: 'This draft identifier belongs to another or completed episode. Your local draft is kept.',
  DRAFT_VERSION_CONFLICT: 'A newer episode version exists. Reload before saving.',
  CHAT_EP_CREATE_CONFLICT: 'Episode creation conflicted. Retry with the same draft identifier.',
  CHAT_EP_CHECKPOINT_REQUIRES_EPISODE: 'Save the new episode before automatic server backup',
}

export async function saveChatStoryEpisodeRecord({ supabase, story, userId, body, contentFields, logger = console }) {
  const storyId = story.id
  const targetId = clean(body.episode_id || body.episodeId).toLowerCase()
  const clientId = clean(body.client_episode_id).toLowerCase()
  const expected = clean(body.expected_updated_at)
  const mode = targetId ? 'UPDATE' : 'CREATE'
  const reject = (status, code) => {
    logger.warn('CHAT_EPISODE_FLOW', JSON.stringify({
      storyId, episodeId: UUID.test(targetId) ? targetId : null,
      draftId: UUID.test(clientId) ? clientId : null, mode,
      stage: mode === 'CREATE' ? 'CREATE_EPISODE' : 'UPDATE_EPISODE', code, status,
    }))
    return { status, body: { ok: false, code, message: messages[code] || 'Failed to save Chat Story episode' } }
  }
  const success = (episode, created, replayed = false) => ({
    status: created ? 201 : 200,
    body: {
      ok: true, message: created ? 'Chat Story episode created successfully' : 'Chat Story episode saved successfully',
      episode, replayed, is_first_episode: Number(episode.episode_number || 0) === 1,
    },
  })
  if ((targetId && !UUID.test(targetId)) || (clientId && !UUID.test(clientId))) return reject(400, 'CHAT_EP_INVALID_ID')
  if (targetId && clientId) return reject(400, 'CHAT_EP_MODE_CONFLICT')
  if (!targetId && body.checkpoint === true) return reject(400, 'CHAT_EP_CHECKPOINT_REQUIRES_EPISODE')
  const locked = typeof body.is_locked === 'boolean' ? body.is_locked : typeof body.isLocked === 'boolean' ? body.isLocked : undefined

  if (!targetId) {
    const { data, error } = await supabase.rpc('chat_story_episode_create_atomic_v1', {
      p_story_id: storyId, p_user_id: userId, p_client_episode_id: clientId || null,
      p_payload: { ...contentFields, unlock_methods: [], is_locked: locked ?? true },
    })
    if (error) throw error
    if (!data?.ok || !data.episode?.id) {
      const code = Object.hasOwn(messages, data?.code) ? data.code : 'CHAT_EP_CREATE_CONFLICT'
      return reject(code === 'CHAT_STORY_NOT_FOUND' ? 404 : code === 'CHAT_EP_INVALID_PAYLOAD' ? 400 : 409, code)
    }
    if ((clientId && data.episode.id !== clientId) || data.episode.deleted_at || !['draft','ready'].includes(data.episode.status)) {
      return reject(409, 'EPISODE_CREATE_ID_REUSED')
    }
    return success(data.episode, !data.replayed, Boolean(data.replayed))
  }

  // Never change the identity or number of an existing episode.
  const base = () => supabase.from('episodes').select('*').eq('id', targetId).eq('story_id', storyId).eq('user_id', userId)
  const { data: existing, error: readError } = await base().maybeSingle()
  if (readError) throw readError
  if (!existing) return reject(404, 'CHAT_EP_NOT_FOUND')
  if (existing.deleted_at) return reject(409, 'EPISODE_DELETED')
  if (!expected) return reject(409, 'CHAT_EP_VERSION_REQUIRED')
  if (existing.updated_at !== expected) return reject(409, 'DRAFT_VERSION_CONFLICT')
  const { data: updated, error: updateError } = await supabase.from('episodes').update({
    ...contentFields, is_locked: locked ?? existing.is_locked ?? true,
    updated_at: new Date(Math.max(Date.now(), (Date.parse(existing.updated_at) || 0) + 1)).toISOString(),
  }).eq('id', targetId).eq('story_id', storyId).eq('user_id', userId)
    .is('deleted_at', null).eq('updated_at', existing.updated_at).select().maybeSingle()
  if (updateError) throw updateError
  if (!updated) return reject(409, 'DRAFT_VERSION_CONFLICT')
  return success(updated, false)
}
