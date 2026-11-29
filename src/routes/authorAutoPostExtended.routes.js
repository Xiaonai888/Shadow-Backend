import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireUser} from '../middleware/user.middleware.js'
import {supabase} from '../config/supabase.js'
import {autoPostHeaders,autoPostFeatureGate} from './authorAutoPostRouteSupport.js'
import {createAuthorAutoPostExtendedHandlers} from './authorAutoPostExtendedHandlers.js'
import {createAuthorAutoPostConnectionAssembly} from '../services/socialMedia/authorAutoPostConnectionAssembly.service.js'
import {createAuthorAutoPostConsentIntegration} from '../services/socialMedia/authorAutoPostConsentIntegration.service.js'

const router=express.Router()
const connections=createAuthorAutoPostConnectionAssembly({db:supabase})
let consent
const h=createAuthorAutoPostExtendedHandlers({connections,getConsent(){
 if(process.env.AUTHOR_AUTO_POST_TIKTOK_CONSENT_ENABLED!=='true')return null
 if(!consent)consent=createAuthorAutoPostConsentIntegration({db:supabase}).consent
 return consent
},onError:code=>console.error('AUTHOR_AUTO_POST_EXTENDED_API_ERROR',code)})
const common={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'AUTHOR_AUTO_POST_RATE_LIMIT'}}
const preAuthIpLimit=rateLimit({...common,limit:120})
const identity=req=>String(req.user?.user_id||ipKeyGenerator(req.ip))
const read=rateLimit({...common,limit:30,keyGenerator:identity})
const write=rateLimit({...common,limit:8,keyGenerator:identity})
router.use(autoPostHeaders,autoPostFeatureGate)
router.post('/oauth/:platform/start',preAuthIpLimit,requireUser,write,h.start)
router.post('/oauth/:platform/complete',preAuthIpLimit,requireUser,write,h.complete)
router.post('/instagram/select',preAuthIpLimit,requireUser,write,h.instagramSelect)
router.post('/telegram/connect',preAuthIpLimit,requireUser,write,h.telegramConnect)
router.get('/tiktok/consent/group/:groupId',preAuthIpLimit,requireUser,read,h.consentRead)
router.post('/tiktok/consent/submit',preAuthIpLimit,requireUser,write,h.consentSubmit)
router.post('/tiktok/consent/:id/poll',preAuthIpLimit,requireUser,read,h.consentPoll)
router.post('/tiktok/consent/:id/cancel',preAuthIpLimit,requireUser,write,h.consentCancel)
export default router
