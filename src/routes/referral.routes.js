import { createReferralSecurity, referralPrivateResponse, referralDisabled } from './referralSecurity.middleware.js'
import { registerReferralReaderRoutes } from './referralReader.routes.js'
import { registerReferralAdminRoutes } from './referralAdmin.routes.js'

// New, unmounted routers. Existing app/server files are untouched.
// Later mount reader at /api/referral and admin at /api/admin/referral.
// Keep ready=false until atomic SQL adapters, payment proof, identity, and
// canonical wallet integration pass end-to-end tests. Never use client config
// or a request parameter as the readiness flag.
export function createReferralRouters({Router,ready=false,reader,withdrawal,middleware,adminDetail}={}) {
  if(typeof Router!=='function') throw new TypeError('Existing Express Router factory required')
  const readerRouter=Router(),adminRouter=Router()
  readerRouter.use(referralPrivateResponse)
  adminRouter.use(referralPrivateResponse)
  if(ready!==true){readerRouter.use(referralDisabled);adminRouter.use(referralDisabled);return {readerRouter,adminRouter}}
  const security=createReferralSecurity(middleware)
  if(typeof adminDetail!=='function') throw new TypeError('Referral admin detail adapter is required')
  registerReferralReaderRoutes(readerRouter,{reader,withdrawal,security})
  registerReferralAdminRoutes(adminRouter,{withdrawal,security,adminDetail})
  return {readerRouter,adminRouter}
}
