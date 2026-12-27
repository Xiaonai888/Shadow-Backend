import jwt from 'jsonwebtoken'
import { supabase } from '../config/supabase.js'
import { incrementAuthorPageAnalytics } from '../services/authorAnalytics.service.js'
import {
  getActiveReaderCommentBlock,
  readerCommentBlockedPayload,
} from '../utils/readerCommentBlocks.js'
import { createAuthorStoryNotificationSafely } from '../services/authorStoryNotifications.service.js'
import {
  deleteStoryCommentToTrash,
  getCommentTrashMessage,
  getCommentTrashStatus,
} from '../services/commentTrash.service.js'
import {
  authorBlockedCommentPayload,
  authorHiddenCommentPayload,
  findAuthorWordFiltersInComment,
  saveAuthorHiddenCommentReview,
} from '../utils/authorCommentProtection.js'
import {
  authorReaderBlockedPayload,
  getActiveAuthorReaderBlock,
} from '../utils/authorReaderCommentBlocks.js'

import { loadBatchedReplyPage } from '../services/commentReplyBatch.service.js'
import { enqueueCommentCreate } from '../services/commentCreateMicroBatcher.service.js'
import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'

async function loadReplyPage(args) {
  return loadBatchedReplyPage(args)
}


const COMMENT_BAN_DURATIONS = {
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '3d': 3 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
}

const COMMENT_BAN_PREFIX = '[TEMP_UNTIL:'
const LEGACY_BAN_MILLISECONDS =
  7 * 24 * 60 * 60 * 1000

const COMMENT_REACTION_TYPES = new Set([
  'love',
  'haha',
  'wow',
  'sad',
  'angry',
  'support',
  'touched',
])

function normalizeReactionType(value) {
  const reactionType = String(
    value || 'love'
  )
    .trim()
    .toLowerCase()

  return COMMENT_REACTION_TYPES.has(
    reactionType
  )
    ? reactionType
    : 'love'
}

function normalizeText(value) {
  return String(value || '').trim()
}

function getRequestUserId(req) {
  try {
    const authHeader =
      req.headers.authorization || ''
    const token = authHeader.startsWith(
      'Bearer '
    )
      ? authHeader.slice(7)
      : ''

    if (!token) return null

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET
    )

    if (decoded.type !== 'reader') {
      return null
    }

    return decoded.user_id || null
  } catch {
    return null
  }
}

function normalizeRelatedUser(user) {
  return Array.isArray(user)
    ? user[0] || null
    : user || null
}

function publicUser(user) {
  const safeUser =
    normalizeRelatedUser(user)

  if (!safeUser) {
    return {
      id: null,
      name: 'Reader',
      username: '',
      avatar_url: '',
      role: 'reader',
    }
  }

  return {
    id: safeUser.id,
    name:
      safeUser.name
      || safeUser.username
      || 'Reader',
    username:
      safeUser.username || '',
    avatar_url:
      safeUser.avatar_url || '',
    role:
      safeUser.role || 'reader',
  }
}

function publicAuthorUser(
  user,
  authorPage
) {
  const baseUser =
    publicUser(user)

  return {
    ...baseUser,
    name:
      authorPage?.page_name
      || baseUser.name,
    username:
      authorPage?.page_username
      || baseUser.username,
    avatar_url:
      authorPage?.avatar_url
      || baseUser.avatar_url,
    role: 'author',
    profile_type: 'author',
    author_page_id:
      authorPage?.id || null,
    author_page_username:
      authorPage?.page_username || '',
  }
}

function publicComment(
  comment,
  reactionMap = new Map(),
  identity = null
) {
  const isDeleted = Boolean(
    comment.deleted_at
  )
  const story =
    identity?.story || null
  const authorPage =
    identity?.authorPage || null
  const isAuthorComment =
    !isDeleted &&
    Boolean(
      story?.user_id &&
      comment.user_id &&
      String(story.user_id) ===
        String(comment.user_id)
    )

  const reactionType =
    !isDeleted
      ? reactionMap.get(
          String(comment.id)
        ) || null
      : null

  return {
    id: comment.id,
    story_id: comment.story_id,
    episode_id:
      comment.episode_id || null,
    user_id:
      isDeleted
        ? null
        : comment.user_id,
    parent_id:
      comment.parent_id || null,
    text:
      isDeleted
        ? 'Comment deleted'
        : comment.text,
    is_deleted: isDeleted,
    is_pinned:
      isDeleted
        ? false
        : Boolean(
            comment.is_pinned
          ),
    is_hidden:
      isDeleted
        ? false
        : Boolean(
            comment.is_hidden
          ),
    is_spoiler:
      isDeleted
        ? false
        : Boolean(
            comment.is_spoiler
          ),
    created_at:
      comment.created_at,
    updated_at:
      comment.updated_at,
    user:
      isDeleted
        ? publicUser(null)
        : isAuthorComment
          ? publicAuthorUser(
              comment.user,
              authorPage
            )
          : publicUser(comment.user),
    actor_type:
      isAuthorComment
        ? 'author'
        : 'reader',
    profile_type:
      isAuthorComment
        ? 'author'
        : 'reader',
    is_author_comment:
      isAuthorComment,
    likes:
      isDeleted
        ? 0
        : Number(
            comment.likes || 0
          ),
    liked:
      Boolean(reactionType),
    reaction_type:
      reactionType,
  }
}

async function getStory(storyId) {
  const { data, error } =
    await supabase
      .from('stories')
      .select(
        'id, user_id, author_id, title, status, total_comments'
      )
      .eq('id', storyId)
      .maybeSingle()

  if (error) throw error

  return data
}

async function getAuthorCommentProfile(
  userId
) {
  if (!userId) return null

  const { data, error } =
    await supabase
      .from('author_pages')
      .select(
        'id, user_id, page_name, page_username, avatar_url'
      )
      .eq('user_id', userId)
      .maybeSingle()

  if (error) throw error

  return data || null
}

async function getEpisode(episodeId) {
  const { data, error } =
    await supabase
      .from('episodes')
      .select('id, story_id')
      .eq('id', episodeId)
      .maybeSingle()

  if (error) throw error

  return data
}

async function getComment(commentId) {
  const { data, error } =
    await supabase
      .from('comments')
      .select('*')
      .eq('id', commentId)
      .is('deleted_at', null)
      .maybeSingle()

  if (error) throw error

  return data
}

async function getPublicComment(
  commentId,
  userId = null,
  identity = null
) {
  const { data, error } =
    await supabase
      .from('comments')
      .select(
        '*, user:users(id, name, username, avatar_url, role)'
      )
      .eq('id', commentId)
      .is('deleted_at', null)
      .maybeSingle()

  if (error) throw error
  if (!data) return null

  const reactionMap = new Map()

  if (userId) {
    const { data: like } =
      await supabase
        .from('comment_likes')
        .select(
          'comment_id, reaction_type'
        )
        .eq(
          'comment_id',
          commentId
        )
        .eq('user_id', userId)
        .maybeSingle()

    if (like?.comment_id) {
      reactionMap.set(
        String(like.comment_id),
        normalizeReactionType(
          like.reaction_type
        )
      )
    }
  }

  return publicComment(
    data,
    reactionMap,
    identity
  )
  }

  
async function getUser(userId) {
  const { data, error } =
    await supabase
      .from('users')
      .select(
        'id, name, username, avatar_url, role, is_author'
      )
      .eq('id', userId)
      .maybeSingle()

  if (error) throw error

  return data
}

function durationToExpiresAt(
  duration,
  fallback = '24h'
) {
  const safeDuration =
    COMMENT_BAN_DURATIONS[
      duration
    ]
      ? duration
      : fallback
  const milliseconds =
    COMMENT_BAN_DURATIONS[
      safeDuration
    ]

  return {
    duration: safeDuration,
    expiresAt: new Date(
      Date.now() + milliseconds
    ).toISOString(),
  }
}

