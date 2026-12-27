import jwt from 'jsonwebtoken'
import { supabase } from '../config/supabase.js'
import { incrementAuthorPageAnalytics } from '../services/authorAnalytics.service.js'
import { recordReaderBoostInterest } from '../services/boostAnalyticsTracking.service.js'
import {
  getCachedMyAuthorPage,
  invalidateMyAuthorPageCache,
} from '../services/myAuthorPageCache.service.js'
import {
  createAuthorPageNotificationSafely,
  deleteAuthorPageNotificationBySourceKeySafely,
} from '../services/authorPageNotifications.service.js'
import {
  applyAdultStoryVisibility,
  getReaderAgeAccess,
} from '../services/storyAgeAccess.service.js'
import {
  readPublicIncomeProtection,
} from '../services/authorIncomeProtectionContext.service.js'

function normalizePageUsername(username) {
  return String(username || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
}
function isValidPageUsername(username) {
  return /^[a-z0-9_]+$/.test(username)
}

function publicAuthorPage(page) {
  if (!page) return null

  return {
    id: page.id,
    user_id: page.user_id,
    page_name: page.page_name,
    page_username: page.page_username,
    page_slug: page.page_slug,
    bio: page.bio,
    avatar_url: page.avatar_url,
    cover_url: page.cover_url,
    slide_urls: Array.isArray(page.slide_urls) ? page.slide_urls : [],
profile_details: page.profile_details || {},
status: page.status,
    total_stories: page.total_stories,
    total_followers: page.total_followers,
    created_at: page.created_at,
    updated_at: page.updated_at,
  }
}

function publicAuthorWork(story) {
  if (!story) return null

  return {
    id: story.id,
    author_id: story.author_id,
    user_id: story.user_id,
    title: story.title,
    story_language: story.story_language,
    main_genre: story.main_genre,
    story_status: story.story_status || 'New',
    tags: story.tags || [],
    description: story.description,
    is_adult: story.is_adult,
    cover_url: story.cover_url,
    status: story.status,
    access_type: story.access_type || 'free',
    total_episodes: Number(story.total_episodes || 0),
    total_views: Number(story.total_views || 0),
    total_likes: Number(story.total_likes || 0),
    total_comments: Number(story.total_comments || 0),
    created_at: story.created_at,
    updated_at: story.updated_at,
  }
}

async function getAuthorPageWorks(
  authorPageId,
  canViewAdultStories = false
) {
  if (!authorPageId) return []

  let query = supabase
    .from('stories')
    .select(
      'id, author_id, user_id, title, story_language, main_genre, story_status, tags, description, is_adult, cover_url, status, access_type, total_episodes, total_views, total_likes, total_comments, created_at, updated_at'
    )
    .eq('author_id', authorPageId)
    .eq('status', 'published')
    .is('deleted_at', null)
    .order('updated_at', {
      ascending: false,
    })

  query = applyAdultStoryVisibility(query, {
    can_view_adult_stories:
      canViewAdultStories,
  })

  const { data, error } = await query

  if (error) throw error

  return (data || []).map(publicAuthorWork)
}

function getOptionalUserId(req) {
  try {
    const authHeader = req.headers.authorization || ''
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7)
      : ''

    if (!token) return null

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET
    )

    if (decoded.type !== 'reader') return null

    return decoded.user_id || null
  } catch {
    return null
  }
}

async function getFollowCount(authorPageId) {
  const { count, error } = await supabase
    .from('author_page_follows')
    .select('id', { count: 'exact', head: true })
    .eq('author_page_id', authorPageId)

  if (error) throw error

  return Number(count || 0)
}

async function syncAuthorFollowerCount(authorPageId) {
  const totalFollowers = await getFollowCount(authorPageId)

  const { data, error } = await supabase
    .from('author_pages')
    .update({
      total_followers: totalFollowers,
      updated_at: new Date().toISOString(),
    })
    .eq('id', authorPageId)
    .select()
    .single()

  if (error) throw error

  return data
}

async function getFollowStatus(authorPageId, userId) {
  if (!authorPageId || !userId) return false

  const { data, error } = await supabase
    .from('author_page_follows')
    .select('id')
    .eq('author_page_id', authorPageId)
    .eq('follower_user_id', userId)
    .maybeSingle()

  if (error) throw error

  return Boolean(data)
}

async function getExactAuthorRank(authorPage) {
  if (!authorPage?.id || String(authorPage.status || '').toLowerCase() !== 'active') {
    return null
  }

  const totalFollowers = Number(authorPage.total_followers || 0)
  const updatedAt = authorPage.updated_at || authorPage.created_at || new Date(0).toISOString()

  const [
    greaterFollowersResult,
    sameFollowersNewerResult,
    exactTieEarlierIdResult,
  ] = await Promise.all([
    supabase
      .from('author_pages')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'active')
      .gt('total_followers', totalFollowers),

    supabase
      .from('author_pages')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'active')
      .eq('total_followers', totalFollowers)
      .gt('updated_at', updatedAt),

    supabase
      .from('author_pages')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'active')
      .eq('total_followers', totalFollowers)
      .eq('updated_at', updatedAt)
      .lt('id', authorPage.id),
  ])

  if (greaterFollowersResult.error) throw greaterFollowersResult.error
  if (sameFollowersNewerResult.error) throw sameFollowersNewerResult.error
  if (exactTieEarlierIdResult.error) throw exactTieEarlierIdResult.error

  return (
    Number(greaterFollowersResult.count || 0) +
    Number(sameFollowersNewerResult.count || 0) +
    Number(exactTieEarlierIdResult.count || 0) +
    1
  )
}

