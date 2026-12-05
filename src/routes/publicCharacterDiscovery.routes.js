import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import { seoEnabled } from '../services/authorCharacterSeoPolicy.service.js'
import { getPublicCharacterTop10, getPublicCharacterDetail, recordPublicCharacterView } from '../services/authorCharacterDiscovery.service.js'
const router = express.Router()
const common = {windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'CHARACTER_DISCOVERY_RATE_LIMIT',message:'Too many requests. Please retry shortly.'}}
const readLimit = rateLimit({...common,limit:120})
const viewIpLimit = rateLimit({...common,limit:60})
const viewUserLimit = rateLimit({...common,limit:30,keyGenerator:req=>String(req.user?.user_id||ipKeyGenerator(req.ip))})
const handle = fn => async(req,res) => {
  try { return res.json(await fn(req)) }
  catch(error) {
    const status = Number(error?.statusCode)
    const known = Number.isInteger(status)&&[400,401,403,404,429,503].includes(status)
    if (!known||status>=500) console.error('[public-character-discovery]',error?.code||'UNKNOWN')
    return res.status(known?status:503).json({ok:false,code:known?error.code||'CHARACTER_DISCOVERY_UNAVAILABLE':'CHARACTER_DISCOVERY_UNAVAILABLE',message:known?error.message:'Character discovery is temporarily unavailable.'})
  }
}
// Never let browser/CDN cache public character payloads after a visibility change.
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next()})
router.get('/top10',readLimit,handle(()=>getPublicCharacterTop10()))
router.get('/:id', readLimit, handle(async req => ({
  ...await getPublicCharacterDetail(req.params.id),
  seo_indexable: seoEnabled()
})))
router.post('/:id/view',viewIpLimit,requireUser,viewUserLimit,handle(req=>recordPublicCharacterView(req.params.id,req.user?.user_id)))
export default router