function encodeBanReason(
  reason,
  expiresAt
) {
  const safeReason =
    normalizeText(reason)
    || 'Temporary story comment restriction'

  return `${COMMENT_BAN_PREFIX}${expiresAt}] ${safeReason}`
}

function parseBanReason(
  value,
  createdAt
) {
  const raw =
    normalizeText(value)
  const match = raw.match(
    /^\[TEMP_UNTIL:([^\]]+)\]\s*(.*)$/s
  )

  if (match) {
    const timestamp =
      new Date(match[1]).getTime()

    return {
      expiresAt:
        Number.isFinite(timestamp)
          ? new Date(
              timestamp
            ).toISOString()
          : null,
      reason:
        normalizeText(match[2])
        || 'Temporary story comment restriction',
      legacy: false,
    }
  }

  const createdTimestamp =
    new Date(
      createdAt || ''
    ).getTime()

  return {
    expiresAt:
      Number.isFinite(
        createdTimestamp
      )
        ? new Date(
            createdTimestamp
            + LEGACY_BAN_MILLISECONDS
          ).toISOString()
        : null,
    reason:
      raw
      || 'Temporary story comment restriction',
    legacy: true,
  }
}

async function removeCommentBan(
  banId
) {
  if (!banId) return

  const { error } =
    await supabase
      .from('comment_bans')
      .delete()
      .eq('id', banId)

  if (error) throw error
}

async function getActiveStoryCommentBan(
  storyId,
  userId
) {
  const { data, error } =
    await supabase
      .from('comment_bans')
      .select('*')
      .eq(
        'story_id',
        storyId
      )
      .eq('user_id', userId)
      .maybeSingle()

  if (error) throw error
  if (!data) return null

  const parsed = parseBanReason(
    data.reason,
    data.created_at
  )
  const expiresTimestamp =
    new Date(
      parsed.expiresAt || ''
    ).getTime()

  if (
    !Number.isFinite(
      expiresTimestamp
    ) ||
    expiresTimestamp <= Date.now()
  ) {
    await removeCommentBan(
      data.id
    )
    return null
  }

  const retryAfterSeconds =
    Math.max(
      1,
      Math.ceil(
        (
          expiresTimestamp
          - Date.now()
        ) / 1000
      )
    )

  if (parsed.legacy) {
    const { error: updateError } =
      await supabase
        .from('comment_bans')
        .update({
          reason: encodeBanReason(
            parsed.reason,
            parsed.expiresAt
          ),
        })
        .eq('id', data.id)

    if (updateError) {
      console.warn(
        'NORMALIZE LEGACY COMMENT BAN WARNING:',
        updateError.message
      )
    }
  }

  return {
    id: data.id,
    story_id: storyId,
    user_id: userId,
    reason: parsed.reason,
    restriction_until:
      parsed.expiresAt,
    retry_after_seconds:
      retryAfterSeconds,
  }
}

function sendStoryBanResponse(
  res,
  ban
) {
  res.setHeader(
    'Retry-After',
    String(
      ban.retry_after_seconds
    )
  )

  return res.status(403).json({
    ok: false,
    code:
      'STORY_COMMENT_RESTRICTED',
    message:
      'Your commenting access for this story is temporarily restricted.',
    reason: ban.reason,
    restriction_until:
      ban.restriction_until,
    retry_after_seconds:
      ban.retry_after_seconds,
  })
}

async function canModerateStory(
  storyId,
  userId
) {
  const [story, user] =
    await Promise.all([
      getStory(storyId),
      getUser(userId),
    ])

  if (!story || !user) {
    return {
      ok: false,
      story,
      user,
      isAdmin: false,
      isAuthor: false,
    }
  }

  const isAdmin =
    user.role === 'admin'
    || user.role === 'super_admin'
  const isAuthor =
    String(
      story.user_id || ''
    ) === String(userId)

  return {
    ok:
      isAdmin || isAuthor,
    story,
    user,
    isAdmin,
    isAuthor,
  }
}

async function getReactionMap(
  commentIds,
  userId
) {
  if (
    !userId ||
    !commentIds.length
  ) {
    return new Map()
  }

  const { data, error } =
    await supabase
      .from('comment_likes')
      .select(
        'comment_id, reaction_type'
      )
      .eq('user_id', userId)
      .in(
        'comment_id',
        commentIds
      )

  if (error) throw error

  return new Map(
    (data || []).map(
      (item) => [
        String(item.comment_id),
        normalizeReactionType(
          item.reaction_type
        ),
      ]
    )
  )
}
  

async function loadComments({
  storyId,
  story = null,
  episodeId = null,
  page,
  limit,
  replyLimit = 5,
  sort,
  userId,
}) {
  const from =
    (page - 1) * limit
  const to =
    from + limit - 1

  let query = supabase
    .from('comments')
    .select(
      '*, user:users(id, name, username, avatar_url, role)',
      { count: 'exact' }
    )
    .eq('story_id', storyId)
    .eq('is_hidden', false)
    .is('deleted_at', null)
    .is('parent_id', null)
    .range(from, to)

  if (episodeId) {
    query = query.eq(
      'episode_id',
      episodeId
    )
  } else {
    query = query.is(
      'episode_id',
      null
    )
  }

  if (sort === 'top') {
    query = query
      .order(
        'is_pinned',
        { ascending: false }
      )
      .order(
        'likes',
        { ascending: false }
      )
      .order(
        'created_at',
        { ascending: false }
      )
  } else if (
    sort === 'oldest'
  ) {
    query = query
      .order(
        'is_pinned',
        { ascending: false }
      )
      .order(
        'created_at',
        { ascending: true }
      )
  } else {
    query = query
      .order(
        'is_pinned',
        { ascending: false }
      )
      .order(
        'created_at',
        { ascending: false }
      )
  }

  const {
    data,
    error,
    count,
  } = await query

  if (error) throw error

  let deletedQuery = supabase
    .from('comments')
    .select(
      '*, user:users(id, name, username, avatar_url, role)'
    )
    .eq('story_id', storyId)
    .eq('is_hidden', false)
    .not(
      'deleted_at',
      'is',
      null
    )
    .is('parent_id', null)
    .order(
      'deleted_at',
      { ascending: false }
    )
    .limit(
      Math.min(
        100,
        limit * 5
      )
    )

  if (episodeId) {
    deletedQuery = deletedQuery.eq(
      'episode_id',
      episodeId
    )
  } else {
    deletedQuery = deletedQuery.is(
      'episode_id',
      null
    )
  }

  let deletedParents = []

  if (page === 1 && !episodeId) {
    const {
      data: deletedRows,
      error: deletedError,
    } = await deletedQuery

    if (deletedError) {
      throw deletedError
    }

    deletedParents =
      deletedRows || []
  }

  const candidateParents = [
    ...(data || []),
    ...deletedParents,
  ]

  const [replyResults, identityStory] = await Promise.all([
    Promise.all(
      candidateParents.map(
        async (parent) => ({
          parentId: String(parent.id),
          result: await loadReplyPage({
            parentId: parent.id,
            storyId,
            episodeId,
            page: 1,
            limit: replyLimit,
          }),
        })
      )
    ),
    candidateParents.length
      ? Promise.resolve(story || getStory(storyId))
      : Promise.resolve(null),
  ])

  const replyResultMap = new Map(
    replyResults.map(
      ({ parentId, result }) => [
        parentId,
        result,
      ]
    )
  )

  const visibleDeletedParents =
    deletedParents.filter(
      (comment) =>
        Number(
          replyResultMap.get(
            String(comment.id)
          )?.total || 0
        ) > 0
    )

  const parentRows = [
    ...(data || []),
    ...visibleDeletedParents,
  ]

  const replyRows =
    parentRows.flatMap(
      (parent) =>
        replyResultMap.get(
          String(parent.id)
        )?.rows || []
    )

  const allIds = [
    ...parentRows.map(
      (comment) => comment.id
    ),
    ...replyRows.map(
      (reply) => reply.id
    ),
  ]

  const needsAuthorPage =
    Boolean(identityStory?.user_id) &&
    [...parentRows, ...replyRows].some(
      (comment) =>
        !comment.deleted_at &&
        String(comment.user_id || '') === String(identityStory.user_id)
    )

  const [reactionMap, authorPage] = await Promise.all([
    getReactionMap(allIds, userId),
    needsAuthorPage
      ? getAuthorCommentProfile(identityStory.user_id)
      : Promise.resolve(null),
  ])

  const identity = {
    story: identityStory,
    authorPage,
  }

  const publicParents =
    parentRows.map((comment) => {
      const result =
        replyResultMap.get(
          String(comment.id)
        ) || {
          rows: [],
          total: 0,
          page: 0,
          hasMore: false,
        }

      return {
        ...publicComment(
          comment,
          reactionMap,
          identity
        ),
        replies: result.rows.map(
          (reply) =>
            publicComment(
              reply,
              reactionMap,
              identity
            )
        ),
        reply_total:
          Number(result.total || 0),
        reply_page:
          result.total > 0
            ? Number(result.page || 1)
            : 0,
        reply_has_more:
          Boolean(result.hasMore),
      }
    })

  return {
    comments: publicParents,
    total:
      Number(count || 0),
  }
}

