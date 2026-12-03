import { getMyAuthorDashboard } from '../controllers/authorDashboard.controller.js'
import { getMyAuthorDashboardBadges } from '../controllers/authorDashboardBadges.controller.js'
import { getFollowedAuthorPostsFeed } from '../controllers/followedAuthorPostsFeed.controller.js'
import { getDiscoverAuthorSuggestions } from '../controllers/authorDiscovery.controller.js'
import { getDiscoverAuthorPostsFeed } from '../controllers/discoverAuthorPostsFeed.controller.js'
import {
  recordAuthorAdDiscoverEngagement,
  recordAuthorAdDiscoverBookEngagement,
} from '../controllers/authorAdDiscoverDelivery.controller.js'
import { inviteAuthorPageFriend } from '../controllers/authorPageInvites.controller.js'
import { getMyAuthorTopSupporters } from '../controllers/authorTopSupporters.controller.js'
import { getMyAuthorMonthlyEarnings } from '../controllers/authorMonthlyEarnings.controller.js'
import { getMyAuthorStoryPayoutStatus } from '../controllers/authorStoryPayoutStatus.controller.js'
import {
  getMyAuthorBinancePayout,
  saveMyAuthorBinancePayout,
  disableMyAuthorBinancePayout,
} from '../controllers/authorBinancePayout.controller.js'
import {
  getAuthorHashtagSuggestions,
  recordAuthorHashtagInterest,
} from '../controllers/authorHashtags.controller.js'
import express from 'express'

import {
  deleteMyAuthorStoryNotification,
  getMyAuthorStoryNotifications,
  markAllMyAuthorStoryNotificationsRead,
  markMyAuthorStoryNotificationRead,
  markMyAuthorStoryNotificationUnread,
  updateMyAuthorStoryNotificationPreference,
} from '../controllers/authorStoryNotifications.controller.js'

import {
  updateMyAuthorPage,
  createAuthorPage,
  followAuthorPage,
  getAuthorPageFollowers,
  getAuthorPageReviews,
  getAuthorPageWorksPaginated,
  upsertMyAuthorPageReview,
  deleteMyAuthorPageReview,
  getFollowedAuthorPages,
  getMyAuthorPage,
  getPublicAuthorPage,
  getTopAuthorPages,
  unfollowAuthorPage,
} from '../controllers/authors.controller.js'
import {
  updateAuthorAvatar,
  updateAuthorProfileImages,
} from '../controllers/authorProfileMedia.controller.js'
import {
  createAuthorPostComment,
  deleteOwnAuthorPostComment,
  getAuthorPagePosts,
  getAuthorPostById,
  getAuthorPostComments,
  getAuthorPostCommentById,
  getAuthorPostCommentReplies,
  setAuthorPostCommentHidden,
  getAuthorPostReactions,
  setMyAuthorPostPinned,
  setMyAuthorPostReaction,
  toggleAuthorPostCommentLike,
  updateOwnAuthorPostComment,
} from '../controllers/authorPosts.controller.js'
import {
  createMyAuthorPost,
  updateMyAuthorPost,
} from '../controllers/authorPostMediaGuard.controller.js'

import {
  getMyAuthorPostInsights,
  recordAuthorPostClick,
  recordAuthorPostView,
  recordAuthorPostViewsBatch,
} from '../controllers/authorPostInsights.controller.js'

import {
  getMyAuthorPostNotificationPreference,
  updateMyAuthorPostNotificationPreference,
} from '../controllers/authorPostNotifications.controller.js'

import {
  getMyAuthorPostTrash,
  moveMyAuthorPostToTrash,
  restoreMyAuthorPostFromTrash,
} from '../controllers/authorPostTrash.controller.js'

import {
  createAuthorPostEcho,
  getAuthorPostEchoes,
} from '../controllers/authorPostEchoes.controller.js'