export async function getMyAuthorPage(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const includeWorks = String(req.query?.include_works ?? '1') !== '0'
    let payload

    if (includeWorks) {
      payload = await getCachedMyAuthorPage(
        userId,
        async () => {
          const { data, error } = await supabase
            .from('author_pages')
            .select('*')
            .eq('user_id', userId)
            .maybeSingle()

          if (error) throw error

          if (!data) {
            return {
              has_author_page: false,
              author_page: null,
              works: [],
            }
          }

          const [works, rank, incomeProtection] = await Promise.all([
  getAuthorPageWorks(data.id, true),
  getExactAuthorRank(data),
  readPublicIncomeProtection(supabase, data.id),
])

          const authorPage = {
            ...publicAuthorPage({
              ...data,
              total_stories: works.length,
            }),
            rank,
            works,
          }

          return {
  has_author_page: true,
  author_page: authorPage,
  works,
  income_protection: incomeProtection,
}
        }
      )
    } else {
      const { data, error } = await supabase
        .from('author_pages')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle()

      if (error) throw error

      if (!data) {
        payload = {
          has_author_page: false,
          author_page: null,
          works: [],
        }
      } else {
        const [rank, countResult] = await Promise.all([
          getExactAuthorRank(data),
          supabase
            .from('stories')
            .select('id', { count: 'exact', head: true })
            .eq('author_id', data.id)
            .eq('status', 'published')
            .is('deleted_at', null),
        ])

        if (countResult.error) throw countResult.error

        const authorPage = {
          ...publicAuthorPage({
            ...data,
            total_stories: Number(countResult.count || 0),
          }),
          rank,
          works: [],
        }

        payload = {
          has_author_page: true,
          author_page: authorPage,
          works: [],
        }
      }
    }

    res.set('Cache-Control', 'private, no-store')

    return res.status(200).json({
      ok: true,
      ...payload,
    })
  } catch (error) {
    console.error('GET MY AUTHOR PAGE ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to fetch author page',
      error: error.message,
    })
  }
}

export async function getPublicAuthorPage(req, res) {
  try {
    const pageUsername = normalizePageUsername(req.params.pageUsername)
    const userId = getOptionalUserId(req)

    if (!pageUsername) {
      return res.status(400).json({
        ok: false,
        message: 'Page username is required',
      })
    }

    const { data, error } = await supabase
      .from('author_pages')
      .select('*')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (error) throw error

    if (!data) {
      return res.status(404).json({
        ok: false,
        message: 'Author page not found',
      })
    }

    const isOwner = Boolean(userId) && String(data.user_id) === String(userId)
    const canViewAdultStories = true
    const includeWorks = String(req.query.include_works ?? '1') !== '0'

    let worksRequest
    if (includeWorks) {
      worksRequest = getAuthorPageWorks(data.id, canViewAdultStories)
    } else {
      let countQuery = supabase
        .from('stories')
        .select('id', { count: 'exact', head: true })
        .eq('author_id', data.id)
        .eq('status', 'published')
        .is('deleted_at', null)

      worksRequest = applyAdultStoryVisibility(countQuery, {
        can_view_adult_stories: canViewAdultStories,
      })
    }

    const [isFollowing, worksOrCount] = await Promise.all([
      getFollowStatus(data.id, userId),
      worksRequest,
    ])

    if (!includeWorks && worksOrCount.error) throw worksOrCount.error

    const works = includeWorks ? worksOrCount : []
    const totalStories = includeWorks
      ? works.length
      : Number(worksOrCount.count || 0)

    if (!isOwner) {
      await incrementAuthorPageAnalytics(data.id, 'page_views')
    }

    return res.status(200).json({
      ok: true,
      author_page: publicAuthorPage({
        ...data,
        total_stories: totalStories,
      }),
      is_following: isFollowing,
      total_followers: Number(data.total_followers || 0),
      works,
    })
  } catch (error) {
    console.error('GET PUBLIC AUTHOR PAGE ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to fetch author page',
      error: error.message,
    })
  }
}


