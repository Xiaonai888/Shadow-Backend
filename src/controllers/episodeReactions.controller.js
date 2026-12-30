import { supabase } from '../config/supabase.js'
import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'
import { incrementAuthorPageAnalytics } from '../services/authorAnalytics.service.js'
import { createAuthorStoryNotificationSafely } from '../services/authorStoryNotifications.service.js'
import { updateAuthorRequestCache } from '../services/authorRequestCache.service.js'
import { invalidatePublicStoryDataCache } from '../services/publicStoryDataCache.service.js'
import { invalidateMyStoriesCache } from '../services/myStoriesCache.service.js'
import { publishAuthorStoryStatsChanged } from '../services/authorPageNotificationSse.service.js'

function invalidateEpisodeStoryCounters(episode) {
  if (episode?.story_id) {
    invalidatePublicStoryDataCache(episode.story_id)
  }
  if (episode?.user_id) {
    invalidateMyStoriesCache(episode.user_id)
  }
}

function updateDashboardStoryUnreadCache(userId, updater) {
  updateAuthorRequestCache({
    userId,
    namespace: 'author-dashboard-badges',
    updater: (body) => {
      if (!body || typeof body !== 'object') return body

      const current = Math.max(
        0,
        Number(body.story_unread_count || 0)
      )
      const next = Math.max(0, Number(updater(current)))

      return {
        ...body,
        story_unread_count: next,
      }
    },
  })
}

const EPISODE_REACTION_TYPES = new Set([
  'love',
  'haha',
  'wow',
  'sad',
  'angry',
  'support',
  'touched',
])

function normalizeReactionType(value) {
  const reactionType = String(value || 'love')
    .trim()
    .toLowerCase()

  return EPISODE_REACTION_TYPES.has(reactionType)
    ? reactionType
    : 'love'
}

function getOptionalReader(req) {
  const user = req.user || null
  return user?.user_id ? user : null
}

async function getReaderProfileSafely(userId) {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, name, username, avatar_url')
      .eq('id', userId)
      .maybeSingle()

    if (error) throw error
    return data || null
  } catch (error) {
    console.error('GET LIKE READER PROFILE ERROR:', error)
    return null
  }
}

async function deleteEpisodeLikeNotificationSafely(episodeId, userId) {
  try {
    const { data, error } = await supabase
      .from('author_story_notifications')
      .delete()
      .eq('source_key', `episode-like:${episodeId}:${userId}`)
      .select('id, is_read, author_user_id')
      .maybeSingle()

    if (error) throw error

    if (data && !data.is_read && data.author_user_id) {
      updateDashboardStoryUnreadCache(
        data.author_user_id,
        (current) => current - 1
      )
    }

    return data || null
  } catch (error) {
    console.error('DELETE EPISODE LIKE NOTIFICATION ERROR:', error)
    return null
  }
}

async function updateEpisodeLikeNotificationReactionSafely(
  episodeId,
  userId,
  reactionType
) {
  try {
    const { data, error } = await supabase.rpc(
      'update_episode_reaction_notification_v1',
      {
        p_source_key: `episode-like:${episodeId}:${userId}`,
        p_reaction_type: reactionType,
      }
    )

    if (error) throw error

    return data === true
  } catch (error) {
    console.error(
      'UPDATE EPISODE LIKE NOTIFICATION ERROR:',
      error
    )
    return null
  }
}
  episodeId,
  userId,
  reactionType
) {
  try {
    const sourceKey = `episode-like:${episodeId}:${userId}`
    const { data, error } = await supabase
      .from('author_story_notifications')
      .select('id, metadata')
      .eq('source_key', sourceKey)
      .maybeSingle()

    if (error) throw error
    if (!data) return null

    const metadata =
      data.metadata && typeof data.metadata === 'object'
        ? data.metadata
        : {}

    const { data: updated, error: updateError } = await supabase
      .from('author_story_notifications')
      .update({
        metadata: {
          ...metadata,
          reaction_type: reactionType,
        },
      })
      .eq('id', data.id)
      .select('id')
      .maybeSingle()

    if (updateError) throw updateError
    return updated || null
  } catch (error) {
    console.error('UPDATE EPISODE LIKE NOTIFICATION ERROR:', error)
    return null
  }
}

async function getEpisode(episodeId) {
  const { data, error } = await supabase
    .from('episodes')
    .select('id, story_id, author_id, user_id, title, total_likes')
    .eq('id', episodeId)
    .maybeSingle()

  if (error) throw error
  return data
}