import {
  getMyAuthor49DayEvent,
  getMyAuthorDaily80Event,
  getMyAuthorDaily50Event,
  getMyAuthorIncome,
  getMyAuthorPaymentMethods,
  getMyAuthorQuest,
  saveMyAuthorPaymentMethod,
} from '../controllers/authorRevenue.controller.js'
import { getMyAuthorRecentEarnings } from '../controllers/authorRecentEarnings.controller.js'
import { getMyAuthorIncomeReportExport } from '../controllers/authorIncomeReportExport.controller.js'
import {
  getMyAuthorDiamonds,
  getMyAuthorGifts,
} from '../controllers/authorAssets.controller.js'
import {
  createMyAuthorBlockedWord,
  deleteMyAuthorBlockedWord,
  getMyAuthorBlockedWords,
} from '../controllers/authorBlockedWords.controller.js'
import {
  getMyAuthorHiddenComments,
  reviewMyAuthorHiddenComment,
} from '../controllers/authorHiddenComments.controller.js'
import {
  createMyAuthorBlockedReader,
  deleteMyAuthorBlockedReader,
  getMyAuthorBlockedReaders,
  getMyAuthorBlockStories,
  searchMyAuthorReaders,
} from '../controllers/authorBlockedReaders.controller.js'
import {
  getMyAuthorCommentCleanupSettings,
  getMyAuthorModerationHistory,
  runMyAuthorCommentCleanupNow,
  updateMyAuthorCommentCleanupSettings,
} from '../controllers/authorCommentProtectionSettings.controller.js'
import { requireUser } from '../middleware/user.middleware.js'
import {
  listMyAuthorCovers,
  selectMyAuthorCover,
  deleteMyAuthorCover,
} from '../controllers/authorCoverLibrary.controller.js'
import authorProfilePhotoLibraryRoutes from './authorProfilePhotoLibrary.routes.js'
import { requireAuthorPayoutMethod } from '../middleware/authorPayoutCountryGate.middleware.js'
import { invalidateMyAuthorPageCache } from '../services/myAuthorPageCache.service.js'
import { invalidatePublicStoriesCache } from '../services/publicStoriesResponseCache.service.js'
import {
  deleteMyAuthorPageNotification,
  getMyAuthorPageNotificationUnreadCount,
  streamMyAuthorPageNotifications,
  getMyAuthorPageNotifications,
  markAllMyAuthorPageNotificationsRead,
  markMyAuthorPageNotificationRead,
  markMyAuthorPageNotificationUnread,
  updateMyAuthorPageNotificationPreference,
} from '../controllers/authorPageNotifications.controller.js'

import {
  blockReaderAuthorPage,
  getReaderAuthorPageBlockStatus,
  unblockReaderAuthorPage,
} from '../controllers/readerAuthorPageBlocks.controller.js'
import { getAuthorPageTransparency } from '../controllers/authorPageTransparency.controller.js'
import {
  createAuthorPagePhotoComment,
  deleteAuthorPagePhotoComment,
  getAuthorPagePhotoComments,
  getAuthorPagePhotoSummary,
  setAuthorPagePhotoReaction,
  updateAuthorPagePhotoComment,
} from '../controllers/authorPagePhotoInteractions.controller.js'
import { rateLimit } from 'express-rate-limit'

import {
  getMyStoryPayoutHistoryV2,
  getMyStoryPayoutDetailV2,
} from '../controllers/authorStoryPayoutHistoryV2.controller.js'


const router = express.Router()


const authorPayoutWriteIpLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'AUTHOR_PAYOUT_IP_RATE_LIMIT',
    message: 'Too many payout changes. Please try again shortly.',
  },
})

const authorPaymentMethodsWriteAccountLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) =>
    String(req.user?.user_id || req.user?.id || 'unauthorized'),
})


const binancePayoutLimit = rateLimit({ windowMs: 3600000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: (req) => String(req.user?.user_id || 'unauthorized') })

const discoverBoostIpLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 180,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'DISCOVER_BOOST_IP_RATE_LIMIT',
    message: 'Too many Boost requests. Please try again shortly.',
  },
})

const discoverBoostViewerLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.user_id || 'unauthenticated'),
  message: {
    ok: false,
    code: 'DISCOVER_BOOST_VIEWER_RATE_LIMIT',
    message: 'Too many Boost actions. Please try again shortly.',
  },
})

const authorPageFollowIpLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 90,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'AUTHOR_PAGE_FOLLOW_IP_RATE_LIMIT',
    message: 'Too many follow requests. Please try again shortly.',
  },
})

const authorPageFollowAccountLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.user_id || req.user?.id || 'unauthenticated'),
  message: {
    ok: false,
    code: 'AUTHOR_PAGE_FOLLOW_ACCOUNT_RATE_LIMIT',
    message: 'Too many follow actions. Please try again shortly.',
  },
})

function invalidateMyAuthorPageAfterMutation(
  req,
  res,
  next
) {
  const userId = req.user?.user_id

  res.once('finish', () => {
    if (
      userId &&
      res.statusCode >= 200 &&
      res.statusCode < 300
    ) {
      invalidateMyAuthorPageCache(userId)
    }
  })

  next()
}