export async function getAuthorPageWorksPaginated(req, res) {
  try {
    const pageUsername = normalizePageUsername(req.params.pageUsername)
    const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 10))
    const beforeId = String(req.query.before_id || '').trim()
    const includeTotal = req.query.include_total === '1' && !beforeId

    if (!pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page username is required' })
    }

    if (beforeId && !/^[a-zA-Z0-9_-]{1,100}$/.test(beforeId)) {
      return res.status(400).json({ ok: false, message: 'Invalid pagination cursor' })
    }

    const { data: authorPage, error: authorError } = await supabase
      .from('author_pages')
      .select('id, user_id')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (authorError) throw authorError
    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

    const canViewAdultStories = true

    let anchor = null
    if (beforeId) {
      let anchorQuery = supabase
        .from('stories')
        .select('id, updated_at')
        .eq('id', beforeId)
        .eq('author_id', authorPage.id)
        .eq('status', 'published')
        .is('deleted_at', null)

      anchorQuery = applyAdultStoryVisibility(anchorQuery, {
        can_view_adult_stories: canViewAdultStories,
      })

      const { data, error } = await anchorQuery.maybeSingle()
      if (error) throw error
      if (!data?.updated_at || Number.isNaN(new Date(data.updated_at).getTime())) {
        return res.status(400).json({ ok: false, message: 'Pagination cursor no longer available' })
      }
      anchor = data
    }

    let worksQuery = supabase
      .from('stories')
      .select(
        'id, author_id, user_id, title, story_language, main_genre, story_status, tags, description, is_adult, cover_url, status, access_type, total_episodes, total_views, total_likes, total_comments, created_at, updated_at',
        includeTotal ? { count: 'exact' } : {}
      )
      .eq('author_id', authorPage.id)
      .eq('status', 'published')
      .is('deleted_at', null)

    worksQuery = applyAdultStoryVisibility(worksQuery, {
      can_view_adult_stories: canViewAdultStories,
    })

    if (anchor) {
      const timestamp = new Date(anchor.updated_at).toISOString()
      worksQuery = worksQuery.or(
        `updated_at.lt.${timestamp},and(updated_at.eq.${timestamp},id.lt.${beforeId})`
      )
    }

    const { data: rows, error, count } = await worksQuery
      .order('updated_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(limit + 1)

    if (error) throw error

    const visibleRows = (rows || []).slice(0, limit)
    const hasMore = (rows || []).length > limit
    const lastWork = visibleRows[visibleRows.length - 1]

    res.set('Cache-Control', 'private, no-store')
    return res.status(200).json({
      ok: true,
      works: visibleRows.map(publicAuthorWork),
      has_more: hasMore,
      next_before_id: hasMore ? lastWork?.id || null : null,
      total_count: includeTotal ? Number(count || 0) : null,
    })
  } catch (error) {
    console.error('GET AUTHOR PAGE WORKS PAGINATED ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to load author works',
      error: error.message,
    })
  }
}


const TOP_AUTHOR_COUNT_TTL_MS = 15_000
const TOP_AUTHOR_COUNT_CACHE_LIMIT = 64
const topAuthorCountCache = new Map()

async function getTopAuthorStoryCounts(authorPageIds, ageAccess) {
  if (!authorPageIds.length) return new Map()

  const key = JSON.stringify([
    ageAccess?.can_view_adult_stories === true,
    authorPageIds,
  ])

  const now = Date.now()
  const cached = topAuthorCountCache.get(key)

  if (cached?.counts && cached.expiresAt > now) {
    return new Map(cached.counts)
  }

  if (cached?.pending) {
    return new Map(await cached.pending)
  }

  const pending = (async () => {
    let query = supabase
      .from('stories')
      .select('author_id')
      .in('author_id', authorPageIds)
      .eq('status', 'published')
      .is('deleted_at', null)

    query = applyAdultStoryVisibility(query, ageAccess)

    const { data, error } = await query
    if (error) throw error

    const counts = new Map()

    for (const story of data || []) {
      counts.set(
        story.author_id,
        (counts.get(story.author_id) || 0) + 1
      )
    }

    return counts
  })()

  if (topAuthorCountCache.size >= TOP_AUTHOR_COUNT_CACHE_LIMIT) {
    topAuthorCountCache.delete(
      topAuthorCountCache.keys().next().value
    )
  }

  const entry = { pending, counts: null, expiresAt: 0 }
  topAuthorCountCache.set(key, entry)

  try {
    const counts = await pending

    if (topAuthorCountCache.get(key) === entry) {
      entry.counts = counts
      entry.expiresAt = Date.now() + TOP_AUTHOR_COUNT_TTL_MS
      entry.pending = null
    }

    return new Map(counts)
  } catch (error) {
    if (topAuthorCountCache.get(key) === entry) {
      topAuthorCountCache.delete(key)
    }
    throw error
  }
}


export async function getTopAuthorPages(req, res) {
  try {
    const rawLimit = Number(req.query.limit || 20)
    const limit = Math.min(
      100,
      Math.max(
        1,
        Number.isFinite(rawLimit)
          ? Math.floor(rawLimit)
          : 20
      )
    )

    const maxResults = 100
    const maxPage = Math.max(
      1,
      Math.ceil(maxResults / limit)
    )
    const rawPage = Number(req.query.page || 1)
    const page = Math.min(
      maxPage,
      Math.max(
        1,
        Number.isFinite(rawPage)
          ? Math.floor(rawPage)
          : 1
      )
    )

    const offset = (page - 1) * limit
    const remaining = maxResults - offset
    const pageLimit = Math.min(limit, remaining)
    const canHaveMore =
      offset + pageLimit < maxResults
    const rangeEnd = canHaveMore
      ? offset + pageLimit
      : offset + pageLimit - 1

    const userId = getOptionalUserId(req)
    const ageAccess = await getReaderAgeAccess(req)

    const { data: pageRows, error } = await supabase
      .from('author_pages')
      .select(
        'id, user_id, page_name, page_username, page_slug, bio, avatar_url, cover_url, status, total_stories, total_followers, created_at, updated_at'
      )
      .eq('status', 'active')
      .order('total_followers', { ascending: false })
      .order('updated_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, rangeEnd)

    if (error) throw error

    const hasMore =
      canHaveMore &&
      (pageRows || []).length > limit

    const pages = (pageRows || []).slice(
      0,
      pageLimit
    )

    const authorPageIds = pages
      .map((authorPage) => authorPage.id)
      .filter(Boolean)

  
    const storyCountByAuthorId =
      await getTopAuthorStoryCounts(authorPageIds, ageAccess)

    const followingPageIds = new Set()

    if (authorPageIds.length && userId) {
      const { data: follows, error: followsError } =
        await supabase
          .from('author_page_follows')
          .select('author_page_id')
          .in('author_page_id', authorPageIds)
          .eq('follower_user_id', userId)

      if (followsError) throw followsError

      for (const follow of follows || []) {
        followingPageIds.add(follow.author_page_id)
      }
    }


    const authorPages = pages.map(
      (authorPage, index) => ({
        ...publicAuthorPage({
          ...authorPage,
          total_stories: Number(
            storyCountByAuthorId.get(
              authorPage.id
            ) || 0
          ),
        }),
        rank: offset + index + 1,
        is_following:
          followingPageIds.has(
            authorPage.id
          ),
        is_owner: Boolean(
          userId &&
          String(authorPage.user_id) ===
            String(userId)
        ),
      })
    )

    return res.status(200).json({
      ok: true,
      author_pages: authorPages,
      page,
      limit,
      has_more: hasMore,
      max_results: maxResults,
    })
  } catch (error) {
    console.error(
      'GET TOP AUTHOR PAGES ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message: 'Failed to load top authors',
      error: error.message,
    })
  }
}

