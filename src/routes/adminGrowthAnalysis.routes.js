// Batch 08 intentionally UNMOUNTED. Integrate later in server.js after staging
// verification. Route constructor accepts existing Express Router / rateLimit
// / requireAdminSession as dependencies to preserve current auth contract.
import { createGrowthApiHandlers } from '../growthAnalysis/growthApi.controller.js'
import { requireGrowthApiAdmin } from '../growthAnalysis/growthApiValidation.js'

export function registerAdminGrowthRoutes({
  router, rateLimit, authenticate, runtime, clock=Date.now,logger=console,
}={}) {
  if (!router || typeof router.get!=='function'||typeof router.post!=='function'||
      typeof rateLimit!=='function'||typeof authenticate!=='function')
    throw new TypeError('GROWTH_ROUTE_DEPENDENCIES_REQUIRED')
  const handlers=createGrowthApiHandlers({runtime,clock,logger})
  // Pre-authentication IP limits BEFORE session/JWT/DB checks. No custom
  // proxy header; Express rate-limit uses the established req.ip behavior.
  const readIp=rateLimit({windowMs:60_000,limit:30,standardHeaders:'draft-8',legacyHeaders:false,
    message:{ok:false,code:'GROWTH_READ_RATE_LIMIT'}})
  const writeIp=rateLimit({windowMs:60_000,limit:8,standardHeaders:'draft-8',legacyHeaders:false,
    message:{ok:false,code:'GROWTH_WRITE_RATE_LIMIT'}})
  // Post-auth identity limits; never use an unverified header-supplied user ID.
  const readAdmin=rateLimit({windowMs:60_000,limit:30,standardHeaders:'draft-8',legacyHeaders:false,
    keyGenerator:req=>String(req.admin.admin_id),message:{ok:false,code:'GROWTH_ADMIN_READ_LIMIT'}})
  const writeAdmin=rateLimit({windowMs:60_000,limit:8,standardHeaders:'draft-8',legacyHeaders:false,
    keyGenerator:req=>String(req.admin.admin_id),message:{ok:false,code:'GROWTH_ADMIN_WRITE_LIMIT'}})
  const read=[readIp,authenticate,requireGrowthApiAdmin,readAdmin]
  const write=[writeIp,authenticate,requireGrowthApiAdmin,writeAdmin]
  router.get('/reports',...read,handlers.report)
  router.get('/reports/export',...read,handlers.exportReport)
  router.get('/advisor',...read,handlers.advisor)
  router.get('/retention',...read,handlers.readerRetention)
  router.get('/memory',...read,handlers.memory)
  router.get('/actions',...read,handlers.listActions)
  router.get('/actions/:id',...read,handlers.getAction)
  router.post('/actions/propose',...write,handlers.propose)
  router.post('/actions/:id/decision',...write,handlers.decide)
  router.post('/actions/:id/start',...write,handlers.begin)
  router.post('/actions/:id/submit-verification',...write,handlers.submit)
  router.post('/actions/:id/record-verification',...write,handlers.verify)
  router.post('/actions/:id/close',...write,handlers.close)
  router.post('/actions/:id/cancel',...write,handlers.cancel)
  return router
}
