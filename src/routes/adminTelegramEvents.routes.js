import express from 'express'
import { rateLimit,ipKeyGenerator } from 'express-rate-limit'
import { requireAdminSession } from '../middleware/adminPermission.middleware.js'
import { telegramEventAdmin as telegramAdmin, telegramEventPlatformAdmin as admin, telegramEventSocialSettings, telegramEventPostNow } from '../services/telegramEvent/integration.service.js'
import { EventAdminError } from '../services/telegramEvent/validation.service.js'
import { supabase } from '../config/supabase.js'
import { createTelegramCentralConnectionsIntegration } from '../services/socialMedia/telegramCentralConnectionsIntegration.service.js'
import { TelegramCentralConnectionError } from '../services/socialMedia/telegramCentralConnections.service.js'
import { createSocialConnectionDiagnostics } from '../services/socialMedia/socialConnectionDiagnostics.service.js'
import { createTelegramConnectionDiagnostics } from '../services/socialMedia/telegramConnectionDiagnostics.service.js'

const router=express.Router()
const centralConnections=createTelegramCentralConnectionsIntegration({db:supabase})
const diagnostics=process.env.SOCIAL_CONNECTION_DIAGNOSTICS_ENABLED==='true'?createSocialConnectionDiagnostics({db:supabase,onError:code=>console.error('SOCIAL_DIAGNOSTICS',code)}):null
const registerConnection=createTelegramConnectionDiagnostics({service:centralConnections,diagnostics})
const identity=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
const reads=rateLimit({windowMs:60000,limit:60,keyGenerator:identity,standardHeaders:'draft-8',legacyHeaders:false})
const writes=rateLimit({windowMs:60000,limit:15,keyGenerator:identity,standardHeaders:'draft-8',legacyHeaders:false})
router.use(rateLimit({windowMs:60000,limit:180,standardHeaders:'draft-8',legacyHeaders:false}))
router.use(requireAdminSession)
router.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  if (req.admin?.has_all_permissions!==true) return res.status(403).json({ok:false,message:'Owner or Admin access required'})
  return next()
})
function handle(fn,status=200) {
  return async(req,res)=>{
    try { return res.status(status).json({ok:true,...await fn(req)}) }
    catch(error) {
      if (error instanceof EventAdminError) return res.status(error.status).json({ok:false,code:error.code,message:error.message})
      if (error instanceof TelegramCentralConnectionError) return res.status(error.status).json({ok:false,code:error.code,message:error.code})
      console.error('TELEGRAM_EVENT_ADMIN_ERROR',String(error?.message||'UNKNOWN').replace(/\b\d+:[A-Za-z0-9_-]{10,}\b/g,'[redacted]').slice(0,200))
      return res.status(500).json({ok:false,code:'TELEGRAM_EVENT_ADMIN_ERROR',message:'Telegram Event request failed'})
    }
  }
}
router.get('/',reads,handle(req=>admin.list(req.query)))
router.get('/channels',reads,handle(()=>telegramAdmin.channels()))
router.patch('/channels/:language',writes,handle(()=>{throw new EventAdminError('Update Admin and use Social Connections',410,'EVENT_DESTINATIONS_REQUIRED')}))
router.get('/destinations',reads,handle(()=>telegramAdmin.channels()))
router.patch('/destinations/:language',writes,handle(async req=>({item:await telegramAdmin.updateDestinations(req.params.language,req.body)})))
// Central connection registry only. Existing publishing destinations are not changed.
router.get('/connections',reads,handle(()=>centralConnections.list()))
router.post('/connections/:language',writes,handle(req=>registerConnection(req)))
router.get('/social-settings',reads,handle(req=>telegramEventSocialSettings.list(req)))
router.put('/social-settings/:language/:platform',writes,handle(req=>telegramEventSocialSettings.save(req)))
router.get('/history',reads,handle(req=>admin.history(req.query)))
router.get('/:id',reads,handle(async req=>({item:await admin.detail(req.params.id)})))
router.post('/',writes,handle(req=>admin.create(req.body),201))
router.put('/:id',writes,handle(req=>admin.update(req.params.id,req.body)))
router.post('/:id/duplicate',writes,handle(req=>admin.duplicate(req.params.id,req.body?.revision),201))
router.post('/:id/archive',writes,handle(req=>admin.archive(req.params.id,req.body?.revision)))
router.post('/:id/post-now',writes,handle(req=>telegramEventPostNow(req.params.id,req.body),202))
export default router
