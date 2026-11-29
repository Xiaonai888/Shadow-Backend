import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireAdminSession} from '../middleware/adminPermission.middleware.js'
import {supabase} from '../config/supabase.js'
import {createAuthorAutoPostAdminApi} from '../services/socialMedia/authorAutoPostAdminApi.service.js'
import {autoPostHeaders,autoPostFeatureGate} from './authorAutoPostRouteSupport.js'
import {createAdminAuthorAutoPostHandlers} from './adminAuthorAutoPostHandlers.js'

const router=express.Router()
const h=createAdminAuthorAutoPostHandlers(createAuthorAutoPostAdminApi({db:supabase}),{onError:code=>console.error('AUTHOR_AUTO_POST_ADMIN_API_ERROR',code)})
const identity=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
const common={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'AUTHOR_AUTO_POST_RATE_LIMIT'}}
const reads=rateLimit({...common,limit:60,keyGenerator:identity})
const writes=rateLimit({...common,limit:10,keyGenerator:identity})
router.use(autoPostHeaders,autoPostFeatureGate)
router.use(rateLimit({...common,limit:180}))
router.use(requireAdminSession)
router.get('/authors',reads,h.list)
router.get('/authors/:id',reads,h.detail)
router.get('/history',reads,h.history)
router.get('/purchases',reads,h.purchases)
router.post('/authors/:id/action',writes,h.action)
export default router