export async function getAuthorPageFollowers(req, res) {
  try {
    const currentUserId = getOptionalUserId(req)
    const pageUsername = normalizePageUsername(req.params.pageUsername)
    const sectionValue = String(req.query.section || 'all').trim().toLowerCase()
    const section = ['all', 'top', 'mutual'].includes(sectionValue) ? sectionValue : 'all'

    const rawLimit = Number(req.query.limit || 30)
    const rawOffset = Number(req.query.offset || 0)

    const limit = Math.min(
      30,
      Math.max(1, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 30)
    )

    const offset = Math.max(
      0,
      Number.isFinite(rawOffset) ? Math.floor(rawOffset) : 0
    )

    if (!pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page username is required' })
    }

    const { data: authorPage, error: pageError } = await supabase
      .from('author_pages')
      .select('id, user_id, page_name, page_username, total_followers')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (pageError) throw pageError

    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

    const isOwner = Boolean(
      currentUserId && String(authorPage.user_id) === String(currentUserId)
    )

    const { count: totalFollowers, error: countError } = await supabase
      .from('author_page_follows')
      .select('id', { count: 'exact', head: true })
      .eq('author_page_id', authorPage.id)

    if (countError) throw countError

    async function buildFollowerItems(followRows = []) {
      const followerIds = [
        ...new Set(followRows.map((item) => item.follower_user_id).filter(Boolean)),
      ]

      if (!followerIds.length) return []

      const { data: users, error: usersError } = await supabase
        .from('users')
        .select('id, name, username, avatar_url')
        .in('id', followerIds)

      if (usersError) throw usersError

      const usersById = new Map((users || []).map((user) => [user.id, user]))
      const followingUserIds = new Set()

      if (currentUserId) {
        const { data: userFollows, error: userFollowsError } = await supabase
          .from('user_follows')
          .select('following_user_id')
          .eq('follower_user_id', currentUserId)
          .in('following_user_id', followerIds)

        if (userFollowsError) throw userFollowsError

        for (const item of userFollows || []) {
          followingUserIds.add(item.following_user_id)
        }
      }

      return followRows
        .map((item) => {
          const user = usersById.get(item.follower_user_id)

          if (!user) return null

          return {
            id: user.id,
            name: user.name || 'Reader',
            username: user.username || '',
            avatar_url: user.avatar_url || '',
            followed_at: item.created_at,
            is_me: currentUserId ? String(user.id) === String(currentUserId) : false,
            is_following: followingUserIds.has(user.id),
          }
        })
        .filter(Boolean)
    }

    let query = supabase
      .from('author_page_follows')
      .select('follower_user_id, created_at', { count: 'exact' })
      .eq('author_page_id', authorPage.id)

    if (section === 'mutual') {
      if (!currentUserId) {
        return res.status(200).json({
          ok: true,
          section,
          is_owner: isOwner,
          total_followers: Number(totalFollowers || 0),
          total_count: 0,
          limit,
          offset,
          has_more: false,
          followers: [],
        })
      }

      const { data: myFollowingRows, error: myFollowingError } = await supabase
        .from('user_follows')
        .select('following_user_id')
        .eq('follower_user_id', currentUserId)

      if (myFollowingError) throw myFollowingError

      const myFollowingIds = [
        ...new Set((myFollowingRows || []).map((item) => item.following_user_id).filter(Boolean)),
      ]

      if (!myFollowingIds.length) {
        return res.status(200).json({
          ok: true,
          section,
          is_owner: isOwner,
          total_followers: Number(totalFollowers || 0),
          total_count: 0,
          limit,
          offset,
          has_more: false,
          followers: [],
        })
      }

      query = query.in('follower_user_id', myFollowingIds)
    }

    const { data: followRows, count: sectionCount, error: followError } = await query
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)

    if (followError) throw followError

    const followers = await buildFollowerItems(followRows || [])
    const totalCount = section === 'mutual'
      ? Number(sectionCount || 0)
      : Number(totalFollowers || 0)

    return res.status(200).json({
      ok: true,
      section,
      is_owner: isOwner,
      total_followers: Number(totalFollowers || 0),
      total_count: totalCount,
      limit,
      offset,
      has_more: offset + followers.length < totalCount,
      followers,
    })
  } catch (error) {
    console.error('GET AUTHOR PAGE FOLLOWERS ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load followers',
      error: error.message,
    })
  }
}

