import './src/config/sellerCompactEnvironment.bootstrap.js'
import express from 'express'
import cors from 'cors'
import { rateLimit } from 'express-rate-limit'
import dotenv from 'dotenv'
import { trafficDiagnosticMiddleware, markRequestDiagnostic } from './src/services/trafficDiagnostic.service.js'
import healthRoutes from './src/routes/health.routes.js'
import slidesRoutes from './src/routes/slides.routes.js'
import authRoutes from './src/routes/auth.routes.js'
import booksRoutes from './src/routes/books.routes.js'
import usersRoutes from './src/routes/users.routes.js'
import authorsRoutes from './src/routes/authors.routes.js'
import authorAdsRoutes from './src/routes/authorAds.routes.js'
import storiesRoutes from './src/routes/stories.routes.js'
import storyMediaRoutes from './src/routes/storyMedia.routes.js'
import mangaDirectUploadRoutes from './src/routes/mangaDirectUpload.routes.js'
import publicStoriesRoutes from './src/routes/publicStories.routes.js'
import { getPublicStoryById } from './src/controllers/publicStories.controller.js'
import { inspectStoryDetailRoute, respondToStoryDetailFallthrough } from './src/services/storyDetailDiagnostics.service.js'
import adminExclusiveRoutes from './src/routes/adminExclusive.routes.js'
import genresRoutes from './src/routes/genres.routes.js'
import commentsRoutes from './src/routes/comments.routes.js'
import commentTrashRoutes from './src/routes/commentTrash.routes.js'
import reactionsRoutes from './src/routes/reactions.routes.js'
import adminCommentsRoutes from './src/routes/adminComments.routes.js'
import libraryRoutes from './src/routes/library.routes.js'
import purchaseRoutes from './src/routes/purchase.routes.js'
import adminPurchasesRoutes from './src/routes/adminPurchases.routes.js'
import adminActivityRoutes from './src/routes/adminActivity.routes.js'
import telegramRoutes from './src/routes/telegram.routes.js'
import { startTelegramUserListener } from './src/listeners/telegramUserListener.js'
import unlocksRoutes from './src/routes/unlocks.routes.js'
import { mountReferralRoutes } from './src/routes/referralMount.routes.js'
import { mountSellerRoutes } from './src/routes/sellerMount.routes.js'
import { createSellerRuntimeOptions } from './src/services/sellerRuntimeConfig.service.js'
import { resolveReferralBrowserCapabilities } from './src/services/referralBrowserCapabilities.service.js'
import { requireUser } from './src/middleware/user.middleware.js'
import shadowMallProductsRoutes from './src/routes/shadowMallProducts.routes.js'
import discoverInsightsRoutes from './src/routes/discoverInsights.routes.js'
import adminCommunityRoutes from './src/routes/adminCommunity.routes.js'
import adminSpamGuardRoutes from './src/routes/adminSpamGuard.routes.js'
import tasksRoutes from './src/routes/tasks.routes.js'
import adminStoriesRoutes from './src/routes/adminStories.routes.js'
import adminRankingRoutes from './src/routes/adminRanking.routes.js'
import { startDistributionLifecycleScheduler } from './src/services/storyDistributionLifecycleScheduler.service.js'
import notificationsRoutes from './src/routes/notifications.routes.js'
import readerMailsRoutes from './src/routes/readerMails.routes.js'
import chatRoutes from './src/routes/chat.routes.js'
import adminNotificationsRoutes from './src/routes/adminNotifications.routes.js'
import advertisementsRoutes from './src/routes/advertisements.routes.js'
import smartAdRoutes from './src/routes/smartAd.routes.js'
import smartPdfRoutes from './src/routes/smartPdf.routes.js'
import smartPromotionRoutes from './src/routes/smartPromotion.routes.js'
import smartAdAdminRoutes from './src/routes/smartAdAdmin.routes.js'
import googleAdsSettingsRoutes from './src/routes/googleAdsSettings.routes.js'
import adminBlockListRoutes from './src/routes/adminBlockList.routes.js'
import adminReaderMailsRoutes from './src/routes/adminReaderMails.routes.js'
import authorMediaRoutes from './src/routes/authorMedia.routes.js'
import authorStoreRoutes from './src/routes/authorStore.routes.js'
import authorPreOrderRoutes from './src/routes/authorPreOrder.routes.js'
import authorCharacterRoutes from './src/routes/authorCharacter.routes.js'
import publicCharacterDiscoveryRoutes from './src/routes/publicCharacterDiscovery.routes.js'
import authorCharacterPrivateUploadRoutes from './src/routes/authorCharacterPrivateUpload.routes.js'
import authorCharacterRelationshipsRoutes from './src/routes/authorCharacterRelationships.routes.js'
import readerCharacterRelationshipsRoutes from './src/routes/readerCharacterRelationships.routes.js'
import { startCharacterSeoPublisher } from './src/services/authorCharacterSeoPublisher.service.js'
import { startStorySeoScheduler } from './src/services/seo/seoSchedulerRuntime.service.js'
import { seoMutationWake } from './src/middleware/seoMutationWake.middleware.js'
import { createMemberContentRuntime } from './src/middleware/memberContentRuntime.middleware.js'
import { pruneOldCharacterViews } from './src/services/authorCharacterDiscovery.service.js'
import adminCharacterRegistrationRoutes from './src/routes/adminCharacterRegistration.routes.js'
import { startAuthorCharacterMediaCleanup } from './src/services/authorCharacterMediaCleanup.service.js'
import { startRelationshipCoverCleanup } from './src/services/characterRelationships/coverCleanupScheduler.js'
import authorPreOrderReportsRoutes from './src/routes/authorPreOrderReports.routes.js'
import adminIncomeRoutes from './src/routes/adminIncome.routes.js'
import { startAdminMediaJobWorker } from './src/services/adminMediaJobRuntime.service.js'
import adminBalanceRoutes from './src/routes/adminBalance.routes.js'
import visitorAnalyticsRoutes from './src/routes/visitorAnalytics.routes.js'
import { createSpamGuard } from './src/middleware/spamGuard.middleware.js'
import { globalMediaUploadGuard } from './src/middleware/globalMediaUploadGuard.middleware.js'
import { directUploadIngressGuard } from './src/middleware/directUploadIngressGuard.middleware.js'
import { workDetector, startWorkDetectorMonitor } from './src/middleware/workDetector.middleware.js'
import { ipsEnforcement } from './src/middleware/ipsEnforcement.middleware.js'
import { sensitivePathGuard } from './src/middleware/sensitivePathGuard.middleware.js'
import { workKillSwitch } from './src/middleware/workKillSwitch.middleware.js'
import { startWorkKillSwitchService } from './src/services/workKillSwitch.service.js'
import { startSecurityResponseAssistant } from './src/services/securityResponseAssistant.service.js'
import {
  startSecuritySupervisor,
  getSecuritySupervisorSnapshot,
} from './src/services/securitySupervisor.service.js'