async function countEpisodeReactions(episodeId) {
  const { count, error } = await supabase
    .from('episode_reactions')
    .select('id', { count: 'exact', head: true })
    .eq('episode_id', episodeId)

  if (error) throw error
  return Number(count || 0)
}

async function syncEpisodeTotalLikes(episodeId) {
  const totalLikes = await countEpisodeReactions(episodeId)

  const { error } = await supabase
    .from('episodes')
    .update({
      total_likes: totalLikes,
      updated_at: new Date().toISOString(),
    })
    .eq('id', episodeId)

  if (error) throw error
  return totalLikes
}

export async function getEpisodeReactionStatus(req, res) {
  try {
    const episodeId = String(req.params.episodeId || '').trim()
    const user = getOptionalReader(req)

const reactionPromise = user?.user_id
  ? supabase
      .from('episode_reactions')
      .select('id, reaction_type, created_at')
      .eq('episode_id', episodeId)
      .eq('user_id', user.user_id)
      .maybeSingle()
  : Promise.resolve({
      data: null,
      error: null,
    })

const [episode, reactionResult] =
  await Promise.all([
    getEpisode(episodeId),
    reactionPromise,
  ])

if (reactionResult.error) {
  throw reactionResult.error
}

const myReaction =
  reactionResult.data || null
    if (!episode) {
  return res.status(404).json({
    ok: false,
    message: 'Episode not found',
  })
}
    

    const totalLikes = Math.max(
  0,
  Number(episode.total_likes || 0)
)
    return res.status(200).json({
      ok: true,
      episode_id: episodeId,
      liked: Boolean(myReaction),
      reaction_type: myReaction?.reaction_type || null,
      total_likes: totalLikes,
    })
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to load episode reaction status',
    })
  }
}

export async function getEpisodeReactions(req, res) {
  try {
    const episodeId = String(req.params.episodeId || '').trim()
    const page = Math.max(1, Number(req.query.page || 1))
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)))
    const from = (page - 1) * limit
    const to = from + limit - 1
    const episode = await getEpisode(episodeId)

    if (!episode) {
      return res.status(404).json({
        ok: false,
        message: 'Episode not found',
      })
    }

    const { data: countRows, error: countError } = await supabase
      .from('episode_reactions')
      .select('reaction_type')
      .eq('episode_id', episodeId)

    if (countError) throw countError

    const counts = (countRows || []).reduce((result, item) => {
      const type = String(item.reaction_type || 'love').toLowerCase()
      result[type] = Number(result[type] || 0) + 1
      return result
    }, {})

    const { data, error, count } = await supabase
      .from('episode_reactions')
      .select(
        'id, user_id, reaction_type, created_at, user:users(id, name, username, avatar_url)',
        { count: 'exact' }
      )
      .eq('episode_id', episodeId)
      .order('created_at', { ascending: false })
      .range(from, to)

    if (error) throw error

    const reactions = (data || []).map((item) => {
      const user = Array.isArray(item.user) ? item.user[0] : item.user

      return {
        id: item.id,
        reaction_type: item.reaction_type || 'love',
        created_at: item.created_at,
        user: {
          id: user?.id || item.user_id,
          name: user?.name || user?.username || 'Reader',
          username: user?.username || '',
          avatar_url: user?.avatar_url || '',
        },
      }
    })

    const total = Number(count || 0)

    return res.status(200).json({
      ok: true,
      episode: {
        id: episode.id,
        story_id: episode.story_id,
        title: episode.title || '',
      },
      total,
      counts,
      page,
      limit,
      has_more: to + 1 < total,
      reactions,
    })
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to load episode reactions',
    })
  }
}