function invalidatePublicStoriesAfterMutation(
  req,
  res,
  next
) {
  res.once('finish', () => {
    if (
      res.statusCode >= 200 &&
      res.statusCode < 300
    ) {
      invalidatePublicStoriesCache()
    }
  })

  next()
}

function invalidatePublicStoriesAfterHiddenRestore(
  req,
  res,
  next
) {
  const action = String(
    req.body?.action || ''
  )
    .trim()
    .toLowerCase()

  if (action !== 'restore') {
    return next()
  }

  return invalidatePublicStoriesAfterMutation(
    req,
    res,
    next
  )
}

router.use('/me', rateLimit({
  windowMs: 60000,
  limit: 1200,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
}))

router.get('/me/49-day-event', requireUser, getMyAuthor49DayEvent)
router.get('/me/cover-library', requireUser, listMyAuthorCovers)
router.put('/me/cover-library/active', requireUser, invalidateMyAuthorPageAfterMutation, invalidatePublicStoriesAfterMutation, selectMyAuthorCover)
router.delete('/me/cover-library/:assetId', requireUser, deleteMyAuthorCover)

router.use(
  '/me/profile-photo-library',
  (req, res, next) => {
    if (req.method !== 'PUT') return next()
    invalidateMyAuthorPageAfterMutation(req, res, () =>
      invalidatePublicStoriesAfterMutation(req, res, next)
    )
  },
  authorProfilePhotoLibraryRoutes
)

router.get('/me/daily-80-event', requireUser, getMyAuthorDaily80Event)
router.get('/me/daily-50-event', requireUser, getMyAuthorDaily50Event)
router.get('/me/dashboard', requireUser, getMyAuthorDashboard)
router.get('/me/dashboard-badges', requireUser, getMyAuthorDashboardBadges)
router.get('/me', rateLimit({ windowMs: 60000, limit: 1200, standardHeaders: 'draft-8', legacyHeaders: false }), requireUser, getMyAuthorPage)
router.get('/me/quest', requireUser, getMyAuthorQuest)
router.get('/me/income', requireUser, getMyAuthorIncome)
router.get('/me/story-payout-status', requireUser, getMyAuthorStoryPayoutStatus)

