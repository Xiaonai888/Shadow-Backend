import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireAdminSession} from '../middleware/adminPermission.middleware.js'
import {supabase} from '../config/supabase.js'
import {createAuthorAutoPostGlobalSettings} from '../services/socialMedia/authorAutoPostGlobalSettings.service.js'
import {autoPostHeaders,autoPostFeatureGate} from './authorAutoPostRouteSupport.js'
import {createAdminAuthorAutoPostSettingsHandlers} from './adminAuthorAutoPostSettingsHandlers.js'
const router=express.Router()
const h=createAdminAuthorAutoPostSettingsHandlers(createAuthorAutoPostGlobalSettings({db:supabase}),{onError:code=>console.error('AUTHOR_AUTO_POST_SETTINGS_API_ERROR',code)})
const common={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'AUTHOR_AUTO_POST_RATE_LIMIT'}}
const identity=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
router.use(autoPostHeaders,autoPostFeatureGate)
router.use(rateLimit({...common,limit:120}))
router.use(requireAdminSession)
router.get('/',rateLimit({...common,limit:30,keyGenerator:identity}),h.read)
router.put('/',rateLimit({...common,limit:6,keyGenerator:identity}),h.save)
export default router
