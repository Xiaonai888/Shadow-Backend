import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {supabase} from '../config/supabase.js'
import {requireAdminPermission} from '../middleware/adminPermission.middleware.js'
import {createShadowAiSafetyMonitor} from '../services/shadowAi/safety/shadowAiSafetyMonitor.service.js'
import {bindShadowAiSafetyOwnerSettings} from '../services/shadowAi/safety/shadowAiSafetyOwnerSettings.instance.js'
export const shadowAiSafetyMonitor=createShadowAiSafetyMonitor({db:supabase})
const updateOwnerSettings=bindShadowAiSafetyOwnerSettings(shadowAiSafetyMonitor)
const router=express.Router()
const guard=(limit,keyGenerator)=>rateLimit({windowMs:60000,limit,keyGenerator,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SHADOW_AI_SAFETY_RATE_LIMITED',message:'Too many safety monitor requests.'}})
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Vary','Authorization');next()})
router.use(guard(60,req=>ipKeyGenerator(req.ip)),requireAdminPermission('system_control.manage'))
router.use((req,res,next)=>req.admin?.role==='owner'?next():res.status(403).json({ok:false,code:'SHADOW_AI_SAFETY_OWNER_REQUIRED',message:'Owner permission required.'}))
router.use(guard(20,req=>String(req.admin.admin_id)))
const handle=fn=>async(req,res)=>{try{return res.json({ok:true,...await fn(req)})}catch(e){const known=/^SHADOW_AI_SAFETY_[A-Z_]+$/u.test(String(e?.code||''))&&Number.isInteger(e.statusCode)&&e.statusCode>=400&&e.statusCode<600;return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'SHADOW_AI_SAFETY_UNAVAILABLE',message:known?e.message:'Safety monitoring is unavailable.'})}}
router.get('/settings',handle(async()=>({settings:await shadowAiSafetyMonitor.read({fresh:true}),enforcement_available:false})))
router.put('/settings',handle(updateOwnerSettings))
router.post('/preview',handle(req=>({result:shadowAiSafetyMonitor.preview(req.body)})))
router.get('/report',handle(async req=>({report:await shadowAiSafetyMonitor.report(req.query.days===undefined?7:Number(req.query.days))})))
export default router
