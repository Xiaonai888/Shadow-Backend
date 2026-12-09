import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireAdminSession} from '../middleware/adminPermission.middleware.js'
import {supabase} from '../config/supabase.js'
import {createTikTokOAuth} from '../services/socialMedia/tiktokOAuth.service.js'
import {tiktokOAuthConfig} from '../services/socialMedia/tiktokOAuthTransport.service.js'
import {createTikTokAdminConnectionStore} from '../services/socialMedia/tiktokAdminConnectionStore.service.js'
import {createTikTokAdminConnectionFlow,wrapTikTokAdminOperation} from '../services/socialMedia/tiktokAdminConnectionFlow.service.js'
import {createSocialConnectionDiagnostics} from '../services/socialMedia/socialConnectionDiagnostics.service.js'
const router=express.Router()
const store=createTikTokAdminConnectionStore({db:supabase,clientKey:()=>tiktokOAuthConfig().clientKey})
const diagnostics=process.env.SOCIAL_CONNECTION_DIAGNOSTICS_ENABLED==='true'?createSocialConnectionDiagnostics({db:supabase,onError:code=>console.error('SOCIAL_DIAGNOSTICS',code)}):null
const flow=createTikTokAdminConnectionFlow({store,oauth:createTikTokOAuth(),diagnostics,preflight:()=>tiktokOAuthConfig()})
const identity=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
const ip=rateLimit({windowMs:60000,limit:40,standardHeaders:'draft-8',legacyHeaders:false})
const reads=rateLimit({windowMs:60000,limit:20,keyGenerator:identity,standardHeaders:'draft-8',legacyHeaders:false})
const writes=rateLimit({windowMs:60000,limit:6,keyGenerator:identity,standardHeaders:'draft-8',legacyHeaders:false})
const headers=(req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');return next()}
const access=(req,res,next)=>{
  if(req.admin?.has_all_permissions!==true)return res.status(403).json({ok:false,code:'SOCIAL_ADMIN_PERMISSION_REQUIRED'})
  if(process.env.SOCIAL_PROMOTION_ADMIN_ENABLED!=='true'||process.env.SOCIAL_OAUTH_ADMIN_ENABLED!=='true'||process.env.SOCIAL_TIKTOK_OAUTH_ENABLED!=='true')return res.status(503).json({ok:false,code:'SOCIAL_TIKTOK_OAUTH_DISABLED'})
  return next()
}
const handle=fn=>wrapTikTokAdminOperation(fn,{onError:code=>console.error('SOCIAL_TIKTOK_ADMIN_ERROR',code)})
router.get('/accounts',headers,ip,requireAdminSession,access,reads,handle(flow.list))
router.post('/start',headers,ip,requireAdminSession,access,writes,handle(flow.start))
router.post('/complete',headers,ip,requireAdminSession,access,writes,handle(flow.complete))
router.put('/accounts/:id/language',headers,ip,requireAdminSession,access,writes,handle(flow.setLanguage))
router.post('/accounts/:id/remove',headers,ip,requireAdminSession,access,writes,handle(flow.remove))
export default router