import { subscribeSecurityEvents } from './src/services/securityControlPlane.service.js'
import { evaluateHeavyJobAdmission } from './src/services/memoryGuard.service.js'
import { createSecurityReportsRuntime } from './src/services/securityReports/securityReportsRuntime.js'
import { createSecurityReportExternalIngest } from './src/services/securityReports/securityReportExternalIngest.js'
import { createAdminSecurityReportsRouter } from './src/routes/adminSecurityReports.routes.js'
import { createSecurityReportExternalRouter } from './src/routes/securityReportExternal.routes.js'
import adminTaskCenterRoutes from './src/routes/adminTaskCenter.routes.js'
import adminLoginGuardRoutes from './src/routes/adminLoginGuard.routes.js'
import adminDeviceAccessRoutes from './src/routes/adminDeviceAccess.routes.js'
import adminTwoFactorRoutes from './src/routes/adminTwoFactor.routes.js'
import adminPasskeyPinRoutes from './src/routes/adminPasskeyPin.routes.js'
import adminBinanceRoutes from './src/routes/adminBinance.routes.js'
import binanceRuntimeWorkerRoutes from './src/routes/binanceRuntimeWorker.routes.js'
import adminDiscoverControlRoutes from './src/routes/adminDiscoverControl.routes.js'
import contentVersionsRoutes from './src/routes/contentVersions.routes.js'
import giftsRoutes from './src/routes/gifts.routes.js'
import echoesRoutes from './src/routes/echoes.routes.js'
import echoV2Routes from './src/routes/echoV2.routes.js'
import authorStoriesRoutes from './src/routes/authorStories.routes.js'
import readerStoriesRoutes from './src/routes/readerStories.routes.js'
import discoverStoriesRoutes from './src/routes/discoverStories.routes.js'
import discoverSearchRoutes from './src/routes/discoverSearch.routes.js'
import { startReaderStoriesCleanup } from './src/controllers/readerStories.controller.js'
import { startAuthorStoriesCleanup } from './src/controllers/authorStories.controller.js'
import { startAuthorCommentCleanup } from './src/services/authorCommentCleanup.service.js'
import { startAuthorPostCleanup } from './src/services/authorPostCleanup.service.js'
import { startCommentTrashCleanup } from './src/services/commentTrashCleanup.service.js'
import { startReaderLibraryTrashCleanup } from './src/services/readerLibraryTrashCleanup.service.js'
import { startAuthorStorePdfCleanup } from './src/services/authorStorePdfCleanupRuntime.service.js'
import { startStudioYoutubeHealthWorker } from './src/services/shadowStudioYoutubeHealthWorker.service.js'
import fastRoutes from './src/routes/fast.routes.js'
import studioAnalyticsRoutes from './src/routes/shadowStudioAnalytics.routes.js'
import studioChannelAnalyticsRoutes from './src/routes/shadowStudioChannelAnalytics.routes.js'
import studioAdvancedAnalyticsRoutes from './src/routes/shadowStudioAdvancedMetrics.routes.js'
import studioAudienceAnalyticsRoutes from './src/routes/shadowStudioAudienceAnalytics.routes.js'
import studioTrendsAnalyticsRoutes from './src/routes/shadowStudioTrendsAnalytics.routes.js'
import studioVideoTypeRoutes from './src/routes/shadowStudioVideoType.routes.js'
import studioContentPlaylistRoutes from './src/routes/shadowStudioContentPlaylists.routes.js'
import studioMeRoutes from './src/routes/shadowStudioMe.routes.js'
import contentReportsRoutes from './src/routes/contentReports.routes.js'
import adminReportsRoutes from './src/routes/adminReports.routes.js'
import adminAuthorReviewsRoutes from './src/routes/adminAuthorReviews.routes.js'
import savedPostsRoutes from './src/routes/savedPosts.routes.js'
import helpCenterRoutes from './src/routes/helpCenter.routes.js'
import supportRequestsRoutes from './src/routes/supportRequests.routes.js'
import readerPostsRoutes from './src/routes/readerPosts.routes.js'
import readingProgressRoutes from './src/routes/readingProgress.routes.js'
import readerPresenceRoutes from './src/routes/readerPresence.routes.js'
import shareProfileRoutes from './src/routes/shareProfile.routes.js'
import adminChatStoryGalleryRoutes from './src/routes/adminChatStoryGallery.routes.js'
import adminMediaLibraryRoutes from './src/routes/adminMediaLibrary.routes.js'
import adminStickerLibraryRoutes from './src/routes/adminStickerLibrary.routes.js'
import chatStoryStickersRoutes from './src/routes/chatStoryStickers.routes.js'
import { adminProfileFramesRouter, readerProfileFramesRouter } from './src/routes/profileFrames.routes.js'
import adminChatStoryLibraryRoutes from './src/routes/adminChatStoryLibrary.routes.js'
import adminChatEvidenceRoutes from './src/routes/adminChatEvidence.routes.js'
import { startChatRetentionCleanup } from './src/services/chatRetentionCleanup.service.js'
import monthlyVoteRoutes from './src/routes/monthlyVote.routes.js'
import adminMonthlyVoteRoutes from './src/routes/adminMonthlyVote.routes.js'
import eventsRoutes from './src/routes/events.routes.js'
import adminEventsRoutes from './src/routes/adminEvents.routes.js'
import adminReadEventPreflightRoutes from './src/routes/adminReadEventPreflight.routes.js'
import shadowReadEventRewardsRoutes from './src/routes/shadowReadEventRewards.routes.js'
import shadowReadEventRoutes from './src/routes/shadowReadEvent.routes.js'
import adminRolesRoutes from './src/routes/adminRoles.routes.js'
import adminAccountsRoutes from './src/routes/adminAccounts.routes.js'
import lifecycleServiceModule from './src/services/accountLifecycle.service.cjs'
import lifecycleRouterModule from './src/routes/deletedAccounts.routes.cjs'
import { supabase as lifecycleSupabase } from './src/config/supabase.js'
import { requireAdminPermission as lifecycleAdminPermission, requireAdminSession } from './src/middleware/adminPermission.middleware.js'
import adminSupportChatRoutes from './src/routes/adminSupportChat.routes.js'
import adminSupportChatActionsRoutes from './src/routes/adminSupportChatActions.routes.js'
import adminSupportChatFoldersRoutes from './src/routes/adminSupportChatFolders.routes.js'
import readerSupportChatRoutes from './src/routes/readerSupportChat.routes.js'
import adminSupportNotificationRoutes from './src/routes/adminSupportNotification.routes.js'
import adminSupportNotificationStreamRoutes from './src/routes/adminSupportNotificationStream.routes.js'
import { adminSupportSeenRoutes, readerSupportSeenRoutes } from './src/routes/adminSupportSeen.routes.js'
import adminSupportMessageActionsRoutes from './src/routes/adminSupportMessageActions.routes.js'
import { adminSupportBlockRoutes, readerSupportBlockRoutes } from './src/routes/adminSupportBlock.routes.js'
import { adminSupportImagesRoutes, readerSupportImagesRoutes } from './src/routes/supportChatImages.routes.js'
import { readerSupportPinsRoutes, adminSupportPinsRoutes } from './src/routes/supportChatPins.routes.js'
import adminSearchInsightsRoutes from './src/routes/adminSearchInsights.routes.js'
import { createGrowthIntegration } from './src/growthAnalysis/growthIntegration.service.js'
import adminBoostInsightsRoutes from './src/routes/adminBoostInsights.routes.js'
import adminAuthorAdsRoutes from './src/routes/adminAuthorAds.routes.js'
import { startBoostAnalyticsRetention } from './src/services/boostAnalyticsTracking.service.js'
import musicRoutes from './src/routes/music.routes.js'
import { startMangaR2DeleteRetryWorker } from './src/services/mangaR2DeleteRetry.service.js'
import { startHeavyMediaWorkerCoordinator } from './src/services/heavyMediaWorkerCoordinator.service.js'
import { startResourceController } from './src/services/resourceController/resourceController.js'
import { startAuthorStoryPushQueue } from './src/services/authorStoryPushQueue.service.js'
import { startMassMentionWorker } from './src/services/massMentionWorker.service.js'
import { startStoryEpisodePushScheduler } from './src/services/storyEpisodePushScheduler.js'
import { startTelegramPromotionScheduler } from './src/services/telegramPromotion/runtime.service.js'
import adminTelegramPromotionRoutes from './src/routes/adminTelegramPromotion.routes.js'
import adminSocialPromotionRoutes from './src/routes/adminSocialPromotion.routes.js'
import adminSocialOAuthRoutes from './src/routes/adminSocialOAuth.routes.js'
import adminSunoConnectionRoutes from './src/routes/adminSunoConnection.routes.js'
import adminSocialConnectionLanguageRoutes from './src/routes/adminSocialConnectionLanguage.routes.js'
import adminSocialOAuthLinkRoutes from './src/routes/adminSocialOAuthLink.routes.js'
import publicSocialOAuthLinkRoutes from './src/routes/publicSocialOAuthLink.routes.js'
import adminTikTokConnectionsRoutes from './src/routes/adminTikTokConnections.routes.js'
import adminTikTokPostingRoutes from './src/routes/adminTikTokPosting.routes.js'
import adminTelegramPromotionDestinationsRoutes from './src/routes/adminTelegramPromotionDestinations.routes.js'
import adminTelegramPromotionPrimaryRoutes from './src/routes/adminTelegramPromotionPrimary.routes.js'
import { startThreadsTokenMaintenance } from './src/services/socialMedia/threadsTokenRuntime.service.js'
import { startTikTokTokenMaintenance } from './src/services/socialMedia/tiktokTokenRuntime.service.js'
import { startTikTokPostingRuntime } from './src/services/socialMedia/tiktokPostingRuntime.service.js'
import { startSocialPromotionScheduler } from './src/services/socialMedia/runtime.service.js'
import { startAuthorAutoPostScheduler } from './src/services/socialMedia/authorAutoPostBootstrap.service.js'
import { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'
import { createAdminAutoPostRuntime } from './src/services/adminAutoPost/runtime.service.js'

import { createContentBootstrap } from './src/services/adminAIContent/bootstrap.js'
import { createAdminAIContentRouter } from './src/routes/adminAIContent.routes.js'
import { decryptSocialToken } from './src/services/socialMedia/tokenVault.service.js'
import { createAdminAutoPostCleanupStorage } from './src/services/adminAutoPost/cleanupStorage.service.js'
import { mountAuthorAutoPostRoutes } from './src/routes/authorAutoPostMount.routes.js'
import adminTelegramEventsRoutes from './src/routes/adminTelegramEvents.routes.js'
import { startTelegramEventScheduler } from './src/services/telegramEvent/integration.service.js'
import { startSmartAdMaintenanceScheduler } from './src/services/smartAdMaintenance.service.js'
import { startBinanceUsdtAlertWorker } from './src/services/binanceUsdtAlertWorker.service.js'
import { startTelegramMissingReportRecovery } from './src/services/telegramMissingReportRecovery.service.js'
import { startAuthorStorePdfAutoRecovery } from './src/services/authorStorePdfAutoRecovery.service.js'
import { startShadowReadEventDailySettlement } from './src/services/shadowReadEventDailySettlement.service.js'
import { startShadowReadEventAutoCycle } from './src/services/shadowReadEventAutoCycle.service.js'
import {
  memoryIncidentTracer,
  startMemoryIncidentMonitor,
} from './src/services/memoryIncidentTracer.service.js'
import storyTranslationRoutes from './src/routes/storyTranslation.routes.js'
import shadowDocsReviewAIRoutes from './src/routes/shadowDocsReviewAI.routes.js'
import spinRoutes from './src/routes/spin.routes.js'
import gameSettingsRoutes from './src/routes/gameSettings.routes.js'
import adminGameSettingsRoutes from './src/routes/adminGameSettings.routes.js'
import adminWorkRoutes from './src/routes/adminWork.routes.js'
import adminSystemControlRoutes from './src/routes/adminSystemControl.routes.js'
import adminInfrastructureDiagnosticsRoutes from './src/routes/adminInfrastructureDiagnostics.routes.js'
import { startInfrastructureMonitor } from './src/services/infrastructureDiagnostics/runtime.service.js'
import adminResourceCostRoutes from './src/routes/adminResourceCost.routes.js'
import shadowAiPreOrderRoutes from './src/routes/shadowAiPreOrder.routes.js'
import paymentReceiptRoutes from './src/routes/paymentReceipt.routes.js'
import paymentReceiptCampaignsRoutes from './src/routes/paymentReceiptCampaigns.routes.js'
import paymentReceiptReviewRoutes from './src/routes/paymentReceiptReview.routes.js'
import paymentReceiptOrderBindingRoutes from './src/routes/paymentReceiptOrderBinding.routes.js'
import paymentReceiptApprovalReadinessRoutes from './src/routes/paymentReceiptApprovalReadiness.routes.js'
import shadowAcademyReaderRoutes from './src/routes/shadowAcademyReader.routes.js'
import adminShadowAiRoutes from './src/routes/adminShadowAi.routes.js'
import adminShadowAiChatRoutes from './src/routes/adminShadowAiChat.routes.js'
import adminShadowAiSafetyRoutes from './src/routes/adminShadowAiSafety.routes.js'
import adminShadowLocalAiRoutes from './src/routes/adminShadowLocalAi.routes.js'
import adminShadowGeminiRoutes from './src/routes/adminShadowGemini.routes.js'
import adminShadowQaRoutes from './src/routes/adminShadowQa.routes.js'
import { shadowGeminiLearningInstance } from './src/services/shadowAi/gemini/shadowGeminiLearningInstance.service.js'
import { createAdminShadowAcademyRouter } from './src/routes/adminShadowAcademy.routes.js'
import { shadowAcademyInstance } from './src/services/shadowAi/academy/shadowAcademyInstance.service.js'
import { startSystemUsagePersistence } from './src/services/systemUsagePersistence.service.js'
import { startDatabaseIoMonitor } from './src/services/databaseIoMonitor.service.js'
import { startSystemUsageAnomalyDetector } from './src/services/systemUsageAnomaly.service.js'
import { startSystemUsageIncidentService } from './src/services/systemUsageIncident.service.js'
import { startSystemUsageRegressionWatch } from './src/services/systemUsageRegression.service.js'
import adminAppSettingsRoutes from './src/routes/adminAppSettings.routes.js'
import adminSmartDictionaryRoutes from './src/routes/adminSmartDictionary.routes.js'
import learningTokenRoutes from './src/services/smartDictionary/learningTokenRoute.js'
import publicAppSettingsRoutes from './src/routes/publicAppSettings.routes.js'
import publicCountrySettingsRoutes from './src/routes/publicCountrySettings.routes.js'
import { backendOriginAudit } from './src/middleware/backendOriginAudit.middleware.js'
import adminDeviceOfflineRoutes from './src/routes/adminDeviceOffline.routes.js'
import adminCountrySettingsRoutes from './src/routes/adminCountrySettings.routes.js'
import adminReaderClassificationRoutes from './src/routes/adminReaderClassification.routes.js'
import readerOfflineControlRoutes from './src/routes/readerOfflineControl.routes.js'
import storyEpisodePushWakeRoutes from './src/routes/storyEpisodePushWake.routes.js'
import mediaDirectRoutes from './src/routes/mediaDirect.routes.js'
import readerActivityHistoryRoutes from './src/routes/readerActivityHistory.routes.js'
import readerReadingSummaryRoutes from './src/routes/readerReadingSummary.routes.js'
import readerChatThemesRoutes from './src/routes/readerChatThemes.routes.js'
import readerChatIndicatorRoutes from './src/routes/readerChatIndicator.routes.js'
import { requireAdmin } from './src/middleware/auth.middleware.js'
import imageLoadDiagnosticsRoutes from './src/routes/imageLoadDiagnostics.routes.js'
import { readerHealthPublicRoutes, readerHealthAdminRoutes } from './src/routes/readerHealthTelemetry.routes.js'
import requestOriginDiagnosticsRoutes from './src/routes/requestOriginDiagnostics.routes.js'
import { storyCreationErrorPublicRoutes, storyCreationErrorAdminRoutes } from './src/routes/storyCreationErrorMonitoring.routes.js'
import { adminSupportDeletedContentRoutes } from './src/routes/adminSupportDeletedContent.routes.js'
import { startSupportDeletedCleanup } from './src/services/supportDeletedCleanup.service.js'
import { deletePrivateSupportImage } from './src/services/supportChatPrivateR2.service.js'

dotenv.config()

const app = express()
app.use(backendOriginAudit)
app.use(trafficDiagnosticMiddleware)
const FIVE_XX_LOG_LIMIT_PER_MINUTE = 120
let fiveXXWindowStartedAt = Date.now()
let fiveXXLogged = 0
let fiveXXSuppressed = 0

function safeDiagnosticText(value, maximum = 180) {
  return String(value ?? '')
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(token|password|secret|authorization|api[_-]?key|cookie)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, '[UUID]')
    .slice(0, maximum)
}