export async function getAuthorPageReviews(req, res) {
  try {
    const pageUsername = normalizePageUsername(req.params.pageUsername)
    const userId = getOptionalUserId(req)
    const rawLimit = Number(req.query?.limit)
    const rawOffset = Number(req.query?.offset)
    const limit = Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(50, Math.trunc(rawLimit))
      : 50
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0
      ? Math.min(100000, Math.trunc(rawOffset))
      : 0

    if (!pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page username is required' })
    }

    const { data: authorPage, error: pageError } = await supabase
      .from('author_pages')
      .select('id, user_id, page_name, page_username')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (pageError) throw pageError

    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

    const reviewFields = 'id, reviewer_user_id, is_recommended, review_text, status, created_at, updated_at'
    const [reviewsResult, recommendedResult] = await Promise.all([
      supabase
        .from('author_page_reviews')
        .select(reviewFields, { count: 'exact' })
        .eq('author_page_id', authorPage.id)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + limit - 1),
      supabase
        .from('author_page_reviews')
        .select('id', { count: 'exact', head: true })
        .eq('author_page_id', authorPage.id)
        .eq('status', 'active')
        .eq('is_recommended', true),
    ])

    if (reviewsResult.error) throw reviewsResult.error
    if (recommendedResult.error) throw recommendedResult.error

    const reviewRows = reviewsResult.data || []
    let myReviewRow = userId
      ? reviewRows.find((item) => String(item.reviewer_user_id) === String(userId)) || null
      : null

    if (userId && !myReviewRow) {
      const { data: ownRow, error: ownError } = await supabase
        .from('author_page_reviews')
        .select(reviewFields)
        .eq('author_page_id', authorPage.id)
        .eq('reviewer_user_id', userId)
        .eq('status', 'active')
        .maybeSingle()
      if (ownError) throw ownError
      myReviewRow = ownRow || null
    }

    const reviewerIds = [
      ...new Set(
        [...reviewRows, ...(myReviewRow ? [myReviewRow] : [])]
          .map((item) => item.reviewer_user_id)
          .filter(Boolean)
      ),
    ]
    let usersById = new Map()

    if (reviewerIds.length) {
      const { data: users, error: usersError } = await supabase
        .from('users')
        .select('id, name, username, avatar_url')
        .in('id', reviewerIds)

      if (usersError) throw usersError
      usersById = new Map((users || []).map((user) => [String(user.id), user]))
    }

    const toPublicReview = (item) => {
      const user = usersById.get(String(item.reviewer_user_id)) || {}
      return {
        id: item.id,
        reviewer_user_id: item.reviewer_user_id,
        reviewer_name: user.name || 'Reader',
        reviewer_username: user.username || '',
        reviewer_avatar_url: user.avatar_url || '',
        is_recommended: item.is_recommended,
        review_text: item.review_text || '',
        created_at: item.created_at,
        updated_at: item.updated_at,
        is_mine: Boolean(userId && String(item.reviewer_user_id) === String(userId)),
      }
    }

    const reviews = reviewRows.map(toPublicReview)
    const totalCount = Number(reviewsResult.count || 0)
    const recommendCount = Number(recommendedResult.count || 0)
    const recommendPercent = totalCount
      ? Math.round((recommendCount / totalCount) * 100)
      : 0
    const hasMore = offset + reviews.length < totalCount

    res.set('Cache-Control', 'private, no-store')
    return res.status(200).json({
      ok: true,
      summary: {
        total_count: totalCount,
        recommend_count: recommendCount,
        recommend_percent: recommendPercent,
      },
      reviews,
      my_review: myReviewRow ? toPublicReview(myReviewRow) : null,
      limit,
      offset,
      has_more: hasMore,
      next_offset: hasMore ? offset + reviews.length : null,
    })
  } catch (error) {
    console.error('GET AUTHOR PAGE REVIEWS ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to load reviews',
      error: error.message,
    })
  }
}


export async function upsertMyAuthorPageReview(req, res) {
  try {
    const userId = req.user?.user_id
    const pageUsername = normalizePageUsername(req.params.pageUsername)
    const isRecommended = req.body.is_recommended !== false
    const reviewText = String(req.body.review_text || '').trim().slice(0, 1000)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page username is required' })
    }

    const { data: authorPage, error: pageError } = await supabase
      .from('author_pages')
      .select('id, user_id, page_name, page_username')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (pageError) throw pageError

    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

  if (String(authorPage.user_id) === String(userId)) {
  return res.status(400).json({
    ok: false,
    message: 'You cannot review your own author page',
  })
}

    const { data: review, error: reviewError } = await supabase
      .from('author_page_reviews')
      .upsert(
        {
          author_page_id: authorPage.id,
          reviewer_user_id: userId,
          is_recommended: isRecommended,
          review_text: reviewText,
          status: 'active',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'author_page_id,reviewer_user_id' }
      )
      .select(
        'id, reviewer_user_id, is_recommended, review_text, status, created_at, updated_at'
      )
      .single()

    if (reviewError) throw reviewError

    const { data: reviewer, error: reviewerError } = await supabase
      .from('users')
      .select('id, name, username, avatar_url')
      .eq('id', userId)
      .maybeSingle()

    if (reviewerError) throw reviewerError

    const reviewerName =
      reviewer?.name || reviewer?.username || 'A reader'
    const sourceKey =
      `author-page-review:${authorPage.id}:${userId}`

    await deleteAuthorPageNotificationBySourceKeySafely({
      authorPageId: authorPage.id,
      type: 'review',
      sourceKey,
    })

    await createAuthorPageNotificationSafely({
      authorPageId: authorPage.id,
      authorUserId: authorPage.user_id,
      type: 'review',
      title: `${reviewerName} ${
        isRecommended ? 'recommended' : 'did not recommend'
      } your page`,
      message: reviewText,
      targetUrl: `/author/page/${authorPage.page_username}`,
      sourceKey,
      metadata: {
        review_id: review.id,
        is_recommended: isRecommended,
        reviewer_id: userId,
        reviewer_name: reviewerName,
        reviewer_username: reviewer?.username || '',
        reviewer_avatar_url: reviewer?.avatar_url || '',
      },
    })

    return res.status(200).json({
      ok: true,
      message: 'Review saved',
      review,
    })
  } catch (error) {
    console.error('UPSERT AUTHOR PAGE REVIEW ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to save review',
      error: error.message,
    })
  }
}


