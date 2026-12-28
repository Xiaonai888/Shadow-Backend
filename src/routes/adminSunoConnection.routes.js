import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireAdminSession } from '../middleware/adminPermission.middleware.js'
import { createSunoMcpConnection } from '../services/sunoMcpConnection.service.js'
import { inspectSunoSongPage } from '../services/sunoDownloadDiagnostics.js'

const router = express.Router(), flow = createSunoMcpConnection()
const limit = (max, keyGenerator) => rateLimit({windowMs:60_000,limit:max,standardHeaders:'draft-8',legacyHeaders:false,
  ...(keyGenerator?{keyGenerator}:{}),message:{ok:false,code:'SUNO_RATE_LIMIT'}})
const edge=limit(25), callbackLimit=limit(15), writes=limit(3,r=>String(r.admin?.admin_id||ipKeyGenerator(r.ip))),
  reads=limit(15,r=>String(r.admin?.admin_id||ipKeyGenerator(r.ip))),
  toolCalls=limit(10,r=>String(r.admin?.admin_id||ipKeyGenerator(r.ip))),
  diagnosticsLimit=limit(5,r=>String(r.admin?.admin_id||ipKeyGenerator(r.ip)))
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');res.set('X-Content-Type-Options','nosniff');next()})
const requireOwner=(req,res,next)=>req.admin?.role==='owner'&&req.admin?.admin_id?next():res.status(403).json({ok:false,code:'SUNO_OWNER_REQUIRED'})
function sendFailure(res,e) {
  const code=typeof e?.code==='string'&&/^SUNO_[A-Z0-9_]+$/.test(e.code)?e.code:'SUNO_UNEXPECTED_ERROR'
  const allowedStatuses=new Set([400,401,403,404,409,429,502,503])
  const httpStatus=allowedStatuses.has(e?.httpStatus)?e.httpStatus:code==='SUNO_ATTEMPT_NOT_FOUND'?404:400
  const stage=typeof e?.stage==='string'&&/^[A-Z0-9_]{1,50}$/.test(e.stage)?e.stage:'ACCOUNT'
  const diagnostic={stage,code,...(Number.isInteger(e?.httpStatus)?{httpStatus:e.httpStatus}:{})}
  // Do not transmit error.message, provider response, token, session ID, URL or stack.
  return res.status(httpStatus).json({ok:false,code,stage,diagnostic})
}
// Callback is intentionally public; only one-use owner-initiated OAuth state is accepted.
router.get('/callback',callbackLimit,async(req,res)=>{
  try {
    const ok=await flow.complete({state:req.query.state,code:req.query.code,error:req.query.error})
    res.type('text/plain').status(ok?200:400).send(ok?
      'Suno account connected. Close this tab and return to Shadow Admin, then Check Status.':
      'Suno connection was not completed. Return to Shadow Admin and Check Status.')
  }catch {res.type('text/plain').status(400).send('Suno connection was not completed. Return to Shadow Admin.')}
})
router.post('/start',edge,requireAdminSession,requireOwner,writes,async(req,res)=>{
  try {res.json({ok:true,...await flow.start(String(req.admin.admin_id))})}catch(e){sendFailure(res,e)}
})
router.get('/status/:id',edge,requireAdminSession,requireOwner,reads,(req,res)=>{
  try {res.json({ok:true,...flow.status(String(req.admin.admin_id),req.params.id)})}catch(e){sendFailure(res,e)}
})
router.post('/cancel/:id',edge,requireAdminSession,requireOwner,writes,(req,res)=>{
  try {res.json({ok:true,...flow.cancel(String(req.admin.admin_id),req.params.id)})}catch(e){sendFailure(res,e)}
})
// Read-only page inspection; owner-only; never a proxy or a download endpoint.
router.post('/diagnostics/song',edge,requireAdminSession,requireOwner,diagnosticsLimit,async(req,res)=>{
  try {
    const report=await inspectSunoSongPage(req.body?.link)
    return res.status(report.ok?200:422).json(report)
  }catch(e){return sendFailure(res,e)}
})
// The account session identifier is issued only after successful OAuth and tool discovery.
router.get('/account/status/:id',edge,requireAdminSession,requireOwner,reads,(req,res)=>{
  try {res.json({ok:true,...flow.accountStatus(String(req.admin.admin_id),req.params.id)})}catch(e){sendFailure(res,e)}
})
router.post('/account/disconnect/:id',edge,requireAdminSession,requireOwner,writes,(req,res)=>{
  try {res.json(flow.disconnectAccount(String(req.admin.admin_id),req.params.id))}catch(e){sendFailure(res,e)}
})
router.post('/account/tool/:id',edge,requireAdminSession,requireOwner,toolCalls,async(req,res)=>{
  try {
    const name=req.body?.name, args=req.body?.arguments
    if(typeof name!=='string' || !args || typeof args!=='object' || Array.isArray(args))
      return res.status(400).json({ok:false,code:'SUNO_TOOL_ARGUMENT_INVALID',stage:'MCP_VALIDATE'})
    const result=await flow.invokeAccount(String(req.admin.admin_id),req.params.id,name,args)
    return res.json({ok:true,result})
  } catch(e) {return sendFailure(res,e)}
})
router.post('/account/song/:id',edge,requireAdminSession,requireOwner,toolCalls,async(req,res)=>{
  try { const result=await flow.downloadSong(String(req.admin.admin_id),req.params.id,req.body?.link); return res.json({ok:true,result}) } catch(e){return sendFailure(res,e)}
})
export default router