const storyPayoutHistoryIpLimit = rateLimit({
  windowMs: 60000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const storyPayoutHistoryReadLimit = rateLimit({
  windowMs: 60000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: req =>
    String(req.user?.user_id || 'unauthorized'),
})

router.get(
  '/me/story-payouts/history-v2',
  storyPayoutHistoryIpLimit,
  requireUser,
  storyPayoutHistoryReadLimit,
  getMyStoryPayoutHistoryV2
)

router.get(
  '/me/story-payouts/history-v2/:id',
  storyPayoutHistoryIpLimit,
  requireUser,
  storyPayoutHistoryReadLimit,
  getMyStoryPayoutDetailV2
)
router.get('/me/recent-earnings', requireUser, getMyAuthorRecentEarnings)
router.get('/me/income-report/export-data', requireUser, getMyAuthorIncomeReportExport)
router.get('/me/top-supporters', requireUser, getMyAuthorTopSupporters)
router.get('/me/monthly-earnings', requireUser, getMyAuthorMonthlyEarnings)
router.get('/me/diamonds', requireUser, getMyAuthorDiamonds)
router.get('/me/gifts', requireUser, getMyAuthorGifts)
router.get('/me/comment-protection/blocked-words', requireUser, getMyAuthorBlockedWords)
router.post('/me/comment-protection/blocked-words', requireUser, createMyAuthorBlockedWord)
router.delete('/me/comment-protection/blocked-words/:wordId', requireUser, deleteMyAuthorBlockedWord)
router.get('/me/comment-protection/hidden-comments', requireUser, getMyAuthorHiddenComments)
router.patch(
  '/me/comment-protection/hidden-comments/:reviewId',
  requireUser,
  invalidatePublicStoriesAfterHiddenRestore,
  reviewMyAuthorHiddenComment
)
router.get('/me/comment-protection/blocked-readers', requireUser, getMyAuthorBlockedReaders)
router.get('/me/comment-protection/blocked-readers/search', requireUser, searchMyAuthorReaders)
router.get('/me/comment-protection/blocked-readers/stories', requireUser, getMyAuthorBlockStories)
router.post('/me/comment-protection/blocked-readers', requireUser, createMyAuthorBlockedReader)
router.delete('/me/comment-protection/blocked-readers/:blockId', requireUser, deleteMyAuthorBlockedReader)
router.get('/me/comment-protection/cleanup-settings', requireUser, getMyAuthorCommentCleanupSettings)
router.put('/me/comment-protection/cleanup-settings', requireUser, updateMyAuthorCommentCleanupSettings)
router.post('/me/comment-protection/cleanup/run', requireUser, runMyAuthorCommentCleanupNow)
router.get('/me/comment-protection/moderation-history', requireUser, getMyAuthorModerationHistory)
router.get('/me/payment-methods', requireUser, getMyAuthorPaymentMethods)
router.get('/me/binance-payout', requireUser, getMyAuthorBinancePayout)
router.post('/me/binance-payout', authorPayoutWriteIpLimit, requireUser, binancePayoutLimit, requireAuthorPayoutMethod('binance'), saveMyAuthorBinancePayout)
router.patch('/me/binance-payout/disable', authorPayoutWriteIpLimit, requireUser, binancePayoutLimit, disableMyAuthorBinancePayout)
router.get('/me/page-notifications', requireUser, getMyAuthorPageNotifications)
router.get('/me/page-notifications/unread-count', requireUser, getMyAuthorPageNotificationUnreadCount)
router.get('/me/page-notifications/stream', requireUser, streamMyAuthorPageNotifications)
router.patch('/me/page-notifications/read-all', requireUser, markAllMyAuthorPageNotificationsRead)
router.patch('/me/page-notifications/:id/read', requireUser, markMyAuthorPageNotificationRead)
router.patch('/me/page-notifications/:id/unread', requireUser, markMyAuthorPageNotificationUnread)
router.delete('/me/page-notifications/:id', requireUser, deleteMyAuthorPageNotification)
router.get('/me/story-notifications', requireUser, getMyAuthorStoryNotifications)
router.patch('/me/story-notifications/read-all', requireUser, markAllMyAuthorStoryNotificationsRead)
router.patch('/me/story-notifications/:id/read', requireUser, markMyAuthorStoryNotificationRead)
router.patch('/me/story-notifications/:id/unread', requireUser, markMyAuthorStoryNotificationUnread)
router.delete('/me/story-notifications/:id', requireUser, deleteMyAuthorStoryNotification)
router.put('/me/page-notification-preferences/:type', requireUser, updateMyAuthorPageNotificationPreference)
router.put('/me/story-notification-preferences/:type', requireUser, updateMyAuthorStoryNotificationPreference)
router.get('/following', requireUser, getFollowedAuthorPages)
router.get('/following/posts/feed', requireUser, getFollowedAuthorPostsFeed)
router.get('/discover', requireUser, getDiscoverAuthorSuggestions)
router.get('/hashtags/suggest', requireUser, getAuthorHashtagSuggestions)
router.post('/hashtags/interest', requireUser, recordAuthorHashtagInterest)
router.get('/discover/posts/feed', requireUser, getDiscoverAuthorPostsFeed)
router.post(
  '/discover/posts/boost-engagement',
  discoverBoostIpLimit,
  requireUser,
  discoverBoostViewerLimit,
  recordAuthorAdDiscoverEngagement
)
router.post(
  '/discover/books/boost-engagement',
  discoverBoostIpLimit,
  requireUser,
  discoverBoostViewerLimit,
  recordAuthorAdDiscoverBookEngagement
)
router.get('/top', getTopAuthorPages)
router.get('/page/:pageUsername/works', getAuthorPageWorksPaginated)
router.get('/page/:pageUsername/followers', getAuthorPageFollowers)
router.get('/page/:pageUsername/reviews', getAuthorPageReviews)
router.get('/page/:pageUsername/transparency', getAuthorPageTransparency)
router.put('/page/:pageUsername/reviews/me', requireUser, upsertMyAuthorPageReview)
router.delete('/page/:pageUsername/reviews/me', requireUser, deleteMyAuthorPageReview)
router.get('/page/:pageUsername/block-status', requireUser, getReaderAuthorPageBlockStatus)
router.post('/page/:pageUsername/block', requireUser, blockReaderAuthorPage)
router.delete('/page/:pageUsername/block', requireUser, unblockReaderAuthorPage)
router.get('/page/:pageUsername/photos/:photoKind/summary', getAuthorPagePhotoSummary)
router.post('/page/:pageUsername/photos/:photoKind/react', requireUser, setAuthorPagePhotoReaction)
router.get('/page/:pageUsername/photos/:photoKind/comments', getAuthorPagePhotoComments)
router.post('/page/:pageUsername/photos/:photoKind/comments', requireUser, createAuthorPagePhotoComment)
router.patch('/page/:pageUsername/photos/:photoKind/comments/:commentId', requireUser, updateAuthorPagePhotoComment)
router.delete('/page/:pageUsername/photos/:photoKind/comments/:commentId', requireUser, deleteAuthorPagePhotoComment)
router.get('/page/:pageUsername', getPublicAuthorPage)
router.post(
  '/page/:pageUsername/follow',
  authorPageFollowIpLimit,
  requireUser,
  authorPageFollowAccountLimit,
  invalidatePublicStoriesAfterMutation,
  followAuthorPage
)
router.delete(
  '/page/:pageUsername/follow',
  authorPageFollowIpLimit,
  requireUser,
  authorPageFollowAccountLimit,
  invalidatePublicStoriesAfterMutation,
  unfollowAuthorPage
)
router.post('/me/payment-methods', authorPayoutWriteIpLimit, requireUser, authorPaymentMethodsWriteAccountLimit, requireAuthorPayoutMethod(), saveMyAuthorPaymentMethod)
router.post(
  '/create',
  requireUser,
  invalidateMyAuthorPageAfterMutation,
  invalidatePublicStoriesAfterMutation,
  createAuthorPage
)
router.put(
  '/avatar',
  requireUser,
  invalidateMyAuthorPageAfterMutation,
  invalidatePublicStoriesAfterMutation,
  updateAuthorAvatar
)
router.put(
  '/profile-images',
  requireUser,
  invalidateMyAuthorPageAfterMutation,
  invalidatePublicStoriesAfterMutation,
  updateAuthorProfileImages
)
router.put(
  '/me',
  requireUser,
  invalidateMyAuthorPageAfterMutation,
  invalidatePublicStoriesAfterMutation,
  updateMyAuthorPage
)
router.get('/page/:pageUsername/posts', getAuthorPagePosts)
router.post('/me/posts', requireUser, createMyAuthorPost)
router.get('/me/posts/trash', requireUser, getMyAuthorPostTrash)
router.patch('/me/posts/:postId', requireUser, updateMyAuthorPost)
router.patch('/me/posts/:postId/pin', requireUser, setMyAuthorPostPinned)
router.patch('/me/posts/:postId/trash', requireUser, moveMyAuthorPostToTrash)
router.patch('/me/posts/:postId/restore', requireUser, restoreMyAuthorPostFromTrash)
router.post('/me/posts/:postId/react', requireUser, setMyAuthorPostReaction)
router.get('/page/posts/:postId/notification-preference', requireUser, getMyAuthorPostNotificationPreference)
router.put('/page/posts/:postId/notification-preference', requireUser, updateMyAuthorPostNotificationPreference)
router.get('/me/posts/:postId/insights', requireUser, getMyAuthorPostInsights)
router.post('/page/posts/:postId/clicks', recordAuthorPostClick)
router.post(
  '/page/posts/views/batch',
  recordAuthorPostViewsBatch
)

router.post(
  '/page/posts/:postId/views',
  recordAuthorPostView,
  (_req, res) => res.status(204).end()
)
router.get('/page/posts/:postId', recordAuthorPostView, getAuthorPostById)

router.get('/page/posts/:postId/reactions', getAuthorPostReactions)
router.get('/page/posts/:postId/comments', getAuthorPostComments)
router.get('/page/posts/:postId/comments/:commentId', getAuthorPostCommentById)
router.get('/page/posts/:postId/comments/:commentId/replies', getAuthorPostCommentReplies)
router.post('/me/posts/:postId/comments', requireUser, createAuthorPostComment)
router.patch('/me/post-comments/:commentId', requireUser, updateOwnAuthorPostComment)
router.post('/me/post-comments/:commentId/like', requireUser, toggleAuthorPostCommentLike)
router.patch('/me/post-comments/:commentId/visibility', requireUser, setAuthorPostCommentHidden)
router.delete('/me/post-comments/:commentId', requireUser, deleteOwnAuthorPostComment)
router.get('/page/posts/:postId/echoes', requireUser, getAuthorPostEchoes)
router.post('/page/posts/:postId/echoes', requireUser, createAuthorPostEcho)
router.post('/page/:pageUsername/invite', requireUser, inviteAuthorPageFriend)

export default router