export async function getLatestStoryComment(
  req,
  res
) {
  try {
    const storyId = String(
      req.params.storyId || ''
    ).trim()

    if (!storyId) {
      return res.status(400).json({
        ok: false,
        message: 'Story id is required',
      })
    }

    const story =
      await getStory(storyId)

    if (!story) {
      return res.status(404).json({
        ok: false,
        message: 'Story not found',
      })
    }

    const authorPage =
      await getAuthorCommentProfile(
        story.user_id
      )
    const identity = {
      story,
      authorPage,
    }

    const { data, error } =
      await supabase
        .from('comments')
        .select(
          '*, user:users(id, name, username, avatar_url, role)'
        )
        .eq('story_id', storyId)
        .is('episode_id', null)
        .eq('is_hidden', false)
        .is('deleted_at', null)
        .is('parent_id', null)
        .order('is_pinned', {
          ascending: false,
        })
        .order('created_at', {
          ascending: false,
        })
        .limit(1)

    if (error) throw error

    return res.status(200).json({
      ok: true,
      comment: data?.[0]
        ? publicComment(
            data[0],
            new Map(),
            identity
          )
        : null,
    })
  } catch (error) {
    console.error(
      'GET LATEST STORY COMMENT ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load latest comment',
      error: error.message,
    })
  }
}

export async function getEpisodeCommentTotals(
  req,
  res
) {
  try {
    const episodeIds = [
      ...new Set(
        String(req.query.ids || '')
          .split(',')
          .map((item) => item.trim())
          .filter((item) =>
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              item
            )
          )
          .slice(0, 200)
      ),
    ]

    if (!episodeIds.length) {
      return res.status(200).json({
        ok: true,
        totals: {},
      })
    }

    const { data, error } =
      await supabase.rpc(
        'get_episode_comment_totals',
        {
          p_episode_ids: episodeIds,
        }
      )

    if (error) throw error

    const totals = Object.fromEntries(
      episodeIds.map((episodeId) => [
        episodeId,
        0,
      ])
    )

    for (const row of data || []) {
      const episodeId = String(
        row.episode_id || ''
      )

      if (
        Object.prototype.hasOwnProperty.call(
          totals,
          episodeId
        )
      ) {
        totals[episodeId] = Math.max(
          0,
          Number(row.total || 0)
        )
      }
    }

    res.setHeader(
      'Cache-Control',
      'no-store'
    )

    return res.status(200).json({
      ok: true,
      totals,
    })
  } catch (error) {
    console.error(
      'GET EPISODE COMMENT TOTALS ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load episode comment totals',
      error: error.message,
    })
  }
}


export async function getCommentReplies(
  req,
  res
) {
  try {
    const commentId = String(
      req.params.commentId || ''
    ).trim()
    const page = Math.max(
      1,
      Number(req.query.page || 1)
    )
    const limit = Math.min(
      20,
      Math.max(
        1,
        Number(req.query.limit || 5)
      )
    )
    const userId =
      getRequestUserId(req)

    if (!commentId) {
      return res.status(400).json({
        ok: false,
        message: 'Comment id is required',
      })
    }

    const {
      data: parent,
      error: parentError,
    } = await supabase
      .from('comments')
      .select(
        'id, story_id, episode_id, parent_id, is_hidden'
      )
      .eq('id', commentId)
      .maybeSingle()

    if (parentError) {
      throw parentError
    }

    if (
      !parent ||
      parent.parent_id ||
      parent.is_hidden
    ) {
      return res.status(404).json({
        ok: false,
        message: 'Comment not found',
      })
    }

    const story =
      await getStory(
        parent.story_id
      )
    const authorPage =
      story?.user_id
        ? await getAuthorCommentProfile(
            story.user_id
          )
        : null
    const identity = {
      story,
      authorPage,
    }

    const result =
      await loadReplyPage({
        parentId: parent.id,
        storyId: parent.story_id,
        episodeId:
          parent.episode_id || null,
        page,
        limit,
      })

    const reactionMap =
      await getReactionMap(
        result.rows.map(
          (reply) => reply.id
        ),
        userId
      )

    return res.status(200).json({
      ok: true,
      replies: result.rows.map(
        (reply) =>
          publicComment(
            reply,
            reactionMap,
            identity
          )
      ),
      page: result.page,
      limit: result.limit,
      total: result.total,
      has_more: result.hasMore,
    })
  } catch (error) {
    console.error(
      'GET COMMENT REPLIES ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load replies',
      error: error.message,
    })
  }
}


export async function getCommentThread(
  req,
  res
) {
  try {
    const commentId = String(
      req.params.commentId || ''
    ).trim()
    const userId =
      getRequestUserId(req)

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!commentId) {
      return res.status(400).json({
        ok: false,
        message: 'Comment id is required',
      })
    }

    const {
      data: target,
      error: targetError,
    } = await supabase
      .from('comments')
      .select(
        '*, user:users(id, name, username, avatar_url, role)'
      )
      .eq('id', commentId)
      .maybeSingle()

    if (targetError) {
      throw targetError
    }

    if (!target) {
      return res.status(404).json({
        ok: false,
        message: 'Comment not found',
      })
    }

    const access =
      await canModerateStory(
        target.story_id,
        userId
      )

    if (
      !access.ok ||
      (!access.isAuthor &&
        !access.isAdmin)
    ) {
      return res.status(403).json({
        ok: false,
        message: 'Author access is required',
      })
    }

    const authorPage =
      await getAuthorCommentProfile(
        access.story.user_id
      )
    const identity = {
      story: access.story,
      authorPage,
    }

    let root = target

    if (target.parent_id) {
      const {
        data: parent,
        error: parentError,
      } = await supabase
        .from('comments')
        .select(
          '*, user:users(id, name, username, avatar_url, role)'
        )
        .eq('id', target.parent_id)
        .eq('story_id', target.story_id)
        .maybeSingle()

      if (parentError) {
        throw parentError
      }

      if (!parent) {
        return res.status(404).json({
          ok: false,
          message: 'Comment thread not found',
        })
      }

      root = parent
    }

    const result =
      await loadReplyPage({
        parentId: root.id,
        storyId: root.story_id,
        episodeId:
          root.episode_id || null,
        page: 1,
        limit: 20,
      })

    const replyRows = [
      ...result.rows,
    ]

    if (
      target.parent_id &&
      !replyRows.some(
        (item) =>
          String(item.id) ===
          String(target.id)
      )
    ) {
      replyRows.push(target)
      replyRows.sort(
        (first, second) =>
          new Date(
            first.created_at || 0
          ).getTime() -
          new Date(
            second.created_at || 0
          ).getTime()
      )
    }

    const reactionMap =
      await getReactionMap(
        [
          root.id,
          ...replyRows.map(
            (item) => item.id
          ),
        ],
        userId
      )

    const rootComment = {
      ...publicComment(
        root,
        reactionMap,
        identity
      ),
      replies:
        replyRows.map(
          (reply) =>
            publicComment(
              reply,
              reactionMap,
              identity
            )
        ),
      reply_total: Math.max(
        Number(result.total || 0),
        replyRows.length
      ),
      reply_page:
        result.total > 0
          ? Number(result.page || 1)
          : 0,
      reply_has_more:
        Boolean(result.hasMore),
    }

    let episode = null

    if (root.episode_id) {
      const { data, error: episodeError } = await supabase
        .from('episodes')
        .select('id, story_id, title, episode_number')
        .eq('id', root.episode_id)
        .eq('story_id', root.story_id)
        .maybeSingle()

      if (episodeError) throw episodeError
      episode = data || null
    }

    return res.status(200).json({
      ok: true,
      target_comment_id:
        target.id,
      story: {
        id: access.story.id,
        user_id:
          access.story.user_id || null,
        author_id:
          access.story.author_id || null,
        author_page:
          authorPage,
        title:
          access.story.title || '',
      },
      episode_id:
        root.episode_id || null,
      episode,
      root_comment:
        rootComment,
    })
  } catch (error) {
    console.error(
      'GET COMMENT THREAD ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load comment thread',
      error: error.message,
    })
  }
}

