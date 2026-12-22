import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireAdminSession } from '../middleware/adminPermission.middleware.js'
import { createSunoMcpConnection } from '../services/sunoMcpConnection.service.js'

const router = express.Router(), flow = createSunoMcpConnection()
const limit = (max, keyGenerator) => rateLimit({windowMs:60_000,limit:max,standardHeaders:'draft-8',legacyHeaders:false,
  ...(keyGenerator?{keyGenerator}:{}),message:{ok:false,code:'SUNO_RATE_LIMIT'}})
const edge=limit(25), callbackLimit=limit(15), writes=limit(3,r=>String(r.admin?.admin_id||ipKeyGenerator(r.ip))), reads=limit(15,r=>String(r.admin?.admin_id||ipKeyGenerator(r.ip)))
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');res.set('X-Content-Type-Options','nosniff');next()})
const requireOwner=(req,res,next)=>req.admin?.role==='owner'&&req.admin?.admin_id?next():res.status(403).json({ok:false,code:'SUNO_OWNER_REQUIRED'})
function sendFailure(res,e) {
  const code=typeof e?.code==='string'&&/^SUNO_[A-Z0-9_]+$/.test(e.code)?e.code:'SUNO_UNEXPECTED_ERROR'
  res.status(code==='SUNO_ATTEMPT_NOT_FOUND'?404:400).json({ok:false,code,stage:e?.stage||'CONNECTION'})
}
// Callback is public but only accepts an unpredictable one-use OAuth state from an owner-started flow.
router.get('/callback',callbackLimit,async(req,res)=>{
  try {
    const ok=await flow.complete({state:req.query.state,code:req.query.code,error:req.query.error})
    res.type('text/plain').status(ok?200:400).send(ok?'Suno connection test verified. Close this tab and return to Shadow Admin, then Check Status.':'Suno connection test was not completed. Return to Shadow Admin and Check Status.')
  }catch{res.type('text/plain').status(400).send('Suno connection test was not completed. Return to Shadow Admin.')}
})
router.post('/start',edge,requireAdminSession,requireOwner,writes,async(req,res)=>{
  try{res.json({ok:true,...await flow.start(String(req.admin.admin_id))})}catch(e){sendFailure(res,e)}
})
router.get('/status/:id',edge,requireAdminSession,requireOwner,reads,(req,res)=>{
  try{res.json({ok:true,...flow.status(String(req.admin.admin_id),req.params.id)})}catch(e){sendFailure(res,e)}
})
router.post('/cancel/:id',edge,requireAdminSession,requireOwner,writes,(req,res)=>{
  try{res.json({ok:true,...flow.cancel(String(req.admin.admin_id),req.params.id)})}catch(e){sendFailure(res,e)}
})
export default router
