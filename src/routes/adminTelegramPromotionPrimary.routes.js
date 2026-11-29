import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireAdminSession} from '../middleware/adminPermission.middleware.js'
import {supabase} from '../config/supabase.js'
import {PromotionDestinationError} from '../services/telegramPromotion/destinationRegistry.service.js'
import {createPrimaryPromotionDestination} from '../services/telegramPromotion/primaryDestination.service.js'

const router=express.Router()
const primary=createPrimaryPromotionDestination({db:supabase})
const identity=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
const reads=rateLimit({windowMs:60000,limit:30,keyGenerator:identity,standardHeaders:'draft-8',legacyHeaders:false})
const writes=rateLimit({windowMs:60000,limit:5,keyGenerator:identity,standardHeaders:'draft-8',legacyHeaders:false})
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');return next()})
router.use(rateLimit({windowMs:60000,limit:60,standardHeaders:'draft-8',legacyHeaders:false}))
router.use(requireAdminSession)
router.use((req,res,next)=>{
  if(req.admin?.has_all_permissions!==true)return res.status(403).json({ok:false,code:'TELEGRAM_DESTINATION_PERMISSION_REQUIRED'})
  if(process.env.TELEGRAM_PROMOTION_DESTINATIONS_ADMIN_ENABLED!=='true')return res.status(503).json({ok:false,code:'TELEGRAM_DESTINATION_ADMIN_DISABLED'})
  return next()
})
const handle=fn=>async(req,res)=>{
  try{return res.json({ok:true,...await fn(req)})}catch(error){
    const known=error instanceof PromotionDestinationError
    const code=known?error.code:'TELEGRAM_PRIMARY_REQUEST_FAILED',status=known?error.status:500
    if(status>=500)console.error('TELEGRAM_PROMOTION_PRIMARY_ERROR',code)
    return res.status(status).json({ok:false,code,message:code})
  }
}
router.get('/:language',reads,handle(async req=>({item:await primary.get(req.params.language)})))
router.post('/:language',writes,handle(req=>primary.set(req.params.language,req.body)))
export default router
