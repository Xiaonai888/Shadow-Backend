import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireAdminSession} from '../middleware/adminPermission.middleware.js'
import {verifiedTikTokAdminContext} from '../services/socialMedia/tiktokAdminConnectionFlow.service.js'
import {createTikTokPostingAdminRouter} from '../services/socialMedia/tiktokPostingAdminRouter.service.js'
import {tikTokPostingRuntimeEnabled} from '../services/socialMedia/tiktokPostingRuntimeConfig.service.js'
import {getTikTokPostingIntegration,wakeTikTokPostingRuntime} from '../services/socialMedia/tiktokPostingRuntime.service.js'

const router=createTikTokPostingAdminRouter({
  router:express.Router(),
  rateLimit,
  ipKeyGenerator,
  requireAdminSession,
  verifyAdmin:verifiedTikTokAdminContext,
  getIntegration:getTikTokPostingIntegration,
  wake:wakeTikTokPostingRuntime,
  enabled:()=>tikTokPostingRuntimeEnabled(process.env),
  accessEnabled:()=>process.env.SOCIAL_PROMOTION_ADMIN_ENABLED==='true'&&process.env.SOCIAL_OAUTH_ADMIN_ENABLED==='true'&&process.env.SOCIAL_TIKTOK_OAUTH_ENABLED==='true',
  onError:code=>console.error('SOCIAL_TIKTOK_POST_ADMIN_ERROR',code)
})

export default router