export async function deleteMyAuthorPageReview(req, res) {
  try {
    const userId = req.user?.user_id
    const pageUsername = normalizePageUsername(req.params.pageUsername)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page username is required' })
    }

    const { data: authorPage, error: pageError } = await supabase
      .from('author_pages')
      .select('id')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (pageError) throw pageError

    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

    const { error: reviewError } = await supabase
      .from('author_page_reviews')
      .update({
        status: 'deleted',
        updated_at: new Date().toISOString(),
      })
      .eq('author_page_id', authorPage.id)
      .eq('reviewer_user_id', userId)

    if (reviewError) throw reviewError

    await deleteAuthorPageNotificationBySourceKeySafely({
      authorPageId: authorPage.id,
      type: 'review',
      sourceKey: `author-page-review:${authorPage.id}:${userId}`,
    })

    return res.status(200).json({
      ok: true,
      message: 'Review removed',
    })
  } catch (error) {
    console.error('DELETE AUTHOR PAGE REVIEW ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to remove review',
      error: error.message,
    })
  }
}


export async function followAuthorPage(req, res) {
  try {
    const userId = req.user?.user_id
    const pageUsername = normalizePageUsername(
      req.params.pageUsername
    )

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!pageUsername) {
      return res.status(400).json({
        ok: false,
        message: 'Page username is required',
      })
    }

    const { data: authorPage, error: pageError } =
      await supabase
        .from('author_pages')
        .select('*')
        .eq('page_username', pageUsername)
        .eq('status', 'active')
        .maybeSingle()

    if (pageError) throw pageError

    if (!authorPage) {
      return res.status(404).json({
        ok: false,
        message: 'Author page not found',
      })
    }

    

    const sourcePostId = String(
  req.body?.source_post_id || ''
).trim()

let attributedPostId = null

if (sourcePostId) {
  const {
    data: sourcePost,
    error: sourcePostError,
  } = await supabase
    .from('author_page_posts')
    .select('id')
    .eq('id', sourcePostId)
    .eq('author_page_id', authorPage.id)
    .eq('status', 'active')
    .maybeSingle()

  if (sourcePostError) throw sourcePostError

  if (!sourcePost) {
    return res.status(400).json({
      ok: false,
      message: 'Invalid source post',
    })
  }

  attributedPostId = String(sourcePost.id)
}

const alreadyFollowing = await getFollowStatus(
  authorPage.id,
  userId
)

    let followCreated = false

    if (!alreadyFollowing) {
      const { error: followError } = await supabase
        .from('author_page_follows')
        .insert({
  author_page_id: authorPage.id,
  follower_user_id: userId,
  source_post_id: attributedPostId,
})

      if (followError && followError.code !== '23505') {
        throw followError
      }

      followCreated = !followError
    }

    if (followCreated) {
      if (String(authorPage.user_id) !== String(userId)) {
        void recordReaderBoostInterest({
          readerId: userId,
          eventType: 'follow',
          sourceId: `author_page:${authorPage.id}`,
          actionId: `follow:${authorPage.id}`,
        }).catch((trackingError) => {
          console.error('AUTHOR_PAGE_BOOST_FOLLOW_TRACKING_ERROR:', trackingError)
        })
      }
      await incrementAuthorPageAnalytics(
        authorPage.id,
        'new_followers'
      )
    }

    if (
  followCreated &&
  String(authorPage.user_id) !==
    String(userId)
) {
  const { data: reader, error: readerError } = await supabase
    .from('users')
    .select('id, name, username, avatar_url')
    .eq('id', userId)
    .maybeSingle()

  if (readerError) throw readerError
  const readerName = reader?.name || reader?.username || 'A reader'

        await createAuthorPageNotificationSafely({
    authorPageId: authorPage.id,
    authorUserId: authorPage.user_id,
    type: 'follower',
    title: `${readerName} followed your author page`,
    targetUrl: `/author/page/${authorPage.page_username}/followers`,
    sourceKey: `author-page-follow:${authorPage.id}:${userId}`,

              metadata: {
      reader_id: userId, reader_name: readerName,
      reader_username: reader?.username || '',
      reader_avatar_url: reader?.avatar_url || '',
    },
  })
}

    const updatedPage = await syncAuthorFollowerCount(
      authorPage.id
    )

    invalidateMyAuthorPageCache(
      updatedPage.user_id
    )

    return res.status(200).json({
      ok: true,
      message: 'Author page followed',
      author_page: publicAuthorPage(updatedPage),
      is_following: true,
      total_followers: Number(
        updatedPage.total_followers || 0
      ),
    })
  } catch (error) {
    console.error('FOLLOW AUTHOR PAGE ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to follow author page',
      error: error.message,
    })
  }
}

