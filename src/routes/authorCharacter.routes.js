import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import { listCharacters,createCharacter,updateCharacter,deleteCharacter } from '../services/authorCharacter.service.js'
const router=express.Router()
const limiter=limit=>rateLimit({windowMs:60000,limit,standardHeaders:'draft-8',legacyHeaders:false,keyGenerator:req=>String(req.user?.user_id||ipKeyGenerator(req.ip)),message:{ok:false,code:'CHARACTER_RATE_LIMITED',message:'Too many requests. Please retry shortly.'}})
router.use(requireUser,limiter(60),(req,res,next)=>{res.set('Cache-Control','private, no-store');next()})
const write=limiter(10)
const handle=fn=>async(req,res)=>{try{res.json(await fn(req))}catch(error){const status=Number(error.statusCode)||500;if(status>=500)console.error('[author-character-route]',error.code||'UNKNOWN');res.status(status).json({ok:false,code:error.code||'CHARACTER_SERVICE_ERROR',message:status===500?'Character request failed.':error.message})}}
router.get('/me',handle(req=>listCharacters(req.user?.user_id,req.query)))
router.post('/me',write,handle(req=>createCharacter(req.user?.user_id,req.body)))
router.put('/me/:id',write,handle(req=>updateCharacter(req.user?.user_id,req.params.id,req.body)))
router.delete('/me/:id',write,handle(req=>deleteCharacter(req.user?.user_id,req.params.id)))
router.post('/me/slots/purchase',write,(_req,res)=>res.status(503).json({ok:false,code:'CHARACTER_PURCHASE_NOT_READY',message:'Character slot purchases are not enabled yet.'}))
export default router