export async function toggleEpisodeReaction(req, res) {
  let reactionStage = 'validate'
  try {
    const episodeId = String(req.params.episodeId || '').trim()
    const userId = req.user?.user_id
    const reactionType = normalizeReactionType(req.body?.reaction_type)

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Login is required',
      })
    }

    reactionStage = 'load_episode'
    const episode = await getEpisode(episodeId)

    if (!episode) {
      return res.status(404).json({
        ok: false,
        message: 'Episode not found',
      })
    }

    reactionStage = 'load_existing_reaction'
    const { data: existing, error: existingError } = await supabase
      .from('episode_reactions')
      .select('id, reaction_type')
      .eq('episode_id', episodeId)
      .eq('user_id', userId)
      .maybeSingle()

    if (existingError) throw existingError

    if (existing) {
      if (
        String(existing.reaction_type || 'love') !==
        reactionType
      ) {
        reactionStage = 'change_reaction_type'
        const { error: updateError } = await supabase
          .from('episode_reactions')
          .update({
            reaction_type: reactionType,
          })
          .eq('id', existing.id)

        if (updateError) throw updateError

        invalidateEpisodeStoryCounters(episode)

        reactionStage = 'update_notification_metadata'
        await updateEpisodeLikeNotificationReactionSafely(
          episodeId,
          userId,
          reactionType
        )

        const totalLikes = Math.max(0, Number(episode.total_likes || 0))
        markRequestDiagnostic({
          feature: 'episode_reaction_toggle',
          reaction_action: 'updated',
          reaction_count_query: 'skipped_unchanged_membership',
          reaction_stage: 'success',
        })

        return res.status(200).json({
          ok: true,
          action: 'updated',
          liked: true,
          reaction_type: reactionType,
          total_likes: totalLikes,
        })
      }

      reactionStage = 'delete_reaction'
      const { error: deleteError } = await supabase
        .from('episode_reactions')
        .delete()
        .eq('id', existing.id)

      if (deleteError) throw deleteError

      invalidateEpisodeStoryCounters(episode)

      reactionStage = 'sync_count_and_notification'
      const [totalLikes] = await Promise.all([
        syncEpisodeTotalLikes(episodeId),
        deleteEpisodeLikeNotificationSafely(
          episodeId,
          userId
        ),
      ])

      publishAuthorStoryStatsChanged({
        userId: episode.user_id,
        storyId: episode.story_id,
        stat: 'likes',
        delta: -1,
      })

      markRequestDiagnostic({
        feature: 'episode_reaction_toggle',
        reaction_action: 'removed',
        reaction_count_query: 'recounted',
        reaction_stage: 'success',
      })

      return res.status(200).json({
        ok: true,
        action: 'removed',
        liked: false,
        reaction_type: null,
        total_likes: totalLikes,
      })
    }

    reactionStage = 'insert_reaction'
    const { data: reaction, error: insertError } = await supabase
      .from('episode_reactions')
      .insert({
        user_id: userId,
        story_id: episode.story_id,
        episode_id: episodeId,
        reaction_type: reactionType,
      })
      .select('id')
      .single()

    if (insertError) throw insertError

    invalidateEpisodeStoryCounters(episode)

    reactionStage = 'sync_episode_total'
    const totalLikes = await syncEpisodeTotalLikes(episodeId)
    publishAuthorStoryStatsChanged({
      userId: episode.user_id,
      storyId: episode.story_id,
      stat: 'likes',
      delta: 1,
    })
    const isOwner = String(episode.user_id || '') === String(userId)

    if (!isOwner && episode.author_id) {
      reactionStage = 'notify_author'
      const reader = await getReaderProfileSafely(userId)
      const readerName = reader?.name || reader?.username || 'A reader'

      const [, notification] = await Promise.all([
        incrementAuthorPageAnalytics(episode.author_id, 'interactions'),
        createAuthorStoryNotificationSafely({
          authorId: episode.author_id,
          type: 'like',
          title: `${readerName} liked ${episode.title || 'your episode'}`,
          targetUrl: `/story/${episode.story_id}/episode/${episodeId}`,
          sourceKey: `episode-like:${episodeId}:${userId}`,
          metadata: {
            story_id: episode.story_id,
            episode_id: episodeId,
            reaction_id: reaction?.id || null,
            reaction_type: reactionType,
            reader_id: userId,
            reader_name: readerName,
            reader_username: reader?.username || '',
            reader_avatar_url: reader?.avatar_url || '',
          },
        }),
      ])

      if (notification?.author_user_id) {
        updateDashboardStoryUnreadCache(
          notification.author_user_id,
          (current) => current + 1
        )
      }
    }

    markRequestDiagnostic({
      feature: 'episode_reaction_toggle',
      reaction_action: 'added',
      reaction_count_query: 'recounted',
      reaction_stage: 'success',
      reaction_author_notification: !isOwner && Boolean(episode.author_id),
    })

    return res.status(200).json({
      ok: true,
      action: 'added',
      liked: true,
      reaction_type: reactionType,
      total_likes: totalLikes,
    })
  } catch (error) {
    markRequestDiagnostic({
      feature: 'episode_reaction_toggle',
      reaction_stage: reactionStage,
      reaction_result: 'error',
      error_code: String(error?.code || error?.name || 'UNKNOWN').slice(0, 80),
    })
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to update episode reaction',
    })
  }
}