export async function getStoryCommentEpisodeOptions(req, res) {
  try {
    const storyId = String(req.params.storyId || '').trim()
    const userId = getRequestUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }
    if (!storyId) {
      return res.status(400).json({ ok: false, message: 'Story id is required' })
    }

    const access = await canModerateStory(storyId, userId)
    if (!access.ok || (!access.isAuthor && !access.isAdmin)) {
      return res.status(403).json({ ok: false, message: 'Author access is required' })
    }

    const { data, error } = await supabase
      .from('episodes')
      .select('id,story_id,title,episode_number')
      .eq('story_id', storyId)
      .is('deleted_at', null)
      .order('episode_number', { ascending: true })

    if (error) throw error
    return res.status(200).json({ ok: true, episodes: data || [] })
  } catch (error) {
    console.error('GET STORY COMMENT EPISODES ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to load episode list' })
  }
}

export async function getStoryComments(
  req,
  res
) {
  try {
    const storyId =
      String(
        req.params.storyId || ''
      ).trim()
    const page =
      Math.max(
        1,
        Number(
          req.query.page || 1
        )
      )
    const limit =
      Math.min(
        30,
        Math.max(
          1,
          Number(
            req.query.limit || 20
          )
        )
      )
    const replyLimit =
      Math.min(
        10,
        Math.max(
          1,
          Number(
            req.query.reply_limit || 5
          )
        )
      )
    const sort =
      String(
        req.query.sort || 'newest'
      )
        .trim()
        .toLowerCase()
    const userId =
      getRequestUserId(req)
    const story =
      await getStory(storyId)

    if (!story) {
      return res.status(404).json({
        ok: false,
        message:
          'Story not found',
      })
    }

    const result =
      await loadComments({
        storyId,
        story,
        page,
        limit,
        replyLimit,
        sort,
        userId,
      })

    return res.status(200).json({
      ok: true,
      comments:
        result.comments,
      page,
      limit,
      total:
        result.total,
      has_more:
        page * limit
        < result.total,
    })
  } catch (error) {
    console.error(
      'GET STORY COMMENTS ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load comments',
      error: error.message,
    })
  }
}

export async function getEpisodeComments(
  req,
  res
) {
  try {
    const episodeId =
      String(
        req.params.episodeId || ''
      ).trim()
    const page =
      Math.max(
        1,
        Number(
          req.query.page || 1
        )
      )
    const limit =
      Math.min(
        30,
        Math.max(
          5,
          Number(
            req.query.limit || 20
          )
        )
      )
    const replyLimit =
      Math.min(
        10,
        Math.max(
          1,
          Number(
            req.query.reply_limit || 5
          )
        )
      )
    const sort =
      String(
        req.query.sort || 'newest'
      )
        .trim()
        .toLowerCase()
    const userId =
      getRequestUserId(req)
    const episode =
      await getEpisode(episodeId)

    if (!episode) {
      return res.status(404).json({
        ok: false,
        message:
          'Episode not found',
      })
    }

    const result =
      await loadComments({
        storyId:
          episode.story_id,
        episodeId,
        page,
        limit,
        replyLimit,
        sort,
        userId,
      })

    return res.status(200).json({
      ok: true,
      comments:
        result.comments,
      page,
      limit,
      total:
        result.total,
      has_more:
        page * limit
        < result.total,
    })
  } catch (error) {
    console.error(
      'GET EPISODE COMMENTS ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load episode comments',
      error: error.message,
    })
  }
}

const COMMENT_EVENT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function normalizeCommentEventId(value) {
  const eventId =
    String(value || '').trim()

  if (!eventId) {
    return {
      valid: true,
      value: null,
    }
  }

  return {
    valid:
      COMMENT_EVENT_ID_PATTERN.test(
        eventId
      ),
    value:
      COMMENT_EVENT_ID_PATTERN.test(
        eventId
      )
        ? eventId
        : null,
  }
}

function normalizeCommentOccurredAt(value) {
  const timestamp =
    Date.parse(
      String(value || '')
    )

  if (!Number.isFinite(timestamp)) {
    return null
  }

  return new Date(
    timestamp
  ).toISOString()
}

