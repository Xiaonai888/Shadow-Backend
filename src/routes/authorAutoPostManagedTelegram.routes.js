import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { supabase } from '../config/supabase.js'
import { requireUser } from '../middleware/user.middleware.js'
import { autoPostHeaders, autoPostFeatureGate, autoPostHandler, authorAutoPostActor, autoPostBody } from './authorAutoPostRouteSupport.js'
import { autoPostError } from '../services/socialMedia/authorAutoPostRpc.service.js'
import { createAuthorAutoPostTokenVault } from '../services/socialMedia/authorAutoPostTokenVault.service.js'
import { createAuthorAutoPostOtherConnections } from '../services/socialMedia/authorAutoPostOtherConnections.service.js'
import { createAuthorTelegramTransport } from '../services/socialMedia/authorAutoPostTelegramTransport.service.js'
import { createAuthorAutoPostManagedTelegramStore } from '../services/socialMedia/authorAutoPostManagedTelegramStore.service.js'
import { createAuthorAutoPostManagedTelegram } from '../services/socialMedia/authorAutoPostManagedTelegram.service.js'
import { createManagedTelegramWebhook, validManagedTelegramSecret } from './authorAutoPostManagedTelegramHandlers.js'

const router = express.Router()
const vault = createAuthorAutoPostTokenVault()
const service = createAuthorAutoPostManagedTelegram({ store: createAuthorAutoPostManagedTelegramStore(supabase), connections: createAuthorAutoPostOtherConnections({ db: supabase, vault }), vault, request: createAuthorTelegramTransport() })
const onError = code => console.error('AUTHOR_AUTO_POST_MANAGED_TELEGRAM_ERROR', code)
const common = { windowMs: 60000, standardHeaders: 'draft-8', legacyHeaders: false, message: { ok: false, code: 'AUTHOR_AUTO_POST_RATE_LIMIT' } }
const preAuth = rateLimit({ ...common, limit: 120 })
const keyGenerator = req => String(req.user?.user_id || ipKeyGenerator(req.ip))
const reads = rateLimit({ ...common, limit: 30, keyGenerator })
const writes = rateLimit({ ...common, limit: 8, keyGenerator })
const wrap = (method, write = false) => autoPostHandler(async req => {
  const actor = authorAutoPostActor(req)
  let kind = 'legacy'
  if (write) {
    const body = autoPostBody(req)
    const keys = Object.keys(body)
    if (method === 'start' && keys.length === 1 && keys[0] === 'kind' && ['channel','group'].includes(body.kind)) kind = body.kind
    else if (keys.length !== 0) throw autoPostError('INVALID_BODY')
  }
  const secret = process.env.SOCIAL_AUTHOR_TELEGRAM_WEBHOOK_SECRET
  if (process.env.AUTHOR_AUTO_POST_MANAGED_TELEGRAM_ENABLED !== 'true' || !validManagedTelegramSecret(secret, secret)) throw autoPostError('TELEGRAM_CONFIG_REQUIRED', 503)
  return method === 'start' ? service.start(actor, kind) : service[method](actor)
}, { onError })
router.post('/webhook', createManagedTelegramWebhook({ service: { handleVerifiedUpdate: update => {
  if (process.env.AUTHOR_AUTO_POST_MANAGED_TELEGRAM_ENABLED !== 'true') throw autoPostError('TELEGRAM_CONFIG_REQUIRED', 503)
  return service.handleVerifiedUpdate(update)
} }, onError }))
router.use(autoPostHeaders, autoPostFeatureGate, preAuth, requireUser)
router.post('/start', writes, wrap('start', true))
router.get('/status', reads, wrap('status'))
router.post('/confirm', writes, wrap('confirm', true))
router.post('/cancel', writes, wrap('cancel', true))
export default router
