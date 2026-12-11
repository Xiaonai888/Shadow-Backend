import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireAdminSession} from '../middleware/adminPermission.middleware.js'
import {supabase} from '../config/supabase.js'
import {createSocialOAuthLinkStore} from '../services/socialMedia/socialOAuthLinkStore.service.js'
import {createSocialOAuthLinkFlow} from '../services/socialMedia/socialOAuthLinkFlow.service.js'
import {createSocialOAuthLinkHttp,linkResponseHeaders,socialOAuthLinkEnabled} from '../services/socialMedia/socialOAuthLinkHttp.service.js'
import {createSocialConnectionDiagnostics} from '../services/socialMedia/socialConnectionDiagnostics.service.js'
import {createSocialOAuthLinkLifecycle} from '../services/socialMedia/socialOAuthLinkLifecycle.service.js'
import {verifiedSocialOAuthContext} from '../services/socialMedia/socialOAuthAdminFlow.service.js'

const router=express.Router()
const store=createSocialOAuthLinkStore(supabase)
const diagnostics=process.env.SOCIAL_CONNECTION_DIAGNOSTICS_ENABLED==='true'?createSocialConnectionDiagnostics({db:supabase,onError:code=>console.error('SOCIAL_DIAGNOSTICS',code)}):null
const flow=createSocialOAuthLinkFlow({store,diagnostics})
const lifecycle=diagnostics?createSocialOAuthLinkLifecycle({store,diagnostics,db:supabase}):null
const handlers=createSocialOAuthLinkHttp({store,flow,lifecycle,onError:code=>console.error('SOCIAL_LINK_ADMIN_ERROR',code)})
const identity=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
const rateOptions={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SOCIAL_LINK_RATE_LIMIT'}}
// Share the original IP budget across all OAuth link routes, before authentication.
const edge=rateLimit({...rateOptions,limit:45})
const read=rateLimit({...rateOptions,limit:30,keyGenerator:identity})
const write=rateLimit({...rateOptions,limit:6,keyGenerator:identity})
router.use(linkResponseHeaders)
const requireLinkPermission=(req,res,next)=>{
  if(req.admin?.has_all_permissions!==true)return res.status(403).json({ok:false,code:'SOCIAL_ADMIN_PERMISSION_REQUIRED'})
  if(!socialOAuthLinkEnabled())return res.status(503).json({ok:false,code:'SOCIAL_LINK_DISABLED'})
  next()
}
router.post('/start',edge,requireAdminSession,requireLinkPermission,write,async(req,res,next)=>{
  const key = process.env.SOCIAL_MEDIA_TOKEN_KEY || ''

  if(!/^[a-fA-F0-9]{64}$/.test(key)){
    // Record only verified Admin attempts and never persist the key itself.
    if(diagnostics&&req.body?.provider==='facebook')try{
      const {context}=verifiedSocialOAuthContext({admin:req?.admin,headers:req?.headers,body:{}},'facebook')
      const id=await diagnostics.begin({actorId:context.actorId,platform:'facebook'})
      if(id){
        await diagnostics.record(id,{stage:'token_vault_check',status:'failed',source:'backend',errorCode:'SOCIAL_OAUTH_VAULT_UNAVAILABLE',httpStatus:503})
        await diagnostics.setStatus(id,'failed')
      }
    }catch{}
    return res.status(503).json({
      ok:false,
      code:'SOCIAL_OAUTH_VAULT_UNAVAILABLE',
      message:'SOCIAL_OAUTH_VAULT_UNAVAILABLE'
    })
  }

  return next()
},handlers.start)
router.get('/:id',edge,requireAdminSession,requireLinkPermission,read,handlers.status)
router.post('/:id/approve',edge,requireAdminSession,requireLinkPermission,write,handlers.approve)
router.post('/:id/cancel',edge,requireAdminSession,requireLinkPermission,write,handlers.cancel)
router.post('/:id/reconcile',edge,requireAdminSession,requireLinkPermission,write,handlers.reconcile)
// Preserve protection for unmatched requests without counting handled routes twice.
router.use(edge,requireAdminSession,requireLinkPermission)
export default router