async function createComment({
  story,
  episodeId = null,
  userId,
  text,
  parentId,
  clientEventId = null,
  occurredAt = null,
}) {
  if (parentId) {
    const parent =
      await getComment(parentId)

    const sameStory =
      parent &&
      String(
        parent.story_id
      ) === String(story.id)

    const sameEpisode =
      episodeId
        ? String(
            parent?.episode_id || ''
          ) === String(episodeId)
        : !parent?.episode_id

    if (
      !sameStory ||
      !sameEpisode
    ) {
      return {
        errorResponse: {
          status: 400,
          message:
            'Parent comment is not valid',
        },
      }
    }
  }

  const shouldProtect =
    Boolean(story.author_id) &&
    String(story.user_id || '') !==
      String(userId)

  const wordFilters =
    shouldProtect
      ? await findAuthorWordFiltersInComment({
          authorPageId:
            story.author_id,
          authorUserId:
            story.user_id,
          text,
        })
      : {
          autoHideWords: [],
          blockedWords: [],
        }

  if (
    wordFilters.blockedWords.length
  ) {
    return {
      errorResponse: {
        status: 400,
        ...authorBlockedCommentPayload(
          wordFilters.blockedWords
        ),
      },
    }
  }

  const matchedWords =
    wordFilters.autoHideWords

  const isAutoHidden =
    matchedWords.length > 0

  const createResult =
    await enqueueCommentCreate({
      storyId:
        story.id,
      episodeId:
        episodeId || null,
      userId,
      parentId:
        parentId || null,
      text,
      isHidden:
        isAutoHidden,
      clientEventId,
      occurredAt,
    })

  const commentId =
    createResult?.comment_id

  if (!commentId) {
    throw new Error(
      'Comment was not created'
    )
  }

  const duplicate =
    Boolean(
      createResult?.duplicate
    )

  const commentCount =
    Math.max(
      0,
      Number(
        createResult
          ?.comment_count ??
        story.total_comments ??
        0
      )
    )

  const data =
    createResult?.comment

  if (!data?.id) {
    throw new Error(
      'Created comment was not found'
    )
  }

  if (
    Boolean(data.is_hidden)
  ) {
    if (!duplicate) {
      try {
        await saveAuthorHiddenCommentReview({
          authorPageId:
            story.author_id,
          authorUserId:
            story.user_id,
          commentId:
            data.id,
          storyId:
            story.id,
          episodeId:
            episodeId || null,
          readerUserId:
            userId,
          text,
          matchedWords,
        })
      } catch (reviewError) {
        await supabase
          .from('comments')
          .delete()
          .eq('id', data.id)

        throw reviewError
      }
    }

    return {
      duplicate,
      commentCount,
      hiddenResponse: {
        ...authorHiddenCommentPayload(
          matchedWords
        ),
        comment_id:
          data.id,
        comment_count:
          commentCount,
        duplicate,
        occurred_at:
          data.occurred_at ||
          data.created_at,
        processed_at:
          data.processed_at ||
          data.updated_at ||
          data.created_at,
      },
    }
  }

  const isOwner =
    String(
      story.user_id || ''
    ) === String(userId)

  const reader =
    publicUser(data.user)

  if (
    !duplicate &&
    !isOwner &&
    story.author_id
  ) {
    const targetUrl =
      episodeId
        ? `/story/${story.id}/episode/${episodeId}?comment=${data.id}`
        : `/story/${story.id}?comment=${data.id}`

    const sourceKey =
      episodeId
        ? `episode-comment:${data.id}`
        : `story-comment:${data.id}`

    await Promise.all([
      incrementAuthorPageAnalytics(
        story.author_id,
        'comments'
      ),
      incrementAuthorPageAnalytics(
        story.author_id,
        'interactions'
      ),
      createAuthorStoryNotificationSafely({
        authorId:
          story.author_id,
        type:
          'comment',
        title:
          `${reader.name} ${
            parentId
              ? 'replied on'
              : 'commented on'
          } ${
            story.title ||
            'your story'
          }`,
        message:
          text,
        targetUrl,
        sourceKey,
        metadata: {
          story_id:
            story.id,
          episode_id:
            episodeId || null,
          comment_id:
            data.id,
          parent_id:
            parentId,
          reader_id:
            userId,
          reader_name:
            reader.name,
          reader_username:
            reader.username,
          reader_avatar_url:
            reader.avatar_url,
          occurred_at:
            data.occurred_at ||
            data.created_at,
        },
      }),
    ])
  }

  const authorPage =
    isOwner
      ? await getAuthorCommentProfile(
          story.user_id
        )
      : null

  return {
    duplicate,
    commentCount,
    comment:
      publicComment(
        data,
        new Map(),
        {
          story,
          authorPage,
        }
      ),
  }
}

export async function createStoryComment(
  req,
  res
) {
  try {
    const storyId =
      String(
        req.params.storyId || ''
      ).trim()

    const userId =
      req.user?.user_id

    const text =
      normalizeText(
        req.body.text
      )

    const parentId =
      String(
        req.body.parent_id ||
        req.body.parentId ||
        ''
      ).trim() || null

    const clientEvent =
      normalizeCommentEventId(
        req.body.client_event_id ||
        req.body.clientEventId
      )

    const occurredAt =
      normalizeCommentOccurredAt(
        req.body.occurred_at ||
        req.body.occurredAt
      )

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message:
          'Unauthorized',
      })
    }

    if (!clientEvent.valid) {
      return res.status(400).json({
        ok: false,
        message:
          'Invalid client event id',
      })
    }

    const readerCommentBlock =
      await getActiveReaderCommentBlock(
        userId
      )

    if (readerCommentBlock) {
      return res
        .status(403)
        .json(
          readerCommentBlockedPayload(
            readerCommentBlock
          )
        )
    }

    if (!text) {
      return res.status(400).json({
        ok: false,
        message:
          'Comment text is required',
      })
    }

    const story =
      await getStory(storyId)

    if (!story) {
      return res.status(404).json({
        ok: false,
        message:
          'Story not found',
      })
    }

    const authorReaderBlock =
      await getActiveAuthorReaderBlock({
        authorPageId:
          story.author_id,
        authorUserId:
          story.user_id,
        storyId:
          story.id,
        readerUserId:
          userId,
      })

    if (authorReaderBlock) {
      res.setHeader(
        'Retry-After',
        String(
          authorReaderBlock
            .retry_after_seconds
        )
      )

      return res.status(403).json(
        authorReaderBlockedPayload(
          authorReaderBlock
        )
      )
    }

    const storyBan =
      await getActiveStoryCommentBan(
        storyId,
        userId
      )

    if (storyBan) {
      return sendStoryBanResponse(
        res,
        storyBan
      )
    }

    const result =
      await createComment({
        story,
        userId,
        text,
        parentId,
        clientEventId:
          clientEvent.value,
        occurredAt,
      })

    if (result.errorResponse) {
      const {
        status,
        ...payload
      } = result.errorResponse

      return res
        .status(status)
        .json({
          ok: false,
          ...payload,
        })
    }

    if (result.hiddenResponse) {
      return res.status(202).json(
        result.hiddenResponse
      )
    }

    return res
      .status(
        result.duplicate
          ? 200
          : 201
      )
      .json({
        ok: true,
        duplicate:
          Boolean(
            result.duplicate
          ),
        comment:
          result.comment,
        comment_count:
          result.commentCount,
      })
  } catch (error) {
    console.error(
      'CREATE STORY COMMENT ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to create comment',
      error:
        error.message,
    })
  }
}

export async function createEpisodeComment(
  req,
  res
) {
  try {
    const episodeId =
      String(
        req.params.episodeId || ''
      ).trim()

    const userId =
      req.user?.user_id

    const text =
      normalizeText(
        req.body.text
      )

    const parentId =
      String(
        req.body.parent_id ||
        req.body.parentId ||
        ''
      ).trim() || null

    const clientEvent =
      normalizeCommentEventId(
        req.body.client_event_id ||
        req.body.clientEventId
      )

    const occurredAt =
      normalizeCommentOccurredAt(
        req.body.occurred_at ||
        req.body.occurredAt
      )

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message:
          'Unauthorized',
      })
    }

    if (!clientEvent.valid) {
      return res.status(400).json({
        ok: false,
        message:
          'Invalid client event id',
      })
    }

    const readerCommentBlock =
      await getActiveReaderCommentBlock(
        userId
      )

    if (readerCommentBlock) {
      return res
        .status(403)
        .json(
          readerCommentBlockedPayload(
            readerCommentBlock
          )
        )
    }

    if (!text) {
      return res.status(400).json({
        ok: false,
        message:
          'Comment text is required',
      })
    }

    const episode =
      await getEpisode(
        episodeId
      )

    if (!episode) {
      return res.status(404).json({
        ok: false,
        message:
          'Episode not found',
      })
    }

    const story =
      await getStory(
        episode.story_id
      )

    if (!story) {
      return res.status(404).json({
        ok: false,
        message:
          'Story not found',
      })
    }

    const authorReaderBlock =
      await getActiveAuthorReaderBlock({
        authorPageId:
          story.author_id,
        authorUserId:
          story.user_id,
        storyId:
          story.id,
        readerUserId:
          userId,
      })

    if (authorReaderBlock) {
      res.setHeader(
        'Retry-After',
        String(
          authorReaderBlock
            .retry_after_seconds
        )
      )

      return res.status(403).json(
        authorReaderBlockedPayload(
          authorReaderBlock
        )
      )
    }

    const storyBan =
      await getActiveStoryCommentBan(
        episode.story_id,
        userId
      )

    if (storyBan) {
      return sendStoryBanResponse(
        res,
        storyBan
      )
    }

    const result =
      await createComment({
        story,
        episodeId,
        userId,
        text,
        parentId,
        clientEventId:
          clientEvent.value,
        occurredAt,
      })

    if (result.errorResponse) {
      const {
        status,
        ...payload
      } = result.errorResponse

      return res
        .status(status)
        .json({
          ok: false,
          ...payload,
        })
    }

    if (result.hiddenResponse) {
      return res.status(202).json(
        result.hiddenResponse
      )
    }

    return res
      .status(
        result.duplicate
          ? 200
          : 201
      )
      .json({
        ok: true,
        duplicate:
          Boolean(
            result.duplicate
          ),
        comment:
          result.comment,
        comment_count:
          result.commentCount,
      })
  } catch (error) {
    console.error(
      'CREATE EPISODE COMMENT ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to create episode comment',
      error:
        error.message,
    })
  }
}


