import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { failure, bodyObject, userId } from './policy.js'
import { workspaceEnabled } from './workspacePolicy.js'

// Mounted behind the existing relationship router's authentication and account/IP limits.
// This check is additional defense, not a replacement for requireUser.
export function workspaceGate(req,res,next){
  res.set('Cache-Control','private, no-store');res.set('X-Robots-Tag','noindex, noimageindex')
  if(!req.user?.user_id)return res.status(401).json({ok:false,code:'CR_LOGIN_REQUIRED',message:'Please sign in.'})
  if(!workspaceEnabled())return res.status(503).json({ok:false,code:'CR_WORKSPACE_DISABLED',message:'Workspace sync is not enabled.'})
  next()
}
export function workspaceHandle(fn){return async(req,res)=>{
  try{res.json(await fn(req,userId(String(req.user?.user_id??''))))}
  catch(e){const status=[400,401,402,403,404,409,413,415,429,503].includes(e?.statusCode)&&typeof e?.code==='string'?e.statusCode:503
    if(status>=500)console.error('[character-workspace-route]',e?.code||'UNKNOWN')
    // Unknown DB or R2 errors must never expose object keys, signatures or queries.
    res.status(status).json({ok:false,code:status===503&&(!e?.code||!/^CR_[A-Z0-9_]+$/.test(e.code))?'CR_WORKSPACE_UNCONFIRMED':e.code,message:status===503?'Workspace request could not be confirmed. Keep your draft and retry.':e.message})
  }
}}
export const workspaceLimit=(limit)=>rateLimit({windowMs:60000,limit,standardHeaders:'draft-8',legacyHeaders:false,
  keyGenerator:req=>String(req.user?.user_id??ipKeyGenerator(req.ip)),message:{ok:false,code:'CR_RATE_LIMITED',message:'Too many workspace requests. Please retry shortly.'}})
export function structureIds(body){const b=bodyObject(body);if(Object.keys(b).some(k=>k!=='structure_ids'))throw failure('CR_INVALID_PAYLOAD','Invalid structure selector.',400);return b.structure_ids}
