import express from 'express'
import {rateLimit} from 'express-rate-limit'
import {supabase} from '../config/supabase.js'
import {createSocialOAuthLinkStore} from '../services/socialMedia/socialOAuthLinkStore.service.js'
import {createSocialOAuthLinkFlow} from '../services/socialMedia/socialOAuthLinkFlow.service.js'
import {createSocialOAuthLinkHttp,linkResponseHeaders,socialOAuthLinkEnabled} from '../services/socialMedia/socialOAuthLinkHttp.service.js'
import {createSocialConnectionDiagnostics} from '../services/socialMedia/socialConnectionDiagnostics.service.js'

const router=express.Router()
const store=createSocialOAuthLinkStore(supabase)
const diagnostics=process.env.SOCIAL_CONNECTION_DIAGNOSTICS_ENABLED==='true'?createSocialConnectionDiagnostics({db:supabase,onError:code=>console.error('SOCIAL_DIAGNOSTICS',code)}):null
const flow=createSocialOAuthLinkFlow({store,diagnostics})
const handlers=createSocialOAuthLinkHttp({store,flow,onError:code=>console.error('SOCIAL_LINK_CALLBACK_ERROR',code)})
router.use(linkResponseHeaders)
router.use(rateLimit({windowMs:60000,limit:20,standardHeaders:'draft-8',legacyHeaders:false,message:'Too many requests. Return to Shadow Admin.'}))
router.use((req,res,next)=>{
  if(!socialOAuthLinkEnabled())return res.status(503).type('text/plain').send('Social connection is not enabled. Return to Shadow Admin.')
  next()
})
router.get('/result',handlers.result)
router.get('/facebook',handlers.facebook)
router.get('/threads',handlers.threads)
export default router
