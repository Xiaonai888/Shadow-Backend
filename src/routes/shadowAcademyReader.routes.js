import express from 'express'
import { rateLimit,ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import { shadowAcademyReaderInstance } from '../services/shadowAi/academy/shadowAcademyReaderInstance.service.js'
import { observeShadowAiPublicMessage } from '../services/shadowAi/safety/shadowAiPublicObservation.service.js'

const router=express.Router()
const rateLimitOptions={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SHADOW_AI_ACADEMY_RATE_LIMITED'}}
const edge=rateLimit({...rateLimitOptions,limit:30,keyGenerator:req=>ipKeyGenerator(req.ip)})
const reader=rateLimit({...rateLimitOptions,limit:8,keyGenerator:req=>String(req.user.user_id)})
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.vary('Authorization');next()})
router.post('/message',edge,requireUser,reader,async(req,res)=>{
 try{
  if(!req.is('application/json'))return res.status(415).json({ok:false,code:'SHADOW_AI_ACADEMY_INVALID'})
  if(Buffer.byteLength(JSON.stringify(req.body??null),'utf8')>12000)return res.status(413).json({ok:false,code:'SHADOW_AI_ACADEMY_INVALID'})
  const result=await shadowAcademyReaderInstance.respond(req.body)
  await observeShadowAiPublicMessage('reader',req.body.message,result.language??req.body.language)
  return res.json({ok:true,...result})
 }catch(e){
  const known=/^SHADOW_AI_ACADEMY_[A-Z0-9_]{1,80}$/u.test(String(e?.code??''))&&Number.isInteger(e?.statusCode)&&e.statusCode>=400&&e.statusCode<600
  if(!known)console.error('SHADOW_AI_ACADEMY_READER_FAILED',String(e?.name??'Error'))
  return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'SHADOW_AI_ACADEMY_UNAVAILABLE'})
 }
})
export default router