export async function unfollowAuthorPage(req, res) {
  try {
    const userId = req.user?.user_id
    const pageUsername = normalizePageUsername(req.params.pageUsername)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page username is required' })
    }

    const { data: authorPage, error: pageError } = await supabase
      .from('author_pages')
      .select('*')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (pageError) throw pageError

    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

    const { error: deleteError } = await supabase
      .from('author_page_follows')
      .delete()
      .eq('author_page_id', authorPage.id)
      .eq('follower_user_id', userId)

    if (deleteError) throw deleteError

    await deleteAuthorPageNotificationBySourceKeySafely({
  authorPageId: authorPage.id,
  type: 'follower',
  sourceKey: `author-page-follow:${authorPage.id}:${userId}`,
})

    const updatedPage = await syncAuthorFollowerCount(authorPage.id)

    invalidateMyAuthorPageCache(
      updatedPage.user_id
    )

    return res.status(200).json({
      ok: true,
      message: 'Author page unfollowed',
      author_page: publicAuthorPage(updatedPage),
      is_following: false,
      total_followers: Number(updatedPage.total_followers || 0),
    })
  } catch (error) {
    console.error('UNFOLLOW AUTHOR PAGE ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to unfollow author page', error: error.message })
  }
}

export async function getFollowedAuthorPages(req, res) {
  try {
    const userId = req.user?.user_id
    const q = String(req.query.q || '').trim()
    const sort = String(req.query.sort || 'recent')
    const page = Math.max(1, Number(req.query.page || 1))
    const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)))
    const from = (page - 1) * limit
    const to = from + limit - 1

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const { data: followRows, error: followError, count } = await supabase
      .from('author_page_follows')
      .select('author_page_id, created_at', { count: 'exact' })
      .eq('follower_user_id', userId)
      .order('created_at', { ascending: false })
      .range(from, to)

    if (followError) throw followError

    const followedAtByPageId = new Map((followRows || []).map((item) => [item.author_page_id, item.created_at]))
    const authorPageIds = (followRows || []).map((item) => item.author_page_id).filter(Boolean)

    if (!authorPageIds.length) {
      return res.status(200).json({
        ok: true,
        author_pages: [],
        page,
        limit,
        total: Number(count || 0),
        has_next: false,
      })
    }

    let query = supabase
      .from('author_pages')
      .select('id, user_id, page_name, page_username, page_slug, bio, avatar_url, cover_url, status, total_stories, total_followers, created_at, updated_at')
      .in('id', authorPageIds)
      .eq('status', 'active')

    if (q) {
      query = query.or(`page_name.ilike.%${q}%,page_username.ilike.%${q}%`)
    }

    if (sort === 'popular') {
      query = query.order('total_followers', { ascending: false })
    } else if (sort === 'updated') {
      query = query.order('updated_at', { ascending: false })
    } else {
      query = query.order('created_at', { ascending: false })
    }

    const { data: pages, error: pagesError } = await query

    if (pagesError) throw pagesError

    const authorPages = (pages || []).map((pageItem) => ({
      ...publicAuthorPage(pageItem),
      followed_at: followedAtByPageId.get(pageItem.id) || null,
      is_following: true,
    }))

    return res.status(200).json({
      ok: true,
      author_pages: authorPages,
      page,
      limit,
      total: Number(count || 0),
      has_next: to + 1 < Number(count || 0),
    })
  } catch (error) {
    console.error('GET FOLLOWED AUTHOR PAGES ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to load followed authors',
      error: error.message,
    })
  }
}


export async function createAuthorPage(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const pageName = String(req.body.page_name || req.body.pageName || '').trim()
    const pageUsername = normalizePageUsername(req.body.page_username || req.body.pageUsername)
    const bio = String(req.body.bio || '').trim() || null

    if (!pageName || !pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page name and page username are required' })
    }

    if (pageName.length < 2) {
      return res.status(400).json({ ok: false, message: 'Page name must be at least 2 characters' })
    }

    if (pageUsername.length < 3) {
      return res.status(400).json({ ok: false, message: 'Page username must be at least 3 characters' })
    }

    if (!isValidPageUsername(pageUsername)) {
      return res.status(400).json({ ok: false, message: 'Page username can only use letters, numbers, and underscore' })
    }

    const { data: existingPage, error: existingError } = await supabase
      .from('author_pages')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle()

    if (existingError) throw existingError

    if (existingPage) {
      return res.status(200).json({ ok: true, message: 'Author page already exists', author_page: publicAuthorPage(existingPage) })
    }

    const { data: usernameTaken, error: usernameError } = await supabase
      .from('author_pages')
      .select('id')
      .eq('page_username', pageUsername)
      .maybeSingle()

    if (usernameError) throw usernameError

    if (usernameTaken) {
      return res.status(409).json({ ok: false, message: 'Page username already exists' })
    }

    const { data: createdPage, error: createError } = await supabase
      .from('author_pages')
      .insert({
        user_id: userId,
        page_name: pageName,
        page_username: pageUsername,
        page_slug: pageUsername,
        bio,
        status: 'active',
        updated_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (createError) throw createError

    const { error: userUpdateError } = await supabase
      .from('users')
      .update({ is_author: true, updated_at: new Date().toISOString() })
      .eq('id', userId)

    if (userUpdateError) throw userUpdateError

    return res.status(201).json({ ok: true, message: 'Author page created successfully', author_page: publicAuthorPage(createdPage) })
  } catch (error) {
    console.error('CREATE AUTHOR PAGE ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to create author page', error: error.message })
  }
}