export async function toggleCommentLike(
  req,
  res
) {
  try {
    const commentId =
      String(
        req.params.commentId || ''
      ).trim()
    const userId =
      req.user?.user_id
    const reactionType =
      normalizeReactionType(
        req.body?.reaction_type
      )

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const comment =
      await getComment(commentId)

    if (
      !comment ||
      comment.is_hidden
    ) {
      return res.status(404).json({
        ok: false,
        message:
          'Comment not found',
      })
    }

    const {
      data: existingLike,
      error: lookupError,
    } = await supabase
      .from('comment_likes')
      .select(
        'id, reaction_type'
      )
      .eq(
        'comment_id',
        commentId
      )
      .eq('user_id', userId)
      .maybeSingle()

    if (lookupError) {
      throw lookupError
    }

    let liked = false
    let activeReactionType = null

    if (existingLike?.id) {
      const existingReactionType =
        normalizeReactionType(
          existingLike.reaction_type
        )

      if (
        existingReactionType !==
        reactionType
      ) {
        const { error } =
          await supabase
            .from(
              'comment_likes'
            )
            .update({
              reaction_type:
                reactionType,
            })
            .eq(
              'id',
              existingLike.id
            )

        if (error) throw error

        liked = true
        activeReactionType =
          reactionType
      } else {
        const { error } =
          await supabase
            .from(
              'comment_likes'
            )
            .delete()
            .eq(
              'id',
              existingLike.id
            )

        if (error) throw error
      }
    } else {
      const { error } =
        await supabase
          .from(
            'comment_likes'
          )
          .insert({
            comment_id:
              commentId,
            user_id: userId,
            reaction_type:
              reactionType,
          })

      if (error) throw error

      liked = true
      activeReactionType =
        reactionType
    }

    const {
      count,
      error: countError,
    } = await supabase
      .from('comment_likes')
      .select(
        'id',
        {
          count: 'exact',
          head: true,
        }
      )
      .eq(
        'comment_id',
        commentId
      )

    if (countError) {
      throw countError
    }

    const likes =
      Number(count || 0)

    const { error: updateError } =
      await supabase
        .from('comments')
        .update({
          likes,
          updated_at:
            new Date().toISOString(),
        })
        .eq('id', commentId)
        .is(
          'deleted_at',
          null
        )

    if (updateError) {
      throw updateError
    }

    return res.status(200).json({
      ok: true,
      comment_id: commentId,
      liked,
      reaction_type:
        activeReactionType,
      likes,
    })
  } catch (error) {
    console.error(
      'TOGGLE COMMENT LIKE ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to update reaction',
      error: error.message,
    })
  }
}

export async function updateOwnComment(
  req,
  res
) {
  try {
    const commentId =
      String(
        req.params.commentId || ''
      ).trim()
    const userId =
      req.user?.user_id
    const text =
      normalizeText(req.body.text)

    if (!text) {
      return res.status(400).json({
        ok: false,
        message:
          'Comment text is required',
      })
    }

    const comment =
      await getComment(commentId)

    if (!comment) {
      return res.status(404).json({
        ok: false,
        message:
          'Comment not found',
      })
    }

    if (
      String(comment.user_id)
      !== String(userId)
    ) {
      return res.status(403).json({
        ok: false,
        message:
          'You can only edit your own comment',
      })
    }

    const story =
      await getStory(
        comment.story_id
      )

    if (!story) {
      return res.status(404).json({
        ok: false,
        message:
          'Story not found',
      })
    }

    const shouldProtect =
      Boolean(story.author_id) &&
      String(story.user_id || '') !==
        String(userId)
    const wordFilters = shouldProtect
      ? await findAuthorWordFiltersInComment({
          authorPageId:
            story.author_id,
          authorUserId:
            story.user_id,
          text,
        })
      : {
          autoHideWords: [],
          blockedWords: [],
        }

    if (
      wordFilters.blockedWords.length
    ) {
      return res.status(400).json(
        authorBlockedCommentPayload(
          wordFilters.blockedWords
        )
      )
    }

    const matchedWords =
      wordFilters.autoHideWords
    const isAutoHidden =
      matchedWords.length > 0
    const becameHidden =
      isAutoHidden &&
      !comment.is_hidden

    const { data, error } =
      await supabase
        .from('comments')
        .update({
          text,
          is_hidden:
            Boolean(
              comment.is_hidden
            ) || isAutoHidden,
          updated_at:
            new Date().toISOString(),
        })
        .eq('id', commentId)
        .is(
          'deleted_at',
          null
        )
        .select(
          '*, user:users(id, name, username, avatar_url, role)'
        )
        .single()

    if (error) throw error

    if (isAutoHidden) {
      try {
        await saveAuthorHiddenCommentReview({
          authorPageId:
            story.author_id,
          authorUserId:
            story.user_id,
          commentId:
            data.id,
          storyId:
            story.id,
          episodeId:
            comment.episode_id
            || null,
          readerUserId:
            userId,
          text,
          matchedWords,
        })
      } catch (reviewError) {
        await supabase
          .from('comments')
          .update({
            text:
              comment.text,
            is_hidden:
              Boolean(
                comment.is_hidden
              ),
            updated_at:
              comment.updated_at,
          })
          .eq('id', commentId)
          .is(
            'deleted_at',
            null
          )

        throw reviewError
      }

      if (becameHidden) {
        const {
          error: storyUpdateError,
        } = await supabase
          .from('stories')
          .update({
            total_comments:
              Math.max(
                0,
                Number(
                  story.total_comments
                  || 0
                ) - 1
              ),
            updated_at:
              new Date().toISOString(),
          })
          .eq('id', story.id)

        if (storyUpdateError) {
          console.warn(
            'UPDATE HIDDEN COMMENT COUNT WARNING:',
            storyUpdateError.message
          )
        }
      }

      return res.status(202).json({
        ...authorHiddenCommentPayload(
          matchedWords
        ),
        comment_id:
          data.id,
        comment_count:
          becameHidden
            ? Math.max(
                0,
                Number(
                  story.total_comments
                  || 0
                ) - 1
              )
            : Number(
                story.total_comments
                || 0
              ),
      })
    }

    const authorPage =
      String(story.user_id || '') ===
        String(data.user_id || '')
        ? await getAuthorCommentProfile(
            story.user_id
          )
        : null
    const identity = {
      story,
      authorPage,
    }
    const updatedComment =
      await getPublicComment(
        data.id,
        userId,
        identity
      )
    return res.status(200).json({
      ok: true,
      comment:
        updatedComment
        || publicComment(
          data,
          new Map(),
          identity
        ),
    })
  } catch (error) {
    console.error(
      'UPDATE OWN COMMENT ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to update comment',
      error: error.message,
    })
  }
}

