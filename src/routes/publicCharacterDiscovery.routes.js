import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import { getPublicCharacterTop10, getPublicCharacterDetail, recordPublicCharacterView } from '../services/authorCharacterDiscovery.service.js'
const router = express.Router()
const common = {windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'CHARACTER_DISCOVERY_RATE_LIMIT',message:'Too many requests. Please retry shortly.'}}
// Reject abusive IPs before session validation (which may touch Supabase).
const ipLimit = rateLimit({...common,limit:60})
const userKey = req=>String(req.user?.user_id||ipKeyGenerator(req.ip))
const topLimit = rateLimit({...common,limit:10,keyGenerator:userKey})
const detailLimit = rateLimit({...common,limit:30,keyGenerator:userKey})
const viewLimit = rateLimit({...common,limit:30,keyGenerator:userKey})
const handle = fn => async(req,res) => {
  try { return res.json(await fn(req)) }
  catch(error) {
    const status = Number(error?.statusCode)
    const known = Number.isInteger(status)&&[400,401,403,404,429,503].includes(status)
    if (!known||status>=500) console.error('[character-discovery]',error?.code||'UNKNOWN')
    return res.status(known?status:503).json({ok:false,code:known?error.code||'CHARACTER_DISCOVERY_UNAVAILABLE':'CHARACTER_DISCOVERY_UNAVAILABLE',message:known?error.message:'Character discovery is temporarily unavailable.'})
  }
}
// "Public" means visible to authenticated readers, never anonymous users or crawlers.
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('X-Robots-Tag','noindex, noimageindex');next()})
router.get('/top10',ipLimit,requireUser,topLimit,handle(()=>getPublicCharacterTop10()))
router.get('/:id',ipLimit,requireUser,detailLimit,handle(req=>getPublicCharacterDetail(req.params.id)))
router.post('/:id/view',ipLimit,requireUser,viewLimit,handle(req=>recordPublicCharacterView(req.params.id,req.user?.user_id)))
export default router