export async function updateAuthorAvatar(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const avatarUrl = String(req.body.avatar_url || req.body.avatarUrl || '').trim()

    if (!avatarUrl) {
      return res.status(400).json({ ok: false, message: 'Avatar URL is required' })
    }

    const { data, error } = await supabase
      .from('author_pages')
      .update({ avatar_url: avatarUrl, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select()
      .single()

    if (error) throw error

    return res.status(200).json({ ok: true, message: 'Author profile photo updated', author_page: publicAuthorPage(data) })
  } catch (error) {
    console.error('UPDATE AUTHOR AVATAR ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to update author profile photo', error: error.message })
  }
}

export async function updateAuthorProfileImages(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const avatarUrl = String(req.body.avatar_url || req.body.avatarUrl || '').trim()
    const coverUrl = String(req.body.cover_url || req.body.coverUrl || '').trim()
    const slideUrls = Array.isArray(req.body.slide_urls)
    ? req.body.slide_urls.filter(Boolean).map((item) => String(item).trim()).filter(Boolean).slice(0, 5)
    : null

   if (!avatarUrl && !coverUrl && slideUrls === null) {
  return res.status(400).json({ ok: false, message: 'Avatar URL, cover URL, or slide URLs are required' })
}

    const updates = {
      updated_at: new Date().toISOString(),
    }

    if (avatarUrl) updates.avatar_url = avatarUrl
    if (coverUrl) updates.cover_url = coverUrl
    if (slideUrls !== null) updates.slide_urls = slideUrls

    const { data, error } = await supabase
      .from('author_pages')
      .update(updates)
      .eq('user_id', userId)
      .select()
      .single()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Author profile images updated',
      author_page: publicAuthorPage(data),
    })
  } catch (error) {
    console.error('UPDATE AUTHOR PROFILE IMAGES ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to update author profile images', error: error.message })
  }
}

export async function updateMyAuthorPage(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const pageName = String(req.body.page_name || req.body.pageName || '').trim()
    const pageUsername = normalizePageUsername(req.body.page_username || req.body.pageUsername)
    const bio = String(req.body.bio || '').trim()
    const profileDetails =
    req.body.profile_details &&
    typeof req.body.profile_details === 'object' &&
    !Array.isArray(req.body.profile_details)
    ? req.body.profile_details
    : null

    if (!pageName || !pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page name and page username are required' })
    }

    if (pageName.length < 2) {
      return res.status(400).json({ ok: false, message: 'Page name must be at least 2 characters' })
    }

    if (pageUsername.length < 3) {
      return res.status(400).json({ ok: false, message: 'Page username must be at least 3 characters' })
    }

    if (!isValidPageUsername(pageUsername)) {
      return res.status(400).json({ ok: false, message: 'Page username can only use letters, numbers, and underscore' })
    }

    const { data: currentPage, error: currentError } = await supabase
      .from('author_pages')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle()

    if (currentError) throw currentError

    if (!currentPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

    const pageNameChanged = pageName !== String(currentPage.page_name || '').trim()
    const pageUsernameChanged = pageUsername !== normalizePageUsername(currentPage.page_username)

    if (pageUsernameChanged) {
      const { data: usernameOwner, error: usernameError } = await supabase
        .from('author_pages')
        .select('id')
        .eq('page_username', pageUsername)
        .neq('user_id', userId)
        .maybeSingle()

      if (usernameError) throw usernameError

      if (usernameOwner) {
        return res.status(409).json({ ok: false, message: 'Page username already exists' })
      }
    }

    const updates = {
      updated_at: new Date().toISOString(),
    }

    if (pageNameChanged) updates.page_name = pageName
    if (pageUsernameChanged) {
      updates.page_username = pageUsername
      updates.page_slug = pageUsername
    }
    if (bio !== String(currentPage.bio || '').trim()) updates.bio = bio
    if (profileDetails) {
      updates.profile_details = {
        ...(currentPage.profile_details || {}),
        ...profileDetails,
      }
    }

    const { data: updatedPage, error: updateError } = await supabase
      .from('author_pages')
      .update(updates)
      .eq('user_id', userId)
      .select()
      .single()

    if (updateError) throw updateError

    return res.status(200).json({
      ok: true,
      message: 'Author page updated',
      author_page: publicAuthorPage(updatedPage),
    })
  } catch (error) {
    if (error?.message === 'AUTHOR_PAGE_NAME_COOLDOWN') {
  return res.status(409).json({
    ok: false,
    message: 'You can change your Page name once every 14 days after the first 3 changes.',
    next_change_at: error.details?.replace(/^next_change_at=/, '') || null,
  })
}
    console.error('UPDATE MY AUTHOR PAGE ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to update author page', error: error.message })
  }
}