export async function moderateComment(
  req,
  res
) {
  try {
    const commentId =
      String(
        req.params.commentId || ''
      ).trim()
    const userId =
      req.user?.user_id
    const action =
      String(
        req.body.action || ''
      )
        .trim()
        .toLowerCase()

    const comment =
      await getComment(commentId)

    if (!comment) {
      return res.status(404).json({
        ok: false,
        message:
          'Comment not found',
      })
    }

    const permission =
      await canModerateStory(
        comment.story_id,
        userId
      )
    const ownsComment =
      comment.user_id &&
      userId &&
      String(
        comment.user_id
      ) === String(userId)

    if (action === 'delete') {
      if (
        !ownsComment &&
        !permission.ok
      ) {
        return res.status(403).json({
          ok: false,
          message:
            'You cannot delete this comment',
        })
      }

      const actorType =
        ownsComment
          ? 'reader'
          : permission.isAdmin
            ? 'admin'
            : 'author'

      const result =
        await deleteStoryCommentToTrash({
          commentId,
          actorType,
          actorId:
            String(userId),
          reason:
            normalizeText(
              req.body.reason
            ),
        })

      if (!result.ok) {
        const status =
          getCommentTrashStatus(
            result
          )

        if (
          result.retry_after_seconds
        ) {
          res.setHeader(
            'Retry-After',
            String(
              result.retry_after_seconds
            )
          )
        }

        return res
          .status(status)
          .json({
            ok: false,
            code: result.code,
            message:
              getCommentTrashMessage(
                result
              ),
            limit:
              result.limit ?? null,
            used:
              result.used ?? null,
            remaining:
              result.remaining
              ?? null,
            retry_after_seconds:
              result.retry_after_seconds
              ?? 0,
          })
      }

      return res.status(200).json({
        ok: true,
        message:
          'Comment moved to trash',
        comment_id:
          result.comment_id,
        deleted_at:
          result.deleted_at,
        delete_expires_at:
          result.delete_expires_at,
        limit:
          result.limit ?? null,
        used:
          result.used ?? null,
        remaining:
          result.remaining ?? null,
      })
    }

    if (!permission.ok) {
      return res.status(403).json({
        ok: false,
        message:
          'You cannot moderate this comment',
      })
    }

    if (action === 'ban') {
      if (!comment.user_id) {
        return res.status(400).json({
          ok: false,
          message:
            'Comment user is not available',
        })
      }

      const requestedDuration =
        normalizeText(
          req.body.duration
        ) || '24h'

      if (
        !COMMENT_BAN_DURATIONS[
          requestedDuration
        ]
      ) {
        return res.status(400).json({
          ok: false,
          message:
            'Invalid restriction duration',
        })
      }

      const {
        duration,
        expiresAt,
      } = durationToExpiresAt(
        requestedDuration
      )
      const reason =
        normalizeText(
          req.body.reason
        )

      const { error } =
        await supabase
          .from('comment_bans')
          .upsert({
            story_id:
              comment.story_id,
            user_id:
              comment.user_id,
            banned_by_user_id:
              userId,
            reason:
              encodeBanReason(
                reason,
                expiresAt
              ),
          }, {
            onConflict:
              'story_id,user_id',
          })

      if (error) throw error

      return res.status(200).json({
        ok: true,
        message:
          `User restricted from commenting for ${duration}`,
        duration,
        restriction_until:
          expiresAt,
      })
    }

    const updateData = {
      updated_at:
        new Date().toISOString(),
    }

    if (action === 'hide') {
      updateData.is_hidden = true
    }
    if (action === 'unhide') {
      updateData.is_hidden = false
    }
    if (action === 'pin') {
      updateData.is_pinned = true
    }
    if (action === 'unpin') {
      updateData.is_pinned = false
    }
    if (action === 'spoiler') {
      updateData.is_spoiler = true
    }
    if (action === 'unspoiler') {
      updateData.is_spoiler = false
    }

    if (
      Object.keys(
        updateData
      ).length <= 1
    ) {
      return res.status(400).json({
        ok: false,
        message:
          'Action is not valid',
      })
    }

    const { data, error } =
      await supabase
        .from('comments')
        .update(updateData)
        .eq('id', commentId)
        .is(
          'deleted_at',
          null
        )
        .select(
          '*, user:users(id, name, username, avatar_url, role)'
        )
        .single()

    if (error) throw error

    const visibilityChanged =
      (
        action === 'hide' &&
        !comment.is_hidden
      ) ||
      (
        action === 'unhide' &&
        Boolean(comment.is_hidden)
      )

    if (visibilityChanged) {
      const currentCount = Number(
        permission.story?.total_comments || 0
      )
      const nextCount = Math.max(
        0,
        currentCount +
          (action === 'hide' ? -1 : 1)
      )

      const {
        error: storyUpdateError,
      } = await supabase
        .from('stories')
        .update({
          total_comments: nextCount,
          updated_at:
            new Date().toISOString(),
        })
        .eq(
          'id',
          comment.story_id
        )

      if (storyUpdateError) {
        throw storyUpdateError
      }
    }

    const authorPage =
      String(
        permission.story?.user_id || ''
      ) === String(
        data.user_id || ''
      )
        ? await getAuthorCommentProfile(
            permission.story.user_id
          )
        : null
    const identity = {
      story:
        permission.story || null,
      authorPage,
    }
    const updatedComment =
      await getPublicComment(
        data.id,
        userId,
        identity
      )

    return res.status(200).json({
      ok: true,
      comment:
        updatedComment
        || publicComment(
          data,
          new Map(),
          identity
        ),
    })
  } catch (error) {
    console.error(
      'MODERATE COMMENT ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to moderate comment',
      error: error.message,
    })
  }
}

async function fetchStoryMap(
  storyIds
) {
  const ids = [
    ...new Set(
      (storyIds || [])
        .filter(Boolean)
    ),
  ]

  if (!ids.length) {
    return new Map()
  }

  const { data, error } =
    await supabase
      .from('stories')
      .select(
        'id, title, cover_url, user_id, author_id'
      )
      .in('id', ids)

  if (error) throw error

  return new Map(
    (data || []).map(
      (story) => [
        story.id,
        story,
      ]
    )
  )
}

async function fetchAuthorCommentProfileMap(
  stories
) {
  const userIds = [
    ...new Set(
      (stories || [])
        .map((story) =>
          story?.user_id
        )
        .filter(Boolean)
        .map(String)
    ),
  ]

  if (!userIds.length) {
    return new Map()
  }

  const { data, error } =
    await supabase
      .from('author_pages')
      .select(
        'id, user_id, page_name, page_username, avatar_url'
      )
      .in('user_id', userIds)

  if (error) throw error

  return new Map(
    (data || []).map(
      (page) => [
        String(page.user_id),
        page,
      ]
    )
  )
}

function publicMyCommentActivity(
  comment,
  storyMap,
  authorProfileMap,
  type,
  viewerUserId
) {
  const story =
    storyMap.get(
      comment.story_id
    ) || null
  const isOwnComment =
    String(
      comment.user_id || ''
    ) === String(
      viewerUserId || ''
    )
  const isAuthorComment =
    Boolean(
      story?.user_id &&
      comment.user_id &&
      String(story.user_id) ===
        String(comment.user_id)
    )
  const authorPage =
    isAuthorComment
      ? authorProfileMap.get(
          String(story.user_id)
        ) || null
      : null
  const user =
    isAuthorComment
      ? publicAuthorUser(
          comment.user,
          authorPage
        )
      : publicUser(
          comment.user
        )

  return {
    id: comment.id,
    activity_type: type,
    story_id:
      comment.story_id,
    episode_id:
      comment.episode_id || null,
    parent_id:
      comment.parent_id,
    user_id:
      comment.user_id || null,
    user,
    actor_type:
      isAuthorComment
        ? 'author'
        : 'reader',
    profile_type:
      isAuthorComment
        ? 'author'
        : 'reader',
    is_author_comment:
      isAuthorComment,
    is_own_comment:
      isOwnComment,
    text: comment.text,
    message: comment.text,
    link:
      comment.episode_id
        ? `/story/${comment.story_id}/episode/${comment.episode_id}?comment=${comment.id}`
        : `/story/${comment.story_id}?comment=${comment.id}`,
    is_hidden:
      Boolean(
        comment.is_hidden
      ),
    is_read:
      type === 'story'
        ? (
            isOwnComment ||
            Boolean(
              comment.author_read_at
            )
          )
        : true,
    notification_id: null,
    created_at:
      comment.created_at,
    updated_at:
      comment.updated_at,
    story,
  }
}