function diagnosticRoute(req) {
  const routePath = req.route?.path
  if (typeof routePath === 'string') {
    return `${req.baseUrl || ''}${routePath}`.slice(0, 200)
  }
  const parts = String(req.path || '/').split('/').filter(Boolean)
  return `/${parts.slice(0, 2).join('/')}/:unknown`.slice(0, 200)
}

app.use((req, res, next) => {
  const started = Date.now()
  const traceId = `${started.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const progress = req.method === 'POST' && req.path === '/api/reading-progress'
  const view = req.method === 'POST' && /^\/api\/public\/stories\/[^/]+\/episodes\/[^/]+\/view\/?$/.test(req.path)
  let responseCode = null
  let responseDetail = null
  let responseType = 'other'

  req.shadowTraceId = traceId

  const originalJson = res.json
  res.json = function diagnosticJson(body) {
    if (res.statusCode >= 500 && body && typeof body === 'object') {
      responseType = 'json'
      const rawError = body.error
      const rawCode = body.code || (rawError && typeof rawError === 'object' ? rawError.code : null)
      const rawDetail = typeof rawError === 'string'
        ? rawError
        : rawError?.message || body.message || null
      responseCode = rawCode ? safeDiagnosticText(rawCode, 60) : null
      responseDetail = rawDetail ? safeDiagnosticText(rawDetail) : null
    }
    return originalJson.call(this, body)
  }

  res.once('finish', () => {
    const status = Number(res.statusCode || 0)
    if (status >= 500) {
      const now = Date.now()
      if (now - fiveXXWindowStartedAt >= 60_000) {
        if (fiveXXSuppressed) {
          console.warn('[API_5XX_SUPPRESSED]', JSON.stringify({
            previous_minute_suppressed: fiveXXSuppressed,
          }))
        }
        fiveXXWindowStartedAt = now
        fiveXXLogged = 0
        fiveXXSuppressed = 0
      }
      if (fiveXXLogged >= FIVE_XX_LOG_LIMIT_PER_MINUTE) {
        fiveXXSuppressed += 1
        return
      }
      fiveXXLogged += 1
      console.error('[API_5XX_DETAIL]', JSON.stringify({
        time: new Date(now).toISOString(),
        trace_id: traceId,
        method: req.method,
        route: diagnosticRoute(req),
        sort: /^[a-z0-9_-]{1,40}$/i.test(String(req.query?.sort || ''))
          ? req.query.sort : null,
        status,
        duration_ms: now - started,
        response_type: responseType,
        error_code: responseCode,
        error_detail: responseDetail,
        public_cache: String(res.getHeader('X-Shadow-Public-Stories-Cache') || 'NONE').slice(0, 20),
        spam_guard: String(res.getHeader('X-Spam-Guard') || 'NONE').slice(0, 30),
      }))
    } else if ((progress || view) && status >= 400) {
      console.warn('[READ_ACTIVITY_4XX]', JSON.stringify({
        time: new Date().toISOString(),
        route: progress ? 'reading-progress' : 'episode-view',
        status,
        durationMs: Date.now() - started,
      }))
    }
  })
  next()
})

app.use(memoryIncidentTracer)
app.use(sensitivePathGuard)

const STORAGE_CLEANUP_INTERVAL_MS =
  24 * 60 * 60 * 1000
let storageCleanupRunning = false

async function runStorageMigrationCleanupJob() {
  if (storageCleanupRunning) return

  storageCleanupRunning = true

  try {
    const {
      runStorageMigrationCleanup,
    } = await import(
      './src/services/storageMigrationCleanup.service.js'
    )

    const result =
      await runStorageMigrationCleanup()

    console.log(
      'STORAGE_MIGRATION_CLEANUP:',
      JSON.stringify({
        enabled: result.enabled,
        scanned: result.scanned,
        deleted: result.deleted,
        blocked_active_reference:
          result.blocked_active_reference,
        blocked_r2_verification:
          result.blocked_r2_verification,
        delete_failed:
          result.delete_failed,
        scan_failed:
          Boolean(result.scan_failed),
      })
    )
  } catch (error) {
    console.error(
      'STORAGE_MIGRATION_CLEANUP_ERROR:',
      error
    )
  } finally {
    storageCleanupRunning = false
  }
}

function startStorageMigrationCleanupScheduler() {
  const enabled =
    String(
      process.env
  .STORAGE_MIGRATION_CLEANUP_ENABLED ??
  'false'
    )
      .trim()
      .toLowerCase() !== 'false'

  if (!enabled) {
    console.log(
      'STORAGE_MIGRATION_CLEANUP: disabled'
    )
    return
  }

  runStorageMigrationCleanupJob()

  const timer = setInterval(
    runStorageMigrationCleanupJob,
    STORAGE_CLEANUP_INTERVAL_MS
  )

  timer.unref?.()
}

const readerOrigins = Object.freeze([
  'https://shadowerabook.site',
  'https://www.shadowerabook.site',
])

const allowedOrigins = [
  process.env.FRONTEND_URL,
  process.env.ADMIN_URL,
  ...readerOrigins,
  'https://admin.shadowerabook.site',
  'https://shadow-backend-kucw.onrender.com',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:3000',
  'http://localhost:5000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5000',
].filter(Boolean)

const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true)
    return callback(new Error(`Not allowed by CORS: ${origin}`))
  },
  credentials: true,
  maxAge: 600,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Binance-Grant',
    'X-Story-Payout-Access',
    'X-Staff-Accounts-Unlock',
    'X-Admin-Name',
    'X-Admin-Actor',
    'X-Admin-Id',
    'X-Shadow-Visitor-Id',
    'X-Shadow-Circuit-Canary',
    'X-Shadow-Page',
    'X-Shadow-Visibility',
    'X-Shadow-Country-Ticket',
  ],
  exposedHeaders: ['X-Reader-Token', 'X-Spin-Search-Remaining'],
}

function auditAuthorStorePdfUpload(req, res, next) {
  const path = String(req.path || '').split('?')[0]
  if (path !== '/api/author-store/me/pdfs/upload-private') return next()
  if (req.method !== 'POST' && req.method !== 'OPTIONS') return next()

  const trace = String(req.query.trace || '')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 80) || 'none'
  const started = Date.now()
  const context = {
    trace,
    method: req.method,
    declared_bytes: Number(req.headers['content-length'] || 0),
    origin: String(req.headers.origin || '').slice(0, 180),
  }
  let finished = false

  console.info('PDF_UPLOAD_REQUEST_RECEIVED', JSON.stringify(context))

  res.once('finish', () => {
    finished = true
    console.info('PDF_UPLOAD_HTTP_COMPLETED', JSON.stringify({
      ...context,
      status: res.statusCode,
      duration_ms: Date.now() - started,
    }))
  })

  res.once('close', () => {
    if (finished) return
    console.error('PDF_UPLOAD_CONNECTION_CLOSED', JSON.stringify({
      ...context,
      status: res.statusCode,
      duration_ms: Date.now() - started,
    }))
  })

  req.once('aborted', () => {
    console.warn('PDF_UPLOAD_REQUEST_ABORTED', JSON.stringify({
      ...context,
      duration_ms: Date.now() - started,
    }))
  })

  next()
}

app.use(auditAuthorStorePdfUpload)
app.use((req, res, next) => {
  const origin = req.headers.origin
  if (origin && !allowedOrigins.includes(origin)) {
    return res.status(403).json({
      ok: false, code: 'CORS_ORIGIN_DENIED', message: 'Origin not allowed'
    })
  }
  next()
})
app.options('/api/author-store/me/pdfs/upload-private', cors({ ...corsOptions, allowedHeaders: undefined }))
app.use(cors(corsOptions))
app.options('*', cors(corsOptions))
const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 6000,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: (req) => (
    req.method === 'OPTIONS' ||
    !req.path.startsWith('/api/') ||
    (req.method === 'POST' && (
      req.path.startsWith('/api/purchase/aba/callback') ||
      req.path.startsWith('/api/author-store/telegram/webhook')
    ))
  ),
  message: {
    ok: false,
    code: 'API_RATE_LIMITED',
    message: 'Too many requests. Please try again later.',
  },
})
app.use(apiRateLimiter)
app.use(workKillSwitch)
app.use(workDetector)
app.use(ipsEnforcement)
app.use('/api', directUploadIngressGuard)
app.locals.directUploadIngressGuardMounted = true

// Security Reports — disabled by default.
let securityReportsRuntime = null
let securityReportsAdminRouter = null

if (process.env.SHADOW_SECURITY_REPORTS_ENABLED === 'true') {
  try {
    const runtime = createSecurityReportsRuntime({
      db: lifecycleSupabase,
      subscribeSecurityEvents,
      getSecuritySupervisorSnapshot,
      evaluateHeavyJobAdmission,
      env: process.env,
    })

    securityReportsAdminRouter =
      createAdminSecurityReportsRouter(runtime)

    securityReportsRuntime = runtime
  } catch {
    console.error('SECURITY_REPORTS_INIT_FAILED')
  }
}

// Mount before the global JSON parser so HMAC
// verification receives the original request bytes.
if (
  securityReportsRuntime &&
  process.env.SHADOW_SECURITY_EXTERNAL_INGEST_ENABLED === 'true'
) {
  try {
    const externalIngest = createSecurityReportExternalIngest({
      db: lifecycleSupabase,
      repository: securityReportsRuntime.externalRepository,
      env: process.env,
    })
    app.use(
      '/api/internal/security-reports',
      createSecurityReportExternalRouter(externalIngest)
    )
  } catch {
    console.error('SECURITY_REPORT_EXTERNAL_INIT_FAILED')
  }
}

const receiptRouteNotFound = (req, res) =>
  res.status(404).json({
    ok: false,
    code: 'RECEIPT_ROUTE_NOT_FOUND',
  })

app.use(
  '/api/payment-receipts',
  paymentReceiptRoutes,
  receiptRouteNotFound
)

app.use(
  '/api/payment-receipt-campaigns',
  paymentReceiptCampaignsRoutes,
  receiptRouteNotFound
)

app.use(
  '/api/payment-receipt-review',
  paymentReceiptReviewRoutes,
  receiptRouteNotFound
)

app.use(
  '/api/payment-receipt-order-binding',
  paymentReceiptOrderBindingRoutes,
  receiptRouteNotFound
)

app.use(
  '/api/payment-receipt-approval-readiness',
  paymentReceiptApprovalReadinessRoutes,
  receiptRouteNotFound
)

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true, limit: '10mb' }))
app.use('/api', globalMediaUploadGuard)

const MEMORY_DIAGNOSTIC_ENABLED =
  String(process.env.MEMORY_DIAGNOSTIC_ENABLED ?? 'true')
    .trim()
    .toLowerCase() !== 'false'

const MEMORY_DIAGNOSTIC_DELTA_BYTES = 4 * 1024 * 1024
const MEMORY_DIAGNOSTIC_SLOW_MS = 1200
const MEMORY_DIAGNOSTIC_HIGH_RSS_BYTES = 350 * 1024 * 1024

function memoryMb(bytes) {
  return Number((Number(bytes || 0) / 1024 / 1024).toFixed(1))
}

function memorySnapshot(memory = process.memoryUsage()) {
  return {
    rss_mb: memoryMb(memory.rss),
    heap_used_mb: memoryMb(memory.heapUsed),
    heap_total_mb: memoryMb(memory.heapTotal),
    external_mb: memoryMb(memory.external),
    array_buffers_mb: memoryMb(memory.arrayBuffers),
  }
}

if (MEMORY_DIAGNOSTIC_ENABLED) {
  app.use((req, res, next) => {
    const startedAt = process.hrtime.bigint()
    const before = process.memoryUsage()
    let finished = false

    const report = () => {
      if (finished) return
      finished = true

      const after = process.memoryUsage()
      const durationMs =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000
      const rssDelta = after.rss - before.rss

      if (
        rssDelta >= MEMORY_DIAGNOSTIC_DELTA_BYTES ||
        durationMs >= MEMORY_DIAGNOSTIC_SLOW_MS ||
        res.statusCode >= 500
      ) {
        console.log(
          'MEMORY_DIAG',
          JSON.stringify({
            method: req.method,
            path: req.path,
            status: res.statusCode,
            duration_ms: Number(durationMs.toFixed(1)),
            content_length: Number(req.headers['content-length'] || 0),
            rss_delta_mb: memoryMb(rssDelta),
            before: memorySnapshot(before),
            after: memorySnapshot(after),
          })
        )
      }
    }

    res.once('finish', report)
    res.once('close', report)
    next()
  })

  let lastHighRss = process.memoryUsage().rss

  const memoryWatchTimer = setInterval(() => {
    const current = process.memoryUsage()

    if (
      current.rss >= MEMORY_DIAGNOSTIC_HIGH_RSS_BYTES &&
      current.rss > lastHighRss
    ) {
      lastHighRss = current.rss
      console.log(
        'MEMORY_HIGH_WATER',
        JSON.stringify(memorySnapshot(current))
      )
    }
  }, 15000)

  memoryWatchTimer.unref?.()
}


const visitorTrackingSpamGuard = createSpamGuard({
  scope: 'visitor_tracking',
  threshold: 60,
  windowSeconds: 60,
})

const accountAccessSpamGuard = createSpamGuard({
  scope: 'account_access',
  threshold: 120,
  windowSeconds: 60,
})

const readerActionSpamGuard = createSpamGuard({
  scope: 'reader_actions',
  threshold: 120,
  windowSeconds: 60,
})

const readerReadSpamGuard = createSpamGuard({
  scope: 'reader_read',
  threshold: 300,
  windowSeconds: 60,
})

const communityWriteSpamGuard = createSpamGuard({
  scope: 'community_write',
  threshold: 120,
  windowSeconds: 60,
})

const episodeViewSpamGuard = createSpamGuard({
  scope: 'episode_views',
  threshold: 60,
  windowSeconds: 60,
})

const readingProgressWriteSpamGuard = createSpamGuard({
  scope: 'reading_progress',
  threshold: 120,
  windowSeconds: 60,
})

const taskProgressSpamGuard = createSpamGuard({
  scope: 'task_progress',
  threshold: 60,
  windowSeconds: 60,
})

const rewardActionSpamGuard = createSpamGuard({
  scope: 'reward_actions',
  threshold: 30,
  windowSeconds: 60,
  failOpen: false,
})

const giftActionSpamGuard = createSpamGuard({
  scope: 'gift_actions',
  threshold: 30,
  windowSeconds: 60,
  failOpen: false,
})

const supportActionSpamGuard = createSpamGuard({
  scope: 'support_actions',
  threshold: 20,
  windowSeconds: 60,
})

const reportActionSpamGuard = createSpamGuard({
  scope: 'report_actions',
  threshold: 20,
  windowSeconds: 60,
})

const storyTranslationSpamGuard = createSpamGuard({
  scope: 'story_translation',
  threshold: 12,
  windowSeconds: 60,
})

const authorContentSpamGuard = createSpamGuard({
  scope: 'author_content',
  threshold: 120,
  windowSeconds: 60,
})

const mediaUploadSpamGuard = createSpamGuard({
  scope: 'media_upload',
  threshold: 40,
  windowSeconds: 60,
})

const publicReadSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (
  req.method === 'GET' &&
  (
    path === '/stories' ||
    path === '/content-versions' ||
    path === '/versions' ||
    path === '/version'
  )
) {
  return next()
}
  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  if (
    req.method === 'POST' &&
    path.endsWith('/view')
  ) {
    return episodeViewSpamGuard(req, res, next)
  }

  return next()
}

const slidesReadSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (
    req.method === 'GET' &&
    (
      path === '/' ||
      path === '/home-batch'
    )
  ) {
    return next()
  }

  return publicReadSpamGuard(req, res, next)
}

const genresReadSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (
    req.method === 'GET' &&
    (
      path === '/' ||
      path === '/featured-tabs'
    )
  ) {
    return next()
  }

  return publicReadSpamGuard(req, res, next)
}

const communityRouteSpamGuard = (req, res, next) => {
  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  return communityWriteSpamGuard(req, res, next)
}

const storyManagementSpamGuard = (req, res, next) => {
  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  return authorContentSpamGuard(req, res, next)
}

const mediaUploadRouteSpamGuard = (req, res, next) => {
  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }
  if (/^\/api\/media-direct\/admin\/(?:init|finalize)(?:\?|$)/.test(req.originalUrl || '')) {
    return requireAdmin(req, res, next)
  }
  return mediaUploadSpamGuard(req, res, next)
}

const authorRouteSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (path.startsWith('/media')) {
    return next()
  }

  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  if (
    path.includes('/payment-methods') ||
    path.includes('/page-notifications') ||
    path.includes('/story-notifications') ||
    path.includes('/story-notification-preferences')
  ) {
    return readerActionSpamGuard(req, res, next)
  }

  if (
    path.includes('/follow') ||
    path.includes('/reviews') ||
    path.includes('/posts') ||
    path.includes('/react') ||
    path.includes('/comments') ||
    path.includes('/echoes')
  ) {
    return communityWriteSpamGuard(req, res, next)
  }

  if (
    path === '/create' ||
    path === '/avatar' ||
    path === '/profile-images' ||
    path === '/me'
  ) {
    return authorContentSpamGuard(req, res, next)
  }

  return readerActionSpamGuard(req, res, next)
}

const taskSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  if (path.includes('/progress')) {
    return taskProgressSpamGuard(req, res, next)
  }

  if (path.includes('/claim')) {
    return rewardActionSpamGuard(req, res, next)
  }

  return readerActionSpamGuard(req, res, next)
}

const notificationSpamGuard = (req, res, next) => {
  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  return readerActionSpamGuard(req, res, next)
}

const mailSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  if (path.endsWith('/claim')) {
    return rewardActionSpamGuard(req, res, next)
  }

  return readerActionSpamGuard(req, res, next)
}

const readingProgressSpamGuard = (req, res, next) => {
  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  return readingProgressWriteSpamGuard(req, res, next)
}

const supportSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (path.startsWith('/admin/')) {
    return readerActionSpamGuard(req, res, next)
  }

  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  return supportActionSpamGuard(req, res, next)
}

const giftFastSendGuard = createSpamGuard({
  scope: 'gift_send_gap',
  threshold: 1,
  windowSeconds: 3,
  failOpen: false,
})

const giftMinuteSendGuard = createSpamGuard({
  scope: 'gift_send_minute',
  threshold: 10,
  windowSeconds: 60,
  failOpen: false,
})

const giftSpamGuard = (req, res, next) => {
  if (req.method === 'GET') return readerReadSpamGuard(req, res, next)
  return giftFastSendGuard(req, res, () =>
    giftMinuteSendGuard(req, res, () => giftActionSpamGuard(req, res, next))
  )
}

const shortStorySpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  if (req.method === 'POST' && path.endsWith('/view')) {
    return episodeViewSpamGuard(req, res, next)
  }

  if (req.method === 'POST') {
    return mediaUploadSpamGuard(req, res, next)
  }

  return authorContentSpamGuard(req, res, next)
}

const shadowMallSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (
    req.method === 'GET' &&
    (path === '/promotion' || path === '/promotions')
  ) {
    return next()
  }

  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  if (
    path.startsWith('/orders') ||
    path.startsWith('/admin/')
  ) {
    return readerActionSpamGuard(req, res, next)
  }

  if (
    path.includes('/reaction') ||
    path.includes('/comments') ||
    path.includes('/echoes') ||
    path.includes('/wishlist')
  ) {
    return communityWriteSpamGuard(req, res, next)
  }

  return readerActionSpamGuard(req, res, next)
}

const authorStoreSpamGuard = (req, res, next) => {
  const path = String(req.path || '')

  if (req.method === 'GET') {
    return readerReadSpamGuard(req, res, next)
  }

  if (
    path.startsWith('/orders') ||
    path.startsWith('/admin/') ||
    path.startsWith('/telegram/webhook') ||
    path.includes('/withdrawals') ||
    path.includes('/sales-reports') ||
    path.includes('/telegram-settings')
  ) {
    return readerActionSpamGuard(req, res, next)
  }

  if (path.includes('/pdfs/')) {
    return mediaUploadSpamGuard(req, res, next)
  }

  if (
    path.startsWith('/me/products') ||
    path.startsWith('/me/categories') ||
    path.startsWith('/me/delivery-settings')
  ) {
    return authorContentSpamGuard(req, res, next)
  }

  return readerActionSpamGuard(req, res, next)
}

const paymentSpamGuard = createSpamGuard({
  scope: 'payment_actions',
  threshold: 30,
  windowSeconds: 60,
  failOpen: false,
  skipPaths: [
    '/api/purchase/aba/callback*',
  ],
})

app.get('/', (req, res) => {
  res.status(200).json({ ok: true, message: 'Shadow Backend API is running' })
})

app.use('/health', healthRoutes)
app.use('/api/auth', accountAccessSpamGuard, authRoutes)
app.use('/api/slides', slidesReadSpamGuard, slidesRoutes)
app.use('/api/books', publicReadSpamGuard, booksRoutes)
app.use('/api/users', accountAccessSpamGuard, usersRoutes)
app.use('/api/authors/media', mediaUploadRouteSpamGuard, authorMediaRoutes)
app.use('/api/authors', authorRouteSpamGuard, authorsRoutes)
app.use('/api/author-characters/media', authorCharacterPrivateUploadRoutes)
app.use('/api/author-characters', authorCharacterRoutes)
app.use('/api/character-discovery', publicCharacterDiscoveryRoutes)
app.use('/api/author-character-relationships', authorCharacterRelationshipsRoutes)
app.use('/api/reader-character-relationships', readerCharacterRelationshipsRoutes)
app.use('/api/admin/author-characters', adminCharacterRegistrationRoutes)
app.use('/api/author-ads', authorAdsRoutes)

app.use(seoMutationWake)

if (
  process.env.SHADOW_MEMBER_CONTENT_PROTECTION_ENABLED === 'true'
) {
  app.use(createMemberContentRuntime())
}

app.use('/api/stories', storyManagementSpamGuard, storiesRoutes)
app.use('/api/story-media', mediaUploadRouteSpamGuard, storyMediaRoutes)
app.use('/api/story-media/manga-direct', mediaUploadRouteSpamGuard, mangaDirectUploadRoutes)
app.use('/api/public', publicReadSpamGuard)
app.use('/api/public', publicStoriesRoutes)
app.use('/api/public', publicAppSettingsRoutes)
app.use('/api/public/country-settings', publicCountrySettingsRoutes)
app.use('/api/admin/exclusive', adminExclusiveRoutes)
app.use('/api/admin/comments', adminCommentsRoutes)
app.use('/api/admin/purchases', adminPurchasesRoutes)
app.use('/api/admin/activity-logs', adminActivityRoutes)
app.use('/api/genres', genresReadSpamGuard, genresRoutes)
app.use('/api/comments', communityRouteSpamGuard, commentsRoutes)
app.use('/api/comment-trash', communityRouteSpamGuard, commentTrashRoutes)
app.use('/api/reactions', communityRouteSpamGuard, reactionsRoutes)
app.use('/api/echoes', communityRouteSpamGuard, echoesRoutes)
app.use('/api/echo-v2', communityRouteSpamGuard, echoV2Routes)
app.use('/api/reader/activity-history', readerActivityHistoryRoutes)
app.use('/api/reader/reading-summary', readerReadingSummaryRoutes)
app.use('/api/reader/chat-themes', mediaUploadRouteSpamGuard, readerChatThemesRoutes)
app.use('/api/reader/chat-indicator', mediaUploadRouteSpamGuard, readerChatIndicatorRoutes)
app.use('/api/reader', communityRouteSpamGuard, libraryRoutes)
app.use('/api/saved-posts', communityRouteSpamGuard, savedPostsRoutes)
app.use('/api/help-center', helpCenterRoutes)
app.use('/api/support', supportSpamGuard, supportRequestsRoutes)
app.use('/api/purchase', paymentSpamGuard, purchaseRoutes)
app.use('/api/telegram', telegramRoutes)
app.use('/api/unlocks', paymentSpamGuard, unlocksRoutes)

mountReferralRoutes(app, {
  Router: express.Router,
  db: lifecycleSupabase,
  requireUser,
  requireAdmin,
  readerLimit: readerReadSpamGuard,
  adminLimit: accountAccessSpamGuard,
  readerWriteLimit: readerActionSpamGuard,
  ready: process.env.SHADOW_REFERRAL_READ_API_READY === 'true',
  writesReady: process.env.SHADOW_REFERRAL_WRITE_API_READY === 'true',
  withdrawalReady: process.env.SHADOW_REFERRAL_WITHDRAWAL_READY === 'true',
})
mountSellerRoutes(app, {
  referralCapabilities: resolveReferralBrowserCapabilities(),
  Router: express.Router,
  db: lifecycleSupabase,
  requireUser,
  requireAdmin: requireAdminSession,
  readerLimit: readerReadSpamGuard,
  readerWriteLimit: readerActionSpamGuard,
  adminLimit: accountAccessSpamGuard,
  adminWriteLimit: accountAccessSpamGuard,
  adminStatusReady: process.env.SHADOW_SELLER_ADMIN_STATUS_READY === 'true',
  adminOrigins: [
    'https://admin.shadowerabook.site',
  ],
  readerOrigins,
  ...createSellerRuntimeOptions({
    onError: code => console.warn(code),
  }),
})

app.use('/api/shadow-mall', shadowMallSpamGuard, shadowMallProductsRoutes)
app.use('/api/discover-insights', discoverInsightsRoutes)
app.use('/api/admin/community', adminCommunityRoutes)
app.use('/api/admin/spam-guard', adminSpamGuardRoutes)
app.use('/api/tasks', taskSpamGuard, tasksRoutes)
app.use('/api/notifications', notificationSpamGuard, notificationsRoutes)
app.use('/api/admin/notifications', adminNotificationsRoutes)
app.use('/api/mails', mailSpamGuard, readerMailsRoutes)
app.use('/api/chat', chatRoutes)
app.use('/api/admin/stories', adminStoriesRoutes)
app.use('/api/admin/chat-story-gallery', adminChatStoryGalleryRoutes)
app.use('/api/admin/media-library', adminMediaLibraryRoutes)
app.use('/api/admin/sticker-library', adminStickerLibraryRoutes)
app.use('/api/chat-story/stickers', chatStoryStickersRoutes)
app.use('/api/admin/profile-frames', adminProfileFramesRouter)
app.use('/api/profile-frames', readerProfileFramesRouter)
app.use('/api/admin/chat-story-library', adminChatStoryLibraryRoutes)
app.use('/api/admin/ranking', adminRankingRoutes)
app.use('/api/advertisements', advertisementsRoutes)
app.use('/api/smart-ads', smartAdRoutes)
app.use('/api/smart-pdf', smartPdfRoutes)
app.use('/api/smart-promotions', smartPromotionRoutes)
app.use('/api/admin/smart-ads', smartAdAdminRoutes)
app.use('/api/google-ads', googleAdsSettingsRoutes)
app.use('/api/admin/block-list', adminBlockListRoutes)
app.use('/api/admin/mails', adminReaderMailsRoutes)
app.use(
  '/api/author-store',
  authorStoreSpamGuard,
  authorStoreRoutes,
  authorPreOrderRoutes,
  authorPreOrderReportsRoutes
)
app.use('/api/admin/income', adminIncomeRoutes)
app.use('/api/admin/balance', adminBalanceRoutes)
app.use('/api/visitors', visitorTrackingSpamGuard, visitorAnalyticsRoutes)
app.use('/api/task-center', adminTaskCenterRoutes)
app.use('/api/admin/login-guard', adminLoginGuardRoutes)
app.use('/api/admin/device-access', adminDeviceAccessRoutes)
app.use('/api/admin/device-offline', adminDeviceOfflineRoutes)
app.use('/api/admin/country-settings', adminCountrySettingsRoutes)
app.use('/api/admin/reader-classification', adminReaderClassificationRoutes)
app.use('/api/reader/offline-control', readerOfflineControlRoutes)
app.use('/api/admin/two-factor', adminTwoFactorRoutes)
app.use('/api/admin/passkey-pin', adminPasskeyPinRoutes)

if (process.env.SHADOW_BINANCE_DEMO_ENABLED === 'true') {
  app.use('/api/binance', adminBinanceRoutes)
}

app.use('/api/binance-runtime', binanceRuntimeWorkerRoutes)
app.use('/api/admin/discover-control', adminDiscoverControlRoutes)
app.use('/api/public', contentVersionsRoutes)
app.use('/api/gifts', giftSpamGuard, giftsRoutes)
app.use('/api/author-stories', shortStorySpamGuard, authorStoriesRoutes)
app.use('/api/reader-stories', shortStorySpamGuard, readerStoriesRoutes)
app.use('/api/discover-stories', readerReadSpamGuard, discoverStoriesRoutes)
app.use('/api/discover-search', readerReadSpamGuard, discoverSearchRoutes)
app.use('/api/spin', readerActionSpamGuard, spinRoutes)
app.use('/api/fast', mediaUploadRouteSpamGuard, fastRoutes)
app.use('/api/shadow-studio/analytics', studioAnalyticsRoutes)
app.use('/api/shadow-studio/channel-analytics', studioChannelAnalyticsRoutes)
app.use('/api/shadow-studio/advanced-analytics', studioAdvancedAnalyticsRoutes)
app.use('/api/shadow-studio/audience-analytics', studioAudienceAnalyticsRoutes)
app.use('/api/shadow-studio/trends-analytics', studioTrendsAnalyticsRoutes)
app.use('/api/shadow-studio/video-type', studioVideoTypeRoutes)
app.use('/api/shadow-studio/content', studioContentPlaylistRoutes)
app.use('/api/shadow-studio/me', studioMeRoutes)
app.use('/api/reports', reportActionSpamGuard, contentReportsRoutes)
app.use('/api/admin/reports', adminReportsRoutes)
app.use('/api/admin/author-reviews', adminAuthorReviewsRoutes)
app.use('/api/admin/chat-evidence', adminChatEvidenceRoutes)
app.use('/api/reader-posts', communityRouteSpamGuard, readerPostsRoutes)
app.use('/api/reading-progress', readingProgressSpamGuard, readingProgressRoutes)
app.use('/api/reader-presence', readerPresenceRoutes)
app.use('/api/share-profile', mediaUploadRouteSpamGuard, shareProfileRoutes)
app.use('/api/monthly-vote', taskSpamGuard, monthlyVoteRoutes)
app.use('/api/admin/monthly-vote', adminMonthlyVoteRoutes)
app.use('/api/events', eventsRoutes)
app.use('/api/admin/events/read-event/preflight', adminReadEventPreflightRoutes)
app.use('/api/admin/events', adminEventsRoutes)
app.use('/api/read-event/rewards', shadowReadEventRewardsRoutes)
app.use('/api/read-event', shadowReadEventRoutes)
app.use('/api/admin/roles', adminRolesRoutes)
app.use('/api/admin/accounts', adminAccountsRoutes)
const accountLifecycle = lifecycleServiceModule.createAccountLifecycleService(lifecycleSupabase)

const requireLifecycleOwner = (req, res, next) => {
  if (req.admin?.role !== 'owner') {
    return res.status(403).json({ error: 'OWNER_REQUIRED' })
  }
  next()
}

app.use('/api/admin/deleted-accounts', lifecycleRouterModule.createDeletedAccountsRouter({
  express,
  lifecycle: accountLifecycle,
  requireAdmin: [lifecycleAdminPermission('accounts.view'), requireLifecycleOwner].reduceRight(
    (next, middleware) => (req, res, done) => middleware(req, res, () => next(req, res, done)),
    (req, res, done) => done()
  ),
  requireRecoveryPermission: requireLifecycleOwner,
  getVerifiedAdminId: req => String(req.admin?.admin_id || '')
}))
app.use('/api/admin/support-chat', adminSupportChatRoutes)
app.use('/api/admin/support-chat', adminSupportChatActionsRoutes)
app.use('/api/admin/support-chat', adminSupportChatFoldersRoutes)
app.use('/api/admin/support-chat', adminSupportNotificationRoutes)
app.use('/api/admin/support-chat', adminSupportNotificationStreamRoutes)
app.use('/api/admin/support-chat', adminSupportSeenRoutes)
app.use('/api/admin/support-chat', adminSupportMessageActionsRoutes)
app.use('/api/admin/support-chat', adminSupportBlockRoutes)
app.use('/api/admin/support-chat', adminSupportImagesRoutes)
app.use('/api/admin/support-chat', adminSupportPinsRoutes)
app.use('/api/admin/support-chat', adminSupportDeletedContentRoutes)
app.use('/api/reader/support-chat', readerSupportChatRoutes)
app.use('/api/reader/support-chat', readerSupportSeenRoutes)
app.use('/api/reader/support-chat', readerSupportBlockRoutes)
app.use('/api/reader/support-chat', readerSupportImagesRoutes)
app.use('/api/reader/support-chat', readerSupportPinsRoutes)
app.use('/api/admin/search-insights', adminSearchInsightsRoutes)

const growthIntegration = createGrowthIntegration({
  express,
  rateLimit,
  authenticate: requireAdminSession,
  db: lifecycleSupabase,
  env: process.env,
  logger: console
})

if (growthIntegration.router) {
  app.use('/api/admin/growth-analysis', growthIntegration.router)
}

function tickGrowth() {
  if (!growthIntegration.job_enabled) return

  void Promise.resolve()
    .then(() => growthIntegration.tick())
    .catch(() => {
      console.error('[GROWTH_RUNTIME]', 'GROWTH_TICK_FAILED')
    })
}
app.use('/api/admin/boost', adminBoostInsightsRoutes)
app.use('/api/admin/author-ads', adminAuthorAdsRoutes)
app.use('/api/admin/telegram-promotion/destinations', adminTelegramPromotionDestinationsRoutes)
app.use('/api/admin/telegram-promotion/primary', adminTelegramPromotionPrimaryRoutes)
app.use('/api/admin/telegram-promotion', adminTelegramPromotionRoutes)
app.use('/api/admin/social-promotion', adminSocialPromotionRoutes)
mountAuthorAutoPostRoutes(app)

const adminAutoPostBootstrap = createAdminAutoPostBootstrap({
  db: lifecycleSupabase,
  createRuntime: createAdminAutoPostRuntime,
  createCleanup: createAdminAutoPostCleanupStorage,
  onError: code => console.error('ADMIN_AUTO_POST', code),
})

app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)

// Shadow AI Content
const adminAIContentBootstrap = createContentBootstrap({
  db: lifecycleSupabase,
  decryptToken: decryptSocialToken,
})

app.use(
  '/api/admin/ai-content',
  createAdminAIContentRouter(
    () => adminAIContentBootstrap.getService()
  )
)

app.use('/api/admin/social-oauth', adminSocialOAuthRoutes)
app.use('/api/admin/suno-connection', adminSunoConnectionRoutes)
app.use('/api/admin/social-connection-language', adminSocialConnectionLanguageRoutes)
app.use('/api/admin/social-oauth-link', adminSocialOAuthLinkRoutes)
app.use('/api/social-oauth/link', publicSocialOAuthLinkRoutes)
app.use('/api/admin/social-tiktok-connections', adminTikTokConnectionsRoutes)
app.use('/api/admin/social-tiktok-posting', adminTikTokPostingRoutes)
app.use('/api/admin/telegram-events', adminTelegramEventsRoutes)
app.use('/api/music', musicRoutes)
app.use('/api/story-translation', storyTranslationSpamGuard, storyTranslationRoutes)
app.use('/api/shadow-docs/review-ai', shadowDocsReviewAIRoutes)
app.use('/api/games', readerReadSpamGuard, gameSettingsRoutes)
app.use('/api/admin/games', adminGameSettingsRoutes)
app.use('/api/admin/apps', adminAppSettingsRoutes)
app.use('/api/admin/smart-dictionary', adminSmartDictionaryRoutes)
app.use('/api/dictionary-learning', learningTokenRoutes)
app.use('/api/admin/work', adminWorkRoutes)

if (securityReportsAdminRouter) {
  app.use(
    '/api/admin/security-reports',
    securityReportsAdminRouter
  )
}
app.use('/api/diagnostics/images', imageLoadDiagnosticsRoutes)
app.use('/api/diagnostics/reader-health', readerHealthPublicRoutes)
app.use('/api/diagnostics/request-origin', requestOriginDiagnosticsRoutes)
app.use('/api/diagnostics/story-creation', storyCreationErrorPublicRoutes)
app.use('/api/admin/reader-health', readerHealthAdminRoutes)
app.use('/api/admin/story-creation-errors', storyCreationErrorAdminRoutes)
app.use('/api/admin/system-control/infrastructure', adminInfrastructureDiagnosticsRoutes)
app.use('/api/admin/system-control', adminSystemControlRoutes)
app.use('/api/admin/resource-cost', adminResourceCostRoutes)
app.use('/api/shadow-ai/preorder', shadowAiPreOrderRoutes)
app.use('/api/shadow-ai/academy', shadowAcademyReaderRoutes)
app.use('/api/admin/shadow-ai', adminShadowAiRoutes)
app.use('/api/admin/shadow-ai/chat', adminShadowAiChatRoutes)
app.use('/api/admin/shadow-ai/safety', adminShadowAiSafetyRoutes)
app.use('/api/admin/shadow-ai/local', adminShadowLocalAiRoutes)
app.use('/api/admin/shadow-ai/gemini', adminShadowGeminiRoutes)
app.use('/api/admin/shadow-ai/qa', adminShadowQaRoutes)
app.use('/api/admin/shadow-ai/academy', createAdminShadowAcademyRouter(shadowAcademyInstance))
app.use('/api/story-episode-push', storyEpisodePushWakeRoutes)
app.use('/api/media-direct', mediaUploadRouteSpamGuard, mediaDirectRoutes)
app.use((req, res) => {
  if (respondToStoryDetailFallthrough(req, res, publicStoriesRoutes, getPublicStoryById, markRequestDiagnostic)) return
  res.status(404).json({ ok: false, message: 'Route not found' })
})

app.use((error, req, res, next) => {
  const rawCode = String(error?.code || '').trim()
  const errorCode = /^[A-Z][A-Z0-9_]{0,63}$/.test(rawCode)
    ? rawCode
    : 'UNHANDLED_EXPRESS_ERROR'

  markRequestDiagnostic({
    feature: 'server',
    error_code: errorCode,
    error_stage: 'express_error_handler',
    error_name: String(error?.name || 'Error').slice(0, 60),
    server_trace_id: String(req.shadowTraceId || '').slice(0, 60),
  })

  console.error('SERVER ERROR:', {
    trace_id: req.shadowTraceId || null,
    method: req.method,
    route: diagnosticRoute(req),
    error_code: errorCode,
  }, error)

  if (res.headersSent) return next(error)
  return res.status(500).json({
    ok: false,
    code: 'SERVER_UNHANDLED_ERROR',
    message: 'Internal server error',
  })
})

const storyRouteIssue = inspectStoryDetailRoute(publicStoriesRoutes, getPublicStoryById)

if (storyRouteIssue) {
  console.error('CRITICAL_STORY_ROUTE', storyRouteIssue)
}

const PORT = process.env.PORT || 5000

startSecurityResponseAssistant()
await startWorkKillSwitchService()
startSecuritySupervisor()

if (securityReportsRuntime) {
  try {
    const started = securityReportsRuntime.start()

    if (started) {
      console.log('SECURITY_REPORTS_RUNTIME_STARTED')
    } else {
      console.warn('SECURITY_REPORTS_RUNTIME_NOT_STARTED')
    }
  } catch {
    console.error('SECURITY_REPORTS_RUNTIME_START_FAILED')
  }
}

app.listen(PORT, () => {
  if (process.env.BOOST_ANALYTICS_RETENTION_ENABLED === 'true') startBoostAnalyticsRetention()
  console.log(`Shadow Backend running on port ${PORT}`)
  startAuthorStoriesCleanup()
  startAuthorCharacterMediaCleanup()
  startRelationshipCoverCleanup()
  startCharacterSeoPublisher()
  startStorySeoScheduler()
  startDistributionLifecycleScheduler()
  tickGrowth()
  let characterViewPruneRunning = false
  const characterViewPruneTimer = setInterval(async () => {
    tickGrowth()
    if (characterViewPruneRunning) return
    characterViewPruneRunning = true
    try {
      await pruneOldCharacterViews()
    } catch (error) {
      console.error('[character-view-prune]', error?.code || 'UNKNOWN')
    } finally {
      characterViewPruneRunning = false
    }
  }, 60 * 60 * 1000)
  characterViewPruneTimer.unref?.()
  startReaderStoriesCleanup()
  startAuthorCommentCleanup()
  startAuthorPostCleanup()
  startCommentTrashCleanup()
  startReaderLibraryTrashCleanup()
  startAuthorStorePdfCleanup()
  startStudioYoutubeHealthWorker()
  startChatRetentionCleanup()
  startSupportDeletedCleanup({
    db: lifecycleSupabase,
    deleteImage: deletePrivateSupportImage,
    enabled: process.env.ENABLE_SUPPORT_DELETED_CLEANUP === 'true',
  })
  startStorageMigrationCleanupScheduler()
  void startMangaR2DeleteRetryWorker()
  startResourceController()
  startHeavyMediaWorkerCoordinator()
  startAdminMediaJobWorker()
  startAuthorStoryPushQueue()
  if (process.env.MASS_MENTION_WORKER_ENABLED === 'true') startMassMentionWorker()
  startStoryEpisodePushScheduler()
  startTelegramPromotionScheduler()
  startSocialPromotionScheduler()
  void startAuthorAutoPostScheduler()
  void adminAutoPostBootstrap.start()

  // Shadow AI Content — default OFF
  void adminAIContentBootstrap.start()
    .then(ok => {
      if (
        process.env.ADMIN_AI_CONTENT_ENABLED === 'true' &&
        !ok
      ) {
        console.error('AIC_STARTUP_NOT_READY')
      }
    })
    .catch(() => {
      console.error('AIC_STARTUP_FAILED')
    })

  startThreadsTokenMaintenance()
  startTikTokTokenMaintenance()
  startTikTokPostingRuntime()
  startTelegramEventScheduler()
  startSmartAdMaintenanceScheduler()
  startBinanceUsdtAlertWorker()
  shadowGeminiLearningInstance.start()
  shadowAcademyInstance.start()
  startTelegramMissingReportRecovery()
  startAuthorStorePdfAutoRecovery()
  startShadowReadEventDailySettlement()
  startShadowReadEventAutoCycle()
  startMemoryIncidentMonitor()
  startWorkDetectorMonitor()
  startSystemUsagePersistence()
  startInfrastructureMonitor()
  startDatabaseIoMonitor()
  startSystemUsageAnomalyDetector()
  startSystemUsageIncidentService()
  startSystemUsageRegressionWatch()
  
  if (process.env.ENABLE_TELEGRAM_USER_LISTENER === 'true') {
    startTelegramUserListener().catch((error) => {
      console.error('TEMP_ABA_TELEGRAM_LISTENER_START_ERROR:', error)
    })
  }
})
