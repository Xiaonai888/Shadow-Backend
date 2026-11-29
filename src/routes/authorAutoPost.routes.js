import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireUser} from '../middleware/user.middleware.js'
import {supabase} from '../config/supabase.js'
import {createAuthorAutoPostApi} from '../services/socialMedia/authorAutoPostApi.service.js'
import {createAuthorAutoPostConnections} from '../services/socialMedia/authorAutoPostConnections.service.js'
import {authorFacebookEnvironment,createAuthorFacebookIdentity,createAuthorAutoPostFacebookOAuth} from '../services/socialMedia/authorAutoPostFacebookOAuth.service.js'
import {createFacebookOAuth} from '../services/socialMedia/facebookOAuth.service.js'
import {createFacebookOAuthGrants} from '../services/socialMedia/facebookOAuthGrants.service.js'
import {createSocialOAuthStateStore} from '../services/socialMedia/socialOAuthState.service.js'
import {encryptSocialToken} from '../services/socialMedia/tokenVault.service.js'
import {autoPostHeaders,autoPostFeatureGate} from './authorAutoPostRouteSupport.js'
import {createAuthorAutoPostHandlers} from './authorAutoPostHandlers.js'

const router=express.Router()
let oauth
function facebookProvider(){
 if(oauth)return oauth
 const env=authorFacebookEnvironment(process.env)
 oauth=createAuthorAutoPostFacebookOAuth({stateStore:createSocialOAuthStateStore(supabase),facebook:createFacebookOAuth({env}),grantedPermissions:createFacebookOAuthGrants({env}),identifyAccount:createAuthorFacebookIdentity({env}),connections:createAuthorAutoPostConnections({db:supabase}),encryptToken:encryptSocialToken})
 return oauth
}
const api=createAuthorAutoPostApi({db:supabase,facebookOAuth:{start:actor=>facebookProvider().start(actor),complete:(actor,input)=>facebookProvider().complete(actor,input)}})
const h=createAuthorAutoPostHandlers(api,{onError:code=>console.error('AUTHOR_AUTO_POST_API_ERROR',code)})
const identity=req=>String(req.user?.user_id||ipKeyGenerator(req.ip))
const common={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'AUTHOR_AUTO_POST_RATE_LIMIT'}}
const reads=rateLimit({...common,limit:60,keyGenerator:identity})
const writes=rateLimit({...common,limit:15,keyGenerator:identity})
const oauthLimit=rateLimit({...common,limit:6,keyGenerator:identity})
router.use(autoPostHeaders,autoPostFeatureGate)
router.use(rateLimit({...common,limit:180}))
router.use(requireUser)
router.get('/overview',reads,h.overview)
router.get('/stories',reads,h.stories)
router.get('/history',reads,h.history)
router.get('/credit-history',reads,h.creditHistory)
router.put('/settings',writes,h.save)
router.post('/facebook/start',oauthLimit,h.startFacebook)
router.post('/facebook/complete',oauthLimit,h.completeFacebook)
router.post('/facebook/select',writes,h.selectFacebook)
router.post('/connections/primary',writes,h.primary)
router.post('/connections/:id/action',writes,h.connectionAction)
router.post('/purchase',writes,h.purchase)
export default router
