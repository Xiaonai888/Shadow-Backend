import { supabase } from '../config/supabase.js'

const REPLY_BATCH_QUEUE_LIMIT = 200
const replyBatchQueues = new Map()

function clean(value) {
  return String(value || '').trim()
}

function batchKey({
  storyId,
  episodeId,
  page,
  limit,
}) {
  return [
    clean(storyId),
    clean(episodeId) || 'story',
    Math.max(1, Number(page || 1)),
    Math.max(1, Number(limit || 5)),
  ].join(':')
}

async function loadSingleReplyPage({
  parentId,
  storyId,
  episodeId = null,
  page = 1,
  limit = 5,
}) {
  const safePage = Math.max(
    1,
    Number(page || 1)
  )
  const safeLimit = Math.max(
    1,
    Number(limit || 5)
  )
  const from =
    (safePage - 1) * safeLimit
  const to =
    from + safeLimit - 1

  let query = supabase
    .from('comments')
    .select(
      '*, user:users(id, name, username, avatar_url, role)',
      { count: 'exact' }
    )
    .eq('story_id', storyId)
    .eq('is_hidden', false)
    .is('deleted_at', null)
    .eq('parent_id', parentId)
    .order(
      'created_at',
      { ascending: true }
    )
    .order('id', { ascending: true })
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

  const {
    data,
    error,
    count,
  } = await query

  if (error) throw error

  const rows = data || []
  const total = Number(count || 0)

  return {
    rows,
    total,
    page: safePage,
    limit: safeLimit,
    hasMore:
      safePage * safeLimit < total,
  }
}

async function loadBatch({
  entries,
  storyId,
  episodeId,
  page,
  limit,
}) {
  const parentIds = [
    ...new Set(
      entries
        .map((entry) =>
          clean(entry.parentId)
        )
        .filter(Boolean)
    ),
  ]

  const { data, error } = await supabase.rpc(
    'shadow_comment_reply_page_batch_v1',
    {
      p_story_id: storyId,
      p_episode_id: episodeId,
      p_parent_ids: parentIds,
      p_page: page,
      p_limit: limit,
    }
  )

  if (error) throw error

  if (!Array.isArray(data) || data.length !== parentIds.length) {
    throw new Error('Invalid comment reply batch response')
  }

  const expectedParents = new Set(parentIds)
  const resultMap = new Map()

  for (const item of data) {
    const parentId = clean(item?.parent_id)
    const total = item?.total
    const rows = item?.rows

    if (
      !expectedParents.has(parentId) ||
      resultMap.has(parentId) ||
      !Number.isSafeInteger(total) ||
      total < 0 ||
      !Array.isArray(rows) ||
      rows.length !== Math.min(limit, Math.max(0, total - (page - 1) * limit)) ||
      rows.some(row =>
        !row?.id ||
        clean(row.parent_id) !== parentId ||
        clean(row.story_id) !== storyId ||
        (clean(row.episode_id) || null) !== episodeId ||
        row.is_hidden !== false ||
        row.deleted_at !== null
      ) ||
      new Set(rows.map(row => row.id)).size !== rows.length
    ) {
      throw new Error('Invalid comment reply page')
    }

    resultMap.set(parentId, {
      rows,
      total,
      page,
      limit,
      hasMore: page * limit < total,
    })
  }

  return resultMap
}

async function flushReplyBatch(key) {
  const queue =
    replyBatchQueues.get(key)

  if (!queue) return

  replyBatchQueues.delete(key)

  const {
    entries,
    storyId,
    episodeId,
    page,
    limit,
  } = queue

  try {
    const resultMap =
      await loadBatch({
        entries,
        storyId,
        episodeId,
        page,
        limit,
      })

    for (const entry of entries) {
      entry.resolve(
        resultMap.get(
          clean(entry.parentId)
        ) || {
          rows: [],
          total: 0,
          page,
          limit,
          hasMore: false,
        }
      )
    }
  } catch {
    const fallbackByParent = new Map()

    await Promise.all(
      entries.map(
        async (entry) => {
          try {
            const parentId = clean(entry.parentId)

            if (!fallbackByParent.has(parentId)) {
              fallbackByParent.set(parentId, loadSingleReplyPage({
                parentId,
                storyId,
                episodeId,
                page,
                limit,
              }))
            }

            entry.resolve(await fallbackByParent.get(parentId))
          } catch (error) {
            entry.reject(error)
          }
        }
      )
    )
  }
}

export function loadBatchedReplyPage({
  parentId,
  storyId,
  episodeId = null,
  page = 1,
  limit = 5,
}) {
  const safeParentId =
    clean(parentId)
  const safeStoryId =
    clean(storyId)
  const safeEpisodeId =
    clean(episodeId) || null
  const safePage = Math.max(
    1,
    Number(page || 1)
  )
  const safeLimit = Math.max(
    1,
    Number(limit || 5)
  )

  if (
    !safeParentId ||
    !safeStoryId
  ) {
    return Promise.resolve({
      rows: [],
      total: 0,
      page: safePage,
      limit: safeLimit,
      hasMore: false,
    })
  }

  if (!Number.isSafeInteger(safePage) || safePage > 2147483647 ||
      !Number.isSafeInteger(safeLimit) || safeLimit > 20) {
    return Promise.reject(new TypeError('Invalid comment reply pagination'))
  }

  const key = batchKey({
    storyId: safeStoryId,
    episodeId:
      safeEpisodeId,
    page: safePage,
    limit: safeLimit,
  })

  return new Promise(
    (resolve, reject) => {
      let queue =
        replyBatchQueues.get(key)

      if (!queue) {
        queue = {
          storyId: safeStoryId,
          episodeId:
            safeEpisodeId,
          page: safePage,
          limit: safeLimit,
          entries: [],
          scheduled: false,
        }
        replyBatchQueues.set(
          key,
          queue
        )
      }

      if (
        queue.entries.length >=
        REPLY_BATCH_QUEUE_LIMIT
      ) {
        void loadSingleReplyPage({
          parentId:
            safeParentId,
          storyId:
            safeStoryId,
          episodeId:
            safeEpisodeId,
          page: safePage,
          limit: safeLimit,
        }).then(
          resolve,
          reject
        )
        return
      }

      queue.entries.push({
        parentId:
          safeParentId,
        resolve,
        reject,
      })

      if (!queue.scheduled) {
        queue.scheduled = true

        queueMicrotask(() => {
          void flushReplyBatch(key)
        })
      }
    }
  )
}