export async function markMyAuthorCommentRead(
  req,
  res
) {
  try {
    const userId =
      req.user?.user_id
    const commentId =
      String(
        req.params.commentId || ''
      ).trim()

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!commentId) {
      return res.status(400).json({
        ok: false,
        message: 'Comment id is required',
      })
    }

    const comment =
      await getComment(commentId)

    if (!comment) {
      return res.status(404).json({
        ok: false,
        message: 'Comment not found',
      })
    }

    const access =
      await canModerateStory(
        comment.story_id,
        userId
      )

    if (!access.isAuthor) {
      return res.status(403).json({
        ok: false,
        message:
          'Author access is required',
      })
    }

    const readAt =
      new Date().toISOString()

    const { error } =
      await supabase
        .from('comments')
        .update({
          author_read_at: readAt,
        })
        .eq('id', commentId)
        .is('deleted_at', null)

    if (error) throw error

    return res.status(200).json({
      ok: true,
      comment_id: commentId,
      is_read: true,
      author_read_at: readAt,
    })
  } catch (error) {
    console.error(
      'MARK AUTHOR COMMENT READ ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to mark comment as read',
      error: error.message,
    })
  }
}

export async function getMyCommentActivities(
  req,
  res
) {
  try {
    const userId =
      req.user?.user_id
    const filter =
      String(
        req.query.filter || 'mine'
      )
        .trim()
        .toLowerCase()
    const requestedPage =
      Number(req.query.page || 1)
    const requestedLimit =
      Number(req.query.limit || 20)
    const page =
      Number.isFinite(requestedPage)
        ? Math.max(
            1,
            Math.floor(requestedPage)
          )
        : 1
    const limit =
      Number.isFinite(requestedLimit)
        ? Math.min(
            30,
            Math.max(
              1,
              Math.floor(requestedLimit)
            )
          )
        : 20

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    let user = null
let ownedStories = []

const needsUser = filter === 'mentions'
const needsOwnedStories = filter === 'story'

markRequestDiagnostic({
  feature: 'comment_activities',
  activity_filter: ['mine', 'all', 'story', 'replies', 'mentions'].includes(filter) ? filter : 'other',
  user_lookup_required: needsUser,
  owned_stories_lookup_required: needsOwnedStories,
})

if (needsUser) {
  const { data, error } = await supabase
    .from('users')
    .select('id, username, name')
    .eq('id', userId)
    .maybeSingle()

  if (error) throw error
  user = data
}

if (needsOwnedStories) {
  const { data, error } = await supabase
    .from('stories')
    .select('id')
    .eq('user_id', userId)

  if (error) throw error
  ownedStories = data || []
}

    const ownedStoryIds =
      (ownedStories || [])
        .map((item) => item.id)
        .filter(Boolean)


    let activities = []
    let hasMore = false

    if (filter === 'replies') {
      const {
        data: parents,
        error: parentError,
      } = await supabase
        .from('comments')
        .select('id')
        .eq('user_id', userId)
        .eq(
          'is_hidden',
          false
        )
        .is(
          'deleted_at',
          null
        )
        .limit(300)

      if (parentError) {
        throw parentError
      }

      const parentIds =
        (parents || []).map(
          (item) => item.id
        )

      if (parentIds.length) {
        const {
          data,
          error,
        } = await supabase
          .from('comments')
          .select(
            'id, story_id, episode_id, user_id, parent_id, text, is_hidden, created_at, updated_at, user:users(id, name, username, avatar_url, role)'
          )
          .in(
            'parent_id',
            parentIds
          )
          .neq(
            'user_id',
            userId
          )
          .eq(
            'is_hidden',
            false
          )
          .is(
            'deleted_at',
            null
          )
          .order(
            'created_at',
            { ascending: false }
          )
          .limit(80)

        if (error) throw error

        activities = data || []
      }
    } else if (filter === 'story') {
      if (ownedStoryIds.length) {
        const from =
          (page - 1) * limit
        const to =
          from + limit

        const {
          data,
          error,
        } = await supabase
          .from('comments')
          .select(
            'id, story_id, episode_id, user_id, parent_id, text, is_hidden, author_read_at, created_at, updated_at, user:users(id, name, username, avatar_url, role)'
          )
          .in(
            'story_id',
            ownedStoryIds
          )
          .eq(
            'is_hidden',
            false
          )
          .is(
            'deleted_at',
            null
          )
          .order(
            'created_at',
            { ascending: false }
          )
          .range(from, to)

        if (error) throw error

        const rows = data || []
        hasMore =
          rows.length > limit
        activities =
          rows.slice(0, limit)
      }
    } else if (
      filter === 'mentions'
    ) {
      const username =
        String(
          user?.username || ''
        ).trim()

      if (username) {
        const {
          data,
          error,
        } = await supabase
          .from('comments')
          .select(
            'id, story_id, episode_id, user_id, parent_id, text, is_hidden, created_at, updated_at, user:users(id, name, username, avatar_url, role)'
          )
          .ilike(
            'text',
            `%@${username}%`
          )
          .neq(
            'user_id',
            userId
          )
          .eq(
            'is_hidden',
            false
          )
          .is(
            'deleted_at',
            null
          )
          .order(
            'created_at',
            { ascending: false }
          )
          .limit(80)

        if (error) throw error

        activities = data || []
      }
    } else {
      const {
        data,
        error,
      } = await supabase
        .from('comments')
        .select(
          'id, story_id, episode_id, user_id, parent_id, text, is_hidden, created_at, updated_at, user:users(id, name, username, avatar_url, role)'
        )
        .eq('user_id', userId)
        .eq(
          'is_hidden',
          false
        )
        .is(
          'deleted_at',
          null
        )
        .order(
          'created_at',
          { ascending: false }
        )
        .limit(300)

      if (error) throw error

           activities = data || []
    }

    const storyMap =
      await fetchStoryMap(
        activities.map(
          (item) =>
            item.story_id
        )
      )

        if (
      filter !== 'story' &&
      filter !== 'replies' &&
      filter !== 'mentions'
    ) {
      activities = activities
        .filter((item) => {
          const story = storyMap.get(item.story_id)

          return !story?.user_id ||
            String(story.user_id) !== String(userId)
        })
        .slice(0, 80)
    }
    
    const authorCommentStories = activities
      .map((item) => {
        const story = storyMap.get(item.story_id)

        if (
          !story?.user_id ||
          !item.user_id ||
          String(story.user_id) !== String(item.user_id)
        ) {
          return null
        }

        return story
      })
      .filter(Boolean)

    const authorProfileMap =
      await fetchAuthorCommentProfileMap(
        authorCommentStories
      )
    const activityType =
      filter === 'mine'
      || filter === 'all'
        ? 'mine'
        : filter.endsWith('s')
          ? filter.slice(0, -1)
          : filter

    return res.status(200).json({
      ok: true,
      filter,
      page:
        filter === 'story'
          ? page
          : 1,
      limit:
        filter === 'story'
          ? limit
          : activities.length,
      has_more:
        filter === 'story'
          ? hasMore
          : false,
      activities:
        activities.map(
          (item) =>
            publicMyCommentActivity(
              item,
              storyMap,
              authorProfileMap,
              activityType,
              userId
            )
        ),
      counts: {
        all:
          filter === 'all'
            ? activities.length
            : 0,
        mine:
          filter === 'mine'
            ? activities.length
            : 0,
        replies:
          filter === 'replies'
            ? activities.length
            : 0,
        mentions:
          filter === 'mentions'
            ? activities.length
            : 0,
      },
    })
  } catch (error) {
    console.error(
      'GET MY COMMENT ACTIVITIES ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to load comment activity',
      error: error.message,
    })
  }
}
