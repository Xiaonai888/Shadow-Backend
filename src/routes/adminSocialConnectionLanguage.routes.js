import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireAdminSession} from '../middleware/adminPermission.middleware.js'
import {supabase} from '../config/supabase.js'
import {createSocialConnectionLanguage} from '../services/socialMedia/socialConnectionLanguage.service.js'
import {wrapSocialOAuthAdminOperation} from '../services/socialMedia/socialOAuthAdminFlow.service.js'

const router=express.Router()
const service=createSocialConnectionLanguage(supabase)
const options={onError:code=>console.error('SOCIAL_LANGUAGE_ADMIN_ERROR',code)}
const identity=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
const rate=(limit,keyGenerator)=>rateLimit({windowMs:60000,limit,...(keyGenerator?{keyGenerator}:{}),standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SOCIAL_LANGUAGE_RATE_LIMIT'}})
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');next()})
router.use(rate(45))
router.use(requireAdminSession)
router.use((req,res,next)=>{
  if(req.admin?.has_all_permissions!==true)return res.status(403).json({ok:false,code:'SOCIAL_ADMIN_PERMISSION_REQUIRED'})
  if(process.env.SOCIAL_PROMOTION_ADMIN_ENABLED!=='true'||process.env.SOCIAL_OAUTH_ADMIN_ENABLED!=='true'||process.env.SOCIAL_CONNECTION_LANGUAGE_ENABLED!=='true')return res.status(503).json({ok:false,code:'SOCIAL_LANGUAGE_DISABLED'})
  next()
})
router.get('/',rate(30,identity),wrapSocialOAuthAdminOperation(req=>service.list(req.query),options))
router.put('/:id',rate(10,identity),wrapSocialOAuthAdminOperation(req=>service.set(req.params.id,req.body),options))
export default router
